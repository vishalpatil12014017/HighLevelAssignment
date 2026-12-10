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

/** The run's cost cap while it runs: `reached` is set once a lane finds the spend at or above it. */
interface CostGate {
  capUsd: number | null;
  reached: boolean;
}

/** Why a trial that was still queued when the run ended never started. */
const NOT_STARTED: Partial<Record<RunStatus, string>> = {
  budget_exceeded: 'Not started: the run reached its cost cap',
  cancelled: 'Not started: the run was cancelled',
  failed: 'Not started: the run failed',
};

/** $0.30, $5.00, or up to 4 decimals for small amounts ($0.0123). */
const dollars = (n: number) => `$${Math.abs(n - Number(n.toFixed(2))) < 1e-9 ? n.toFixed(2) : Number(n.toFixed(4))}`;

@Injectable()
export class RunScheduler implements OnModuleInit {
  private readonly logger = new Logger(RunScheduler.name);
  private active: { runId: string; abort: AbortController } | null = null;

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

  /** Starts a run in the background. Only one run executes at a time, because all trials share one gateway. */
  start(runId: string): void {
    if (this.active) throw new Error('A run is already in progress');
    const abort = new AbortController();
    this.active = { runId, abort };
    void this.execute(runId, abort.signal);
  }

  cancel(runId: string): boolean {
    if (this.active?.runId !== runId) return false;
    this.active.abort.abort();
    return true;
  }

  /**
   * Order matters at the end: clean up (gateway, profiles), free the run slot, and only then
   * write the final status, so a run reported as finished really is finished and a new run
   * can start straight away.
   */
  private async execute(runId: string, signal: AbortSignal): Promise<void> {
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
      const gate: CostGate = { capUsd: snapshot.budget?.maxCostUsd ?? null, reached: false };
      await runPool(lanes, this.config.runner.concurrency, (lane) => this.runLane(lane, judge, signal, gate));
      // A user's cancel wins over the cap.
      if (signal.aborted) {
        outcome = { status: 'cancelled' };
      } else if (gate.reached) {
        // Read after every lane has finished, so trials still running at the cap are included.
        const spent = await this.spentUsd(runId);
        outcome = {
          status: 'budget_exceeded',
          error: `Stopped at the cost cap of ${dollars(gate.capUsd!)}: ${dollars(spent)} spent (agent + judge), so the remaining trials were not started.`,
        };
      } else {
        outcome = { status: 'completed' };
      }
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
    }
  }

  /** Leftover trial profiles are removed unless the user asked to keep trial files. */
  private async sweep(): Promise<void> {
    if (!this.config.runner.keepTrialFiles) await this.root.sweepTrialProfiles();
  }

  /**
   * The cap is a soft stop (D71): checked before each trial starts, never by killing one that
   * is running, because a killed agent reports no usage and its spend would be lost. Trials in
   * flight when the cap is reached still finish, so the run can end above the cap by up to
   * RUNNER_CONCURRENCY trials.
   */
  private async runLane(lane: Lane, judge: JudgeSettings, signal: AbortSignal, gate: CostGate): Promise<void> {
    for (const job of lane.jobs) {
      if (signal.aborted || gate.reached) break;
      if (gate.capUsd !== null) {
        if ((await this.spentUsd(job.runId)) >= gate.capUsd) {
          gate.reached = true;
          break;
        }
      }
      await this.trials.run(job, judge, signal);
    }
    if (lane.sharedProfile && !this.config.runner.keepTrialFiles) {
      await rm(this.root.profileDir(lane.sharedProfile), { recursive: true, force: true });
    }
  }

  /** Agent + judge spend of a run so far, counted like the run's total cost (unpriced agent cost as 0). */
  async spentUsd(runId: string): Promise<number> {
    const sum = await this.prisma.trial.aggregate({ where: { runId }, _sum: { costUsd: true, judgeCostUsd: true } });
    return (sum._sum.costUsd ?? 0) + (sum._sum.judgeCostUsd ?? 0);
  }

  private async finishRun(runId: string, status: RunStatus, error?: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.trial.updateMany({
        where: { runId, status: 'queued' },
        data: { status: 'cancelled', error: NOT_STARTED[status] ?? null },
      }),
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
