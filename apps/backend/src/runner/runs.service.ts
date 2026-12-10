import { existsSync } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { RetryRunSchema, RunSnapshotSchema, TRIAL_STATUSES, type RunSnapshot, type TrialStatus } from '@evals/shared';
import { z } from 'zod';
import { AppConfig } from '../config/app-config.js';
import type { Prisma } from '../generated/prisma/client.js';
import { withHomeAsTilde } from '../common/paths-for-display.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ModelListService } from '../providers/model-list.service.js';
import { isProviderName, PROVIDER_NAMES } from '../providers/providers.js';
import { FINISHED_RUN_STATUSES } from './run-events.service.js';
import { HermesRootService } from './hermes/hermes-root.service.js';
import { RunScheduler } from './run-scheduler.service.js';
import { TrialExecutor } from './trial-executor.js';

@Injectable()
export class RunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduler: RunScheduler,
    private readonly config: AppConfig,
    private readonly models: ModelListService,
    private readonly executor: TrialExecutor,
    private readonly root: HermesRootService,
  ) {}

  async startRun(experimentId: string) {
    if (this.scheduler.activeRunId) {
      throw new ConflictException('Another run is in progress. Wait for it to finish or cancel it.');
    }
    const experiment = await this.prisma.experiment.findUnique({
      where: { id: experimentId },
      include: {
        suite: { include: { tasks: { where: { archived: false }, orderBy: [{ position: 'asc' }, { slug: 'asc' }] } } },
        configs: { include: { agentConfig: true }, orderBy: { position: 'asc' } },
      },
    });
    if (!experiment) throw new NotFoundException(`Experiment ${experimentId} not found`);
    if (experiment.archived) throw new BadRequestException('This experiment is archived (its YAML file was removed)');

    // Prices are frozen into the snapshot, so a run's cost does not change if a provider changes
    // its prices later (D63).
    const judge = {
      provider: experiment.judgeProvider ?? this.config.judge.provider,
      model: experiment.judgeModel ?? this.config.judge.model,
    };
    const judgePrice = await this.models.price(judge.provider, judge.model);
    const configPrices = await Promise.all(
      experiment.configs.map(({ agentConfig: c }) => this.models.price(c.provider, c.model)),
    );

    const parsed = RunSnapshotSchema.safeParse({
      experiment: {
        id: experiment.id,
        name: experiment.name,
        trialsPerTask: experiment.trialsPerTask,
        profileScope: experiment.profileScope,
        judge: { ...judge, price: judgePrice },
      },
      tasks: experiment.suite.tasks.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        position: t.position,
        prompt: t.prompt,
        timeoutSec: t.timeoutSec,
        difficulty: t.difficulty,
        fixtures: t.fixtures,
        scorers: t.scorers,
      })),
      configs: experiment.configs.map(({ label, agentConfig: c }, i) => ({
        id: c.id,
        slug: c.slug,
        name: c.name,
        label,
        provider: c.provider,
        model: c.model,
        toolsets: c.toolsets,
        skills: c.skills,
        memoryEnabled: c.memoryEnabled,
        settings: c.settings,
        price: configPrices[i],
      })),
    });
    if (!parsed.success) {
      throw new BadRequestException({
        message: 'The experiment definition is invalid',
        problems: [z.prettifyError(parsed.error)],
      });
    }
    const snapshot = parsed.data;
    const problems = preflight(snapshot, this.config);
    if (problems.length > 0) throw new BadRequestException({ message: 'The run cannot start', problems });

    const run = await this.prisma.$transaction(async (tx) => {
      const created = await tx.run.create({
        data: { experimentId, status: 'queued', snapshot: snapshot as unknown as Prisma.InputJsonValue },
      });
      await tx.trial.createMany({ data: trialRows(created.id, snapshot) });
      return created;
    });
    this.scheduler.start(run.id);
    return {
      id: run.id,
      status: run.status,
      trials: snapshot.tasks.length * snapshot.configs.length * snapshot.experiment.trialsPerTask,
    };
  }

  /** Most recent runs first, optionally for one experiment, with trial counts per status. */
  async listRuns(experimentId?: string) {
    const runs = await this.prisma.run.findMany({
      where: experimentId ? { experimentId } : {},
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        status: true,
        error: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
        experiment: { select: { id: true, name: true } },
      },
    });
    const groups = await this.prisma.trial.groupBy({
      by: ['runId', 'status'],
      where: { runId: { in: runs.map((r) => r.id) } },
      _count: { _all: true },
    });
    return runs.map((run) => {
      const counts = Object.fromEntries(TRIAL_STATUSES.map((s) => [s, 0])) as Record<TrialStatus, number>;
      for (const g of groups) if (g.runId === run.id) counts[g.status as TrialStatus] = g._count._all;
      return { ...run, counts };
    });
  }

  async getRun(id: string) {
    const run = await this.prisma.run.findUnique({
      where: { id },
      include: {
        trials: {
          orderBy: [{ repetition: 'asc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            taskId: true,
            agentConfigId: true,
            repetition: true,
            status: true,
            passed: true,
            score: true,
            costUsd: true,
            judgeCostUsd: true,
            durationMs: true,
            error: true,
          },
        },
      },
    });
    if (!run) throw new NotFoundException(`Run ${id} not found`);
    const snapshot = RunSnapshotSchema.parse(run.snapshot);
    const taskSlug = new Map(snapshot.tasks.map((t) => [t.id, t.slug]));
    const configLabel = new Map(snapshot.configs.map((c) => [c.id, c.label]));
    const counts = Object.fromEntries(TRIAL_STATUSES.map((s) => [s, 0])) as Record<TrialStatus, number>;
    let totalCostUsd = 0;
    for (const t of run.trials) {
      counts[t.status as TrialStatus] += 1;
      totalCostUsd += (t.costUsd ?? 0) + t.judgeCostUsd;
    }
    const { snapshot: _snapshot, trials, ...rest } = run;
    return {
      ...rest,
      counts,
      totalCostUsd,
      trials: trials.map((t) => ({
        ...t,
        error: withHomeAsTilde(t.error),
        task: taskSlug.get(t.taskId),
        config: configLabel.get(t.agentConfigId),
      })),
    };
  }

  async getTrial(id: string) {
    const trial = await this.prisma.trial.findUnique({
      where: { id },
      include: {
        run: { select: { id: true, snapshot: true } },
        events: { orderBy: { seq: 'asc' } },
        scores: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!trial) throw new NotFoundException(`Trial ${id} not found`);
    const snapshot = RunSnapshotSchema.parse(trial.run.snapshot);
    const { run, ...rest } = trial;
    return {
      ...rest,
      error: withHomeAsTilde(rest.error),
      runId: run.id,
      task: snapshot.tasks.find((t) => t.id === trial.taskId),
      config: snapshot.configs.find((c) => c.id === trial.agentConfigId),
    };
  }

  /**
   * Re-runs a finished run's error / timeout / cancelled trials (or the chosen ones) in place,
   * with the run's frozen snapshot, so they stay comparable with the trials that already finished.
   * Passed and failed trials keep their results.
   */
  async retry(id: string, body: unknown) {
    const parsed = RetryRunSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid retry request', problems: [z.prettifyError(parsed.error)] });
    }
    const { statuses, trialIds } = parsed.data;
    if (this.scheduler.activeRunId) {
      throw new ConflictException('Another run is in progress. Wait for it to finish or cancel it.');
    }
    const run = await this.prisma.run.findUnique({ where: { id }, select: { status: true, snapshot: true } });
    if (!run) throw new NotFoundException(`Run ${id} not found`);
    if (!FINISHED_RUN_STATUSES.has(run.status)) {
      throw new ConflictException(`Run is still in progress (status: ${run.status})`);
    }
    const snapshot = RunSnapshotSchema.parse(run.snapshot);
    if (snapshot.experiment.profileScope === 'sequence') {
      // A trial's result depends on the memory built up by the earlier tasks in its lane. Re-running
      // part of a lane would either start without that memory or re-roll results that already count.
      throw new BadRequestException(
        'Runs with profileScope "sequence" cannot be retried in part: each task depends on the memory of the tasks before it. Start a new run instead.',
      );
    }
    // A key or skill may have been removed since the run first started.
    const problems = preflight(snapshot, this.config);
    if (problems.length > 0) throw new BadRequestException({ message: 'The retry cannot start', problems });

    const chosen = await this.prisma.trial.findMany({
      where: { runId: id, status: { in: statuses }, ...(trialIds ? { id: { in: trialIds } } : {}) },
      select: { id: true },
    });
    if (trialIds) {
      const found = new Set(chosen.map((t) => t.id));
      const missing = trialIds.filter((t) => !found.has(t));
      if (missing.length > 0) {
        throw new BadRequestException({
          message: 'Some trials cannot be retried',
          problems: missing.map((t) => `Trial ${t} is not in this run or is not ${statuses.join(' / ')}`),
        });
      }
    }
    if (chosen.length === 0) throw new BadRequestException(`No ${statuses.join(' / ')} trials to retry`);

    const ids = chosen.map((t) => t.id);

    const claimed = await this.prisma.$transaction(async (tx) => {
      // Conditional update: of two retry requests racing for the same run, only one gets it.
      const { count } = await tx.run.updateMany({
        where: { id, status: { in: [...FINISHED_RUN_STATUSES] } },
        data: { status: 'queued', error: null, finishedAt: null },
      });
      if (count === 0) return false;
      await tx.trialEvent.deleteMany({ where: { trialId: { in: ids } } });
      await tx.score.deleteMany({ where: { trialId: { in: ids } } });
      await tx.trial.updateMany({ where: { id: { in: ids } }, data: RESET_TRIAL });
      return true;
    });
    if (!claimed) throw new ConflictException('This run is already being retried');
    await this.setAsidePreviousFiles(id, ids);

    try {
      this.scheduler.start(id);
    } catch {
      // Another run started while this request was waiting on the database. Leave a consistent,
      // finished run behind (its re-queued trials as cancelled), which can simply be retried again.
      await this.prisma.$transaction([
        this.prisma.trial.updateMany({ where: { runId: id, status: 'queued' }, data: { status: 'cancelled' } }),
        this.prisma.run.update({
          where: { id },
          data: {
            status: 'cancelled',
            error: 'Retry could not start: another run started first',
            finishedAt: new Date(),
          },
        }),
      ]);
      throw new ConflictException('Another run started first. Retry again when it has finished.');
    }
    return { id, status: 'queued', retried: ids.length, trialIds: ids };
  }

  /**
   * With KEEP_TRIAL_FILES the first attempt's workspace and profile are still on disk, and the
   * executor would reuse them: the agent would see its own earlier output. Keep them under another
   * name for debugging (or delete them), so every retried trial starts from a clean workspace.
   */
  private async setAsidePreviousFiles(runId: string, trialIds: string[]): Promise<void> {
    const suffix = `.before-retry-${Date.now()}`;
    for (const trialId of trialIds) {
      for (const dir of [this.executor.trialDir({ runId, trialId }), this.root.profileDir(`t-${trialId}`)]) {
        if (!this.config.runner.keepTrialFiles) {
          await rm(dir, { recursive: true, force: true });
          continue;
        }
        await rename(dir, dir + suffix).catch(async (err: NodeJS.ErrnoException) => {
          if (err.code !== 'ENOENT') await rm(dir, { recursive: true, force: true });
        });
      }
    }
  }

  async cancel(id: string) {
    const run = await this.prisma.run.findUnique({ where: { id }, select: { status: true } });
    if (!run) throw new NotFoundException(`Run ${id} not found`);
    if (!this.scheduler.cancel(id)) throw new ConflictException(`Run is not in progress (status: ${run.status})`);
    return { id, status: 'cancelling' };
  }
}

/** A re-queued trial looks like it was never run: no result, no tokens, no cost, no timings. */
const RESET_TRIAL = {
  status: 'queued',
  passed: null,
  score: null,
  error: null,
  finalText: null,
  exitCode: null,
  sessionId: null,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: null,
  judgeCostUsd: 0,
  durationMs: null,
  startedAt: null,
  finishedAt: null,
} satisfies Prisma.TrialUpdateManyMutationInput;

/** One trial per repetition × task × config. */
export function trialRows(runId: string, snapshot: RunSnapshot) {
  const rows: Array<{ runId: string; taskId: string; agentConfigId: string; repetition: number }> = [];
  for (let repetition = 1; repetition <= snapshot.experiment.trialsPerTask; repetition++) {
    for (const task of snapshot.tasks) {
      for (const config of snapshot.configs) {
        rows.push({ runId, taskId: task.id, agentConfigId: config.id, repetition });
      }
    }
  }
  return rows;
}

/** Problems that would make every trial fail, checked before anything is queued. */
export function preflight(snapshot: RunSnapshot, config: AppConfig): string[] {
  const problems = new Set<string>();
  const needKey = (provider: string, who: string): void => {
    if (!isProviderName(provider)) {
      problems.add(`${who}: unknown provider "${provider}" (known: ${PROVIDER_NAMES.join(', ')})`);
    } else {
      const status = config.providerStatus(provider);
      if (!status.available) problems.add(`${who}: ${provider} is not available (${status.reason})`);
    }
  };
  for (const c of snapshot.configs) {
    needKey(c.provider, `Config ${c.label} (${c.slug})`);
    for (const skill of c.skills) {
      if (!existsSync(path.join(config.runner.skillsDir, skill, 'SKILL.md'))) {
        problems.add(`Config ${c.label}: skill "${skill}" not found (expected skills/${skill}/SKILL.md)`);
      }
    }
  }
  if (snapshot.tasks.some((t) => t.scorers.some((s) => s.type === 'llm_judge'))) {
    needKey(snapshot.experiment.judge.provider, 'Judge');
  }
  if (!existsSync(config.runner.hermesBin)) {
    problems.add(`Hermes not found at ${config.runner.hermesBin} (set HERMES_BIN)`);
  }
  return [...problems];
}
