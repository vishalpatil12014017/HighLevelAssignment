import { rm } from 'node:fs/promises';
import path from 'node:path';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RunSnapshotSchema, type RunStatus } from '@evals/shared';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isProviderName } from '../providers/providers.js';
import { HermesCli } from './hermes/hermes-cli.js';
import { HermesRootService } from './hermes/hermes-root.service.js';
import { RunEventsService } from './run-events.service.js';
import { buildLanes, runPool, type Lane } from './run-lanes.js';
import { TrialRunner, type JudgeSettings } from './trial-runner.service.js';

/** After a database error while picking or claiming the next run, try again after this long. */
const DRAIN_RETRY_MS = 2000;

@Injectable()
export class RunScheduler implements OnModuleInit {
  private readonly logger = new Logger(RunScheduler.name);
  private active: { runId: string; abort: AbortController } | null = null;
  /** The queue itself is the runs table (status 'queued', oldest first); these only serialise drain(). */
  private draining = false;
  private drainAgain = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly trials: TrialRunner,
    private readonly cli: HermesCli,
    private readonly root: HermesRootService,
    private readonly config: AppConfig,
    private readonly events: RunEventsService,
  ) {}

  get activeRunId(): string | null {
    return this.active?.runId ?? null;
  }

  /**
   * A backend restart interrupts the run in progress; mark it so nothing stays "running" forever.
   * Runs still waiting in the queue never started, so they simply resume.
   */
  async onModuleInit(): Promise<void> {
    await this.failInterruptedRuns();
    this.drain();
  }

  private async failInterruptedRuns(): Promise<void> {
    const stale = await this.prisma.run.findMany({
      where: { status: 'running' },
      select: { id: true },
    });
    if (stale.length === 0) return;
    const ids = stale.map((r) => r.id);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.trial.updateMany({
        where: { runId: { in: ids }, status: 'running' },
        data: { status: 'error', error: 'Interrupted: the backend stopped during this trial', finishedAt: now },
      }),
      this.prisma.trial.updateMany({
        where: { runId: { in: ids }, status: 'queued' },
        data: { status: 'cancelled' },
      }),
      this.prisma.run.updateMany({
        where: { id: { in: ids } },
        data: { status: 'failed', error: 'Interrupted: the backend stopped during this run', finishedAt: now },
      }),
    ]);
    this.logger.warn(`Marked ${ids.length} interrupted run(s) as failed`);
  }

  /**
   * Queues a run (already stored with status 'queued'). Runs execute one at a time, oldest first,
   * because all trials share one Hermes gateway; this one starts as soon as the runner is free.
   */
  start(_runId: string): void {
    this.drain();
  }

  /**
   * Stops the active run ('cancelling': it ends once its trials have stopped), or takes a waiting
   * run out of the queue ('cancelled' at once). False when it is neither.
   */
  async cancel(runId: string): Promise<'cancelling' | 'cancelled' | false> {
    if (this.active?.runId === runId) {
      this.active.abort.abort();
      return 'cancelling';
    }
    // Conditional update: if the run started in the meantime, it is no longer 'queued' and this is a no-op.
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.run.updateMany({
        where: { id: runId, status: 'queued' },
        data: { status: 'cancelled', finishedAt: new Date() },
      });
      if (count === 0) return false;
      await tx.trial.updateMany({ where: { runId, status: 'queued' }, data: { status: 'cancelled' } });
      return true;
    });
    if (cancelled) {
      this.events.publish({ type: 'run', runId, status: 'cancelled' });
      return 'cancelled';
    }
    // It may have just been claimed by drain(): then it is the active run now.
    if (this.active?.runId === runId) {
      this.active.abort.abort();
      return 'cancelling';
    }
    return false;
  }

  /**
   * Starts the oldest queued run if nothing is running. Calls that arrive while a lookup is in
   * flight are folded into one more pass, so a run queued at that moment is not missed.
   */
  private drain(): void {
    this.drainAgain = true;
    if (this.draining) return;
    this.draining = true;
    void (async () => {
      try {
        while (this.drainAgain && !this.active) {
          this.drainAgain = false;
          const next = await this.prisma.run.findFirst({
            where: { status: 'queued' },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true },
          });
          // `continue`, not `break`: a start() that arrived during the lookup set drainAgain.
          if (!next) continue;
          const abort = new AbortController();
          this.active = { runId: next.id, abort };
          this.execute(next.id, abort.signal).catch((err: unknown) => {
            // execute() records its own failures; this only catches one in its final cleanup (e.g. a
            // profile that cannot be deleted), which would otherwise be an unhandled rejection.
            this.logger.error(`Run ${next.id} ended with an error during cleanup: ${String(err)}`);
          });
        }
      } catch (err) {
        // A database hiccup must not leave queued runs waiting until the next start or restart.
        this.logger.error(`Could not start the next queued run, retrying: ${String(err)}`);
        this.retryDrainLater();
      } finally {
        this.draining = false;
      }
    })();
  }

  private retryDrainLater(): void {
    setTimeout(() => this.drain(), DRAIN_RETRY_MS).unref();
  }

  /**
   * Order matters at the end: clean up (gateway, profiles), free the run slot, and only then
   * write the final status, so a run reported as finished really is finished and a new run
   * can start straight away.
   */
  private async execute(runId: string, signal: AbortSignal): Promise<void> {
    // Claim the run (compare-and-set). A run cancelled while it waited is not 'queued' any more.
    let claimed: boolean;
    try {
      const { count } = await this.prisma.run.updateMany({
        where: { id: runId, status: 'queued' },
        data: { status: 'running', startedAt: new Date() },
      });
      claimed = count === 1;
    } catch (err) {
      this.logger.error(`Could not claim run ${runId}, retrying: ${String(err)}`);
      this.active = null;
      this.retryDrainLater();
      return;
    }
    if (!claimed) {
      // Cancelled while it waited: move on to the next one.
      this.active = null;
      this.drain();
      return;
    }
    let outcome: { status: RunStatus; error?: string };
    try {
      const run = await this.prisma.run.findUniqueOrThrow({ where: { id: runId } });
      const snapshot = RunSnapshotSchema.parse(run.snapshot);
      const { provider, model, price } = snapshot.experiment.judge;
      if (!isProviderName(provider)) throw new Error(`Unknown judge provider "${provider}"`);
      const judge: JudgeSettings = { provider, model, price: price ?? null };

      await this.root.ensure();
      await this.cli.stopGateway(); // start from a known state (D12)
      await this.sweep();
      const hermesVersion = await this.cli.version();
      await this.root.prepare(snapshot.configs.map((c) => c.provider).filter(isProviderName), hermesVersion);
      await this.prisma.run.update({ where: { id: runId }, data: { hermesVersion } });
      this.events.publish({ type: 'run', runId, status: 'running' });

      const trials = await this.prisma.trial.findMany({
        where: { runId, status: 'queued' },
        select: { id: true, taskId: true, agentConfigId: true, repetition: true },
      });
      const lanes = buildLanes(runId, snapshot, trials);
      await runPool(lanes, this.config.runner.concurrency, (lane) => this.runLane(lane, judge, signal));
      outcome = { status: signal.aborted ? 'cancelled' : 'completed' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Run ${runId} failed: ${message}`);
      outcome = { status: 'failed', error: message };
    }
    try {
      await this.cli.stopGateway();
      await this.sweep();
    } finally {
      this.active = null;
      await this.finishRun(runId, outcome.status, outcome.error).catch((err: unknown) =>
        this.logger.error(`Could not record the end of run ${runId}: ${String(err)}`),
      );
      this.drain(); // the next queued run, if any
    }
  }

  /** Leftover trial profiles are removed unless the user asked to keep trial files. */
  private async sweep(): Promise<void> {
    if (!this.config.runner.keepTrialFiles) await this.root.sweepTrialProfiles();
  }

  private async runLane(lane: Lane, judge: JudgeSettings, signal: AbortSignal): Promise<void> {
    for (const job of lane.jobs) {
      if (signal.aborted) break;
      await this.trials.run(job, judge, signal);
    }
    if (lane.sharedProfile && !this.config.runner.keepTrialFiles) {
      await rm(this.root.profileDir(lane.sharedProfile), { recursive: true, force: true });
    }
  }

  private async finishRun(runId: string, status: RunStatus, error?: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.trial.updateMany({ where: { runId, status: 'queued' }, data: { status: 'cancelled' } }),
      this.prisma.run.update({
        where: { id: runId },
        data: { status, error: error ?? null, finishedAt: new Date() },
      }),
    ]);
    this.events.publish({ type: 'run', runId, status });
    if (!this.config.runner.keepTrialFiles) {
      await rm(path.join(this.config.runner.trialFilesDir, runId), { recursive: true, force: true });
    }
  }
}
