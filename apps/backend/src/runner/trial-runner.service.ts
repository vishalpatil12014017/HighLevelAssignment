import { rm } from 'node:fs/promises';
import { Injectable, Logger } from '@nestjs/common';
import type { ModelPrice, ScoreResult, StderrPayload, TrialStatus, TrialVerdict } from '@evals/shared';
import { AppConfig } from '../config/app-config.js';
import { REPO_ROOT } from '../config/paths.js';
import type { Prisma } from '../generated/prisma/client.js';
import { withHomeAsTilde } from '../common/paths-for-display.js';
import { redactDeep, redactorFor, stripControl } from '../common/redact.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { costUsd, priceOf } from '../providers/pricing.js';
import type { ProviderName } from '../providers/providers.js';
import { ScoringService } from '../scoring/scoring.service.js';
import { HermesRootService } from './hermes/hermes-root.service.js';
import { findIntegrityViolation } from './integrity.js';
import { RunEventsService } from './run-events.service.js';
import { TrialExecutor, type Execution, type OutputLine, type TrialJob } from './trial-executor.js';

export interface JudgeSettings {
  provider: ProviderName;
  model: string;
  /** Price frozen in the run snapshot; null or missing falls back to the built-in table. */
  price?: ModelPrice | null;
}

@Injectable()
export class TrialRunner {
  private readonly logger = new Logger(TrialRunner.name);
  /** For the trial's error message, which can quote Hermes' stderr: no colour codes, no secrets. */
  /** Stderr and error messages: control characters removed, keys and key shapes masked. */
  private readonly clean: (text: string) => string;
  /** The agent's own output (events, final answer, scorer reasons): configured keys masked, nothing else changed. */
  private readonly redactKeys: (text: string) => string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly executor: TrialExecutor,
    private readonly scoring: ScoringService,
    private readonly root: HermesRootService,
    private readonly config: AppConfig,
    private readonly events: RunEventsService,
  ) {
    const redact = redactorFor(config);
    this.clean = (text) => redact(stripControl(text));
    this.redactKeys = redactorFor(config, { patterns: false });
  }

  /** Runs one trial end to end and stores everything. Never throws: failures end up on the trial. */
  async run(job: TrialJob, judge: JudgeSettings, signal: AbortSignal): Promise<void> {
    const startedAt = new Date();
    await this.prisma.trial.update({ where: { id: job.trialId }, data: { status: 'running', startedAt } });
    this.events.publish({ type: 'trial', runId: job.runId, trialId: job.trialId, status: 'running' });

    // Lines arrive one at a time (the executor chains them), so seq only advances on a stored row.
    let seq = 0;
    const store = async (line: OutputLine): Promise<void> => {
      const at =
        line.kind === 'event' && Number.isFinite(line.event.timestamp) ? new Date(line.event.timestamp) : new Date();
      const current = seq;
      const data = {
        trialId: job.trialId,
        seq: current,
        type: line.kind === 'event' ? line.event.type : line.kind,
        payload: (line.kind === 'event'
          ? redactDeep(line.event, this.redactKeys)
          : line.kind === 'stderr'
            ? ({ text: line.text, ...(line.dropped ? { dropped: line.dropped } : {}) } satisfies StderrPayload)
            : { raw: this.redactKeys(line.raw) }) as Prisma.InputJsonValue,
        at,
      };
      if (line.kind === 'stderr') {
        // Stderr is for debugging only: a failed write is logged and skipped, never fails the trial.
        try {
          await this.prisma.trialEvent.create({ data });
        } catch (err) {
          this.logger.warn(
            `Trial ${job.trialId}: stderr line not stored (${err instanceof Error ? err.message : err})`,
          );
          return;
        }
      } else {
        await this.prisma.trialEvent.create({ data });
      }
      seq = current + 1;
      this.events.publish({ type: 'event', runId: job.runId, trialId: job.trialId, seq: current });
    };

    try {
      const execution = await this.executor.execute(job, store, signal);
      if (execution.endedBy === 'cancel') {
        await this.finish(job, 'cancelled', 'Cancelled by user');
        return;
      }
      const verdict = await this.scoring.scoreTrial(
        job.task.scorers,
        {
          prompt: job.task.prompt,
          finalText: execution.result?.text ?? '',
          events: execution.events,
          workspaceDir: execution.workspaceDir,
          fixtures: job.task.fixtures,
        },
        { judge },
      );
      // The repository holds every task's expected answer; other profiles hold other trials' work;
      // and this app's own API serves the task definitions to anything on this machine.
      const violation = findIntegrityViolation(
        execution.events,
        [
          ...new Set([REPO_ROOT, this.config.catalog.dir, this.config.runner.hermesRoot]),
          ...appAddresses(this.config.port),
        ],
        [this.root.profileDir(job.profileName)],
        this.clean,
      );
      await this.save(job, judge, execution, verdict, startedAt, violation);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(this.clean(`Trial ${job.trialId} failed: ${message}`));
      await this.finish(job, 'error', this.clean(`Runner error: ${message}`));
    } finally {
      await this.cleanup(job);
    }
  }

  private async save(
    job: TrialJob,
    judge: JudgeSettings,
    execution: Execution,
    verdict: TrialVerdict,
    startedAt: Date,
    violation: string | null,
  ): Promise<void> {
    const r = execution.result;
    const tokens = {
      input: r?.tokens.input ?? 0,
      output: r?.tokens.output ?? 0,
      cacheRead: r?.tokens.cache_read ?? 0,
      cacheWrite: r?.tokens.cache_write ?? 0,
    };
    const status = trialStatus(execution, verdict, violation);
    await this.prisma.$transaction([
      this.prisma.score.createMany({
        data: verdict.results.map((s) => ({
          trialId: job.trialId,
          scorer: s.scorer,
          name: s.name,
          required: s.required,
          passed: s.passed,
          value: s.value,
          reason: this.redactKeys(s.reason),
          ...(s.details ? { details: redactDeep(s.details, this.redactKeys) as Prisma.InputJsonValue } : {}),
        })),
      }),
      this.prisma.trial.update({
        where: { id: job.trialId },
        data: {
          status,
          finalText: r ? this.redactKeys(r.text) : null,
          exitCode: r?.exit_code ?? execution.exitCode,
          sessionId: r?.session_id || null,
          error: violation
            ? `Integrity: the agent accessed the evaluation's own files, so this trial is excluded from results (${withHomeAsTilde(violation)})`
            : status === 'passed' || status === 'failed'
              ? null
              : this.clean(trialError(execution)),
          inputTokens: tokens.input,
          outputTokens: tokens.output,
          cacheReadTokens: tokens.cacheRead,
          cacheWriteTokens: tokens.cacheWrite,
          costUsd: costUsd(job.config.price ?? priceOf(job.config.provider, job.config.model), tokens),
          judgeCostUsd: judgeCost(verdict.results, judge),
          durationMs: r?.duration_ms ?? Date.now() - startedAt.getTime(),
          passed: status === 'passed',
          score: verdict.score,
          finishedAt: new Date(),
        },
      }),
    ]);
    this.events.publish({ type: 'trial', runId: job.runId, trialId: job.trialId, status });
  }

  private async finish(job: TrialJob, status: TrialStatus, error: string): Promise<void> {
    await this.prisma.trial.update({ where: { id: job.trialId }, data: { status, error, finishedAt: new Date() } });
    this.events.publish({ type: 'trial', runId: job.runId, trialId: job.trialId, status });
  }

  private async cleanup(job: TrialJob): Promise<void> {
    if (this.config.runner.keepTrialFiles) return;
    await rm(this.executor.trialDir(job), { recursive: true, force: true });
    if (job.ownsProfile) await rm(this.root.profileDir(job.profileName), { recursive: true, force: true });
  }
}

/** Ways an agent could address this app's API (and the dev server's proxy to it) from the same machine. */
export function appAddresses(port: number): string[] {
  return [port, 5173].flatMap((p) => [`localhost:${p}`, `127.0.0.1:${p}`, `[::1]:${p}`, `0.0.0.0:${p}`]);
}

/**
 * Reached the evaluation's own files -> invalid (excluded from results); killed for time ->
 * timeout; no result or non-zero exit -> error; otherwise the scorers decide.
 */
export function trialStatus(execution: Execution, verdict: TrialVerdict, violation: string | null = null): TrialStatus {
  if (violation) return 'invalid';
  if (execution.endedBy === 'timeout') return 'timeout';
  const r = execution.result;
  if (!r || r.exit_code !== 0) return /budget/i.test(r?.error ?? '') ? 'timeout' : 'error';
  return verdict.passed ? 'passed' : 'failed';
}

function trialError(execution: Execution): string {
  if (execution.endedBy === 'timeout') return 'Killed after exceeding the task timeout';
  const r = execution.result;
  if (r?.error) return r.error;
  if (!r) {
    return `Hermes exited with code ${execution.exitCode ?? 'none'} without a result. ${execution.stderrTail.trim()}`.trim();
  }
  return `Hermes exit code ${r.exit_code}`;
}

/** Judge cost is kept separate from agent cost, priced at the model that actually graded. */
export function judgeCost(results: ScoreResult[], judge: JudgeSettings): number {
  let total = 0;
  for (const r of results) {
    const usage = r.details?.usage as { inputTokens?: number; outputTokens?: number } | undefined;
    if (r.scorer !== 'llm_judge' || !usage) continue;
    // A server-side fallback may have graded with another model; price what actually ran.
    const servedBy = typeof r.details?.servedBy === 'string' ? r.details.servedBy : judge.model;
    const price =
      servedBy === judge.model
        ? (judge.price ?? priceOf(judge.provider, judge.model))
        : priceOf(judge.provider, servedBy);
    total +=
      costUsd(price, {
        input: usage.inputTokens ?? 0,
        output: usage.outputTokens ?? 0,
        cacheRead: 0,
        cacheWrite: 0,
      }) ?? 0;
  }
  return total;
}
