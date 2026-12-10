import { rm } from 'node:fs/promises';
import path from 'node:path';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { RunSnapshotSchema, type RunStatus } from '@evals/shared';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isProviderName } from '../providers/providers.js';
import { HermesCli } from './hermes/hermes-cli.js';
import { FairSlots } from './fair-slots.js';
import { HermesRootService, sweepRunProfiles } from './hermes/hermes-root.service.js';
import { RunEventsService } from './run-events.service.js';
import { buildLanes, type Lane } from './run-lanes.js';
import { TrialRunner, type JudgeSettings } from './trial-runner.service.js';

@Injectable()
export class RunScheduler implements OnModuleInit {
  private readonly logger = new Logger(RunScheduler.name);
  /** Runs executing now, up to MAX_CONCURRENT_RUNS. */
  private readonly active = new Map<string, AbortController>();
  /** RUNNER_CONCURRENCY trial slots shared by every active run, handed out fairly between them. */
  private readonly slots: FairSlots;
  /** Setup and teardown touch the shared eval root and gateway: one at a time. */
  private lifecycle: Promise<unknown> = Promise.resolve();
  /** Runs between setup and teardown, i.e. relying on the shared gateway. */
  private usingGateway = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly trials: TrialRunner,
    private readonly cli: HermesCli,
    private readonly root: HermesRootService,
    private readonly config: AppConfig,
    private readonly events: RunEventsService,
  ) {
    this.slots = new FairSlots(config.runner.concurrency);
  }

  get activeRunIds(): string[] {
    return [...this.active.keys()];
  }

  /** Whether another run may start now (MAX_CONCURRENT_RUNS). */
  hasCapacity(): boolean {
    return this.active.size < this.config.runner.maxConcurrentRuns;
  }

  /** A backend restart interrupts any run in progress; mark it so nothing stays "running" forever. */
  async onModuleInit(): Promise<void> {
    const stale = await this.prisma.run.findMany({
      where: { status: { in: ['queued', 'running'] } },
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

  /** Starts a run in the background, alongside up to MAX_CONCURRENT_RUNS - 1 others. */
  start(runId: string): void {
    if (!this.hasCapacity()) throw new Error('Too many runs in progress');
    const abort = new AbortController();
    this.active.set(runId, abort);
    this.execute(runId, abort.signal).catch((err: unknown) => {
      // execute() records its own failures; this only catches one in its final cleanup, which would
      // otherwise be an unhandled rejection and stop the process.
      this.logger.error(`Run ${runId} ended with an error during cleanup: ${String(err)}`);
    });
  }

  cancel(runId: string): boolean {
    const abort = this.active.get(runId);
    if (!abort) return false;
    abort.abort();
    return true;
  }

  /** Serialises sections that touch the shared eval root and gateway. */
  private exclusive<T>(section: () => Promise<T>): Promise<T> {
    const result = this.lifecycle.then(section);
    this.lifecycle = result.catch(() => undefined);
    return result;
  }

  /**
   * Order matters at the end: clean up (gateway, profiles), free the run slot, and only then
   * write the final status, so a run reported as finished really is finished and a new run
   * can start straight away.
   */
  private async execute(runId: string, signal: AbortSignal): Promise<void> {
    let outcome: { status: RunStatus; error?: string };
    let joined = false; // counted in usingGateway, so teardown must count it out
    try {
      const run = await this.prisma.run.findUniqueOrThrow({ where: { id: runId } });
      const snapshot = RunSnapshotSchema.parse(run.snapshot);
      const { provider, model, price } = snapshot.experiment.judge;
      if (!isProviderName(provider)) throw new Error(`Unknown judge provider "${provider}"`);
      const judge: JudgeSettings = { provider, model, price: price ?? null };

      const hermesVersion = await this.exclusive(async () => {
        await this.root.ensure();
        // Start from a known state (D12), but only if no other run is using the gateway right now.
        if (this.usingGateway === 0) {
          await this.cli.stopGateway();
          await this.sweep();
        }
        this.usingGateway += 1;
        joined = true;
        const version = await this.cli.version();
        const providers = snapshot.configs.map((c) => c.provider).filter(isProviderName);
        if (this.usingGateway > 1) {
          // Installing changes the shared eval root under the other runs' live trials, and can take
          // minutes while holding this lock. Only a run that starts alone may install packages.
          const missing = await this.root.missingExtras(providers, version);
          if (missing.length > 0) {
            throw new Error(
              `This run needs the Hermes package(s) ${missing.join(', ')}, which can only be installed while no other run is in progress. Start it again once the other runs have finished.`,
            );
          }
        }
        await this.root.prepare(providers, version);
        return version;
      });
      await this.prisma.run.update({
        where: { id: runId },
        data: { status: 'running', startedAt: new Date(), hermesVersion },
      });
      this.events.publish({ type: 'run', runId, status: 'running' });

      const trials = await this.prisma.trial.findMany({
        where: { runId, status: 'queued' },
        select: { id: true, taskId: true, agentConfigId: true, repetition: true },
      });
      const lanes = buildLanes(runId, snapshot, trials);
      // Each lane waits for one of the shared trial slots; a cancel also stops the waiting.
      // allSettled: teardown (which may sweep profiles) must never start while a lane still runs.
      const settled = await Promise.allSettled(
        lanes.map(async (lane) => {
          if (!(await this.slots.acquire(runId, signal))) return;
          try {
            await this.runLane(lane, judge, signal);
          } finally {
            this.slots.release(runId);
          }
        }),
      );
      const failedLane = settled.find((r) => r.status === 'rejected');
      if (failedLane) throw failedLane.reason;
      outcome = { status: signal.aborted ? 'cancelled' : 'completed' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Run ${runId} failed: ${message}`);
      outcome = { status: 'failed', error: message };
    }
    try {
      await this.exclusive(async () => {
        if (joined) this.usingGateway -= 1;
        if (this.usingGateway === 0) {
          // Last run out: stop the gateway and sweep everything, as a single run always did.
          await this.cli.stopGateway();
          await this.sweep();
        } else if (!this.config.runner.keepTrialFiles) {
          // Other runs still use the gateway and their own profiles: remove only this run's.
          const trials = await this.prisma.trial.findMany({ where: { runId }, select: { id: true } });
          await sweepRunProfiles(
            this.root.root,
            runId,
            trials.map((t) => t.id),
          );
        }
      });
    } finally {
      this.active.delete(runId);
      await this.finishRun(runId, outcome.status, outcome.error).catch((err: unknown) =>
        this.logger.error(`Could not record the end of run ${runId}: ${String(err)}`),
      );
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
