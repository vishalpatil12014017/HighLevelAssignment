import { rename, rm } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import type { ModelPrice, ScoreResult, TrialStatus, TrialVerdict } from '@evals/shared';
import { AppConfig } from '../config/app-config.js';
import { REPO_ROOT } from '../config/paths.js';
import type { Prisma } from '../generated/prisma/client.js';
import { withHomeAsTilde } from '../common/paths-for-display.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { costUsd, priceOf } from '../providers/pricing.js';
import type { ProviderName } from '../providers/providers.js';
import { ScoringService } from '../scoring/scoring.service.js';
import type { ParsedLine } from './hermes/hermes-events.js';
import { HermesRootService } from './hermes/hermes-root.service.js';
import { findIntegrityViolation } from './integrity.js';
import { RunEventsService } from './run-events.service.js';
import { TrialExecutor, type Execution, type TrialJob } from './trial-executor.js';

export interface JudgeSettings {
  provider: ProviderName;
  model: string;
  /** Price frozen in the run snapshot; null or missing falls back to the built-in table. */
  price?: ModelPrice | null;
}

@Injectable()
export class TrialRunner {
  private readonly logger = new Logger(TrialRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly executor: TrialExecutor,
    private readonly scoring: ScoringService,
    private readonly root: HermesRootService,
    private readonly config: AppConfig,
    private readonly events: RunEventsService,
  ) {}

  /** Runs one trial end to end and stores everything. Never throws: failures end up on the trial. */
  async run(job: TrialJob, judge: JudgeSettings, signal: AbortSignal): Promise<void> {
    const startedAt = new Date();
    await this.prisma.trial.update({ where: { id: job.trialId }, data: { status: 'running', startedAt } });
    this.events.publish({ type: 'trial', runId: job.runId, trialId: job.trialId, status: 'running' });

    let seq = 0;
    const store = async (line: ParsedLine): Promise<void> => {
      const at =
        line.kind === 'event' && Number.isFinite(line.event.timestamp) ? new Date(line.event.timestamp) : new Date();
      const current = seq++;
      await this.prisma.trialEvent.create({
        data: {
          trialId: job.trialId,
          seq: current,
          type: line.kind === 'event' ? line.event.type : 'unknown',
          payload: (line.kind === 'event' ? line.event : { raw: line.raw }) as Prisma.InputJsonValue,
          at,
        },
      });
      this.events.publish({ type: 'event', runId: job.runId, trialId: job.trialId, seq: current });
    };

    const maxAttempts = 1 + this.config.runner.maxRetries;
    let attempt = 1;
    // A discarded attempt may still have been billed (a result with a non-zero exit carries token counts).
    let discardedCostUsd = 0;
    try {
      let execution = await this.executor.execute(job, store, signal);
      while (attempt < maxAttempts) {
        const reason = retryReason(execution);
        // An attempt that already reached the evaluation's own files is reported, never washed away by a retry.
        if (reason === null || this.violationOf(job, execution)) break;
        // Cancelled right after a crash: keep this attempt's evidence; it is recorded as the error it was.
        if (signal.aborted) break;
        this.logger.warn(`Trial ${job.trialId} attempt ${attempt}/${maxAttempts} failed (${reason}); retrying`);
        discardedCostUsd += this.agentCost(job, execution) ?? 0;
        await this.discardAttempt(job, attempt);
        seq = 0;
        attempt += 1;
        await this.prisma.trial.update({ where: { id: job.trialId }, data: { attempts: attempt } });
        // Tells live viewers to reload: the failed attempt's events are gone.
        this.events.publish({ type: 'trial', runId: job.runId, trialId: job.trialId, status: 'running' });
        // Resolves early on cancel; execute() then sees the aborted signal and returns 'cancel'.
        await sleep(backoffMs(this.config.runner.retryBaseMs, attempt - 1), undefined, { signal }).catch(() => {});
        execution = await this.executor.execute(job, store, signal);
      }
      if (execution.endedBy === 'cancel') {
        await this.finish(job, 'cancelled', 'Cancelled by user', discardedCostUsd);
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
      const violation = this.violationOf(job, execution);
      await this.save(job, judge, execution, verdict, startedAt, violation, discardedCostUsd);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Trial ${job.trialId} failed: ${message}`);
      await this.finish(job, 'error', `Runner error: ${message}`, discardedCostUsd);
    } finally {
      await this.cleanup(job);
    }
  }

  /**
   * The repository holds every task's expected answer; other profiles hold other trials' work;
   * and this app's own API serves the task definitions to anything on this machine.
   */
  private violationOf(job: TrialJob, execution: Execution): string | null {
    return findIntegrityViolation(
      execution.events,
      [
        ...new Set([REPO_ROOT, this.config.catalog.dir, this.config.runner.hermesRoot]),
        ...appAddresses(this.config.port),
      ],
      [this.root.profileDir(job.profileName)],
    );
  }

  private agentCost(job: TrialJob, execution: Execution): number | null {
    const r = execution.result;
    return costUsd(job.config.price ?? priceOf(job.config.provider, job.config.model), {
      input: r?.tokens.input ?? 0,
      output: r?.tokens.output ?? 0,
      cacheRead: r?.tokens.cache_read ?? 0,
      cacheWrite: r?.tokens.cache_write ?? 0,
    });
  }

  /**
   * Gives the next attempt a clean start: no events, workspace or per-trial profile from the failed one.
   * With KEEP_TRIAL_FILES the failed attempt's files are set aside (renamed) for debugging instead.
   * A shared `sequence` profile is left alone: it holds memory from earlier tasks in the lane.
   */
  private async discardAttempt(job: TrialJob, attempt: number): Promise<void> {
    await this.prisma.trialEvent.deleteMany({ where: { trialId: job.trialId } });
    const dirs = [this.executor.trialDir(job), ...(job.ownsProfile ? [this.root.profileDir(job.profileName)] : [])];
    for (const dir of dirs) {
      if (this.config.runner.keepTrialFiles) {
        await rename(dir, `${dir}.attempt-${attempt}`).catch(async (err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT') return; // nothing to set aside
          // The next attempt must not start on this attempt's files: delete them rather than keep them.
          this.logger.warn(`Could not keep ${dir} for debugging (${err.code ?? err.message}); deleting it`);
          await rm(dir, { recursive: true, force: true });
        });
      } else {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }

  private async save(
    job: TrialJob,
    judge: JudgeSettings,
    execution: Execution,
    verdict: TrialVerdict,
    startedAt: Date,
    violation: string | null,
    discardedCostUsd = 0,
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
          reason: s.reason,
          ...(s.details ? { details: s.details as Prisma.InputJsonValue } : {}),
        })),
      }),
      this.prisma.trial.update({
        where: { id: job.trialId },
        data: {
          status,
          finalText: r?.text ?? null,
          exitCode: r?.exit_code ?? execution.exitCode,
          sessionId: r?.session_id || null,
          error: violation
            ? `Integrity: the agent accessed the evaluation's own files, so this trial is excluded from results (${withHomeAsTilde(violation)})`
            : status === 'passed' || status === 'failed'
              ? null
              : trialError(execution),
          inputTokens: tokens.input,
          outputTokens: tokens.output,
          cacheReadTokens: tokens.cacheRead,
          cacheWriteTokens: tokens.cacheWrite,
          costUsd: withDiscarded(this.agentCost(job, execution), discardedCostUsd),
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

  /** Ends a trial without scoring it. Attempts already discarded were still billed, so their cost is kept. */
  private async finish(job: TrialJob, status: TrialStatus, error: string, discardedCostUsd = 0): Promise<void> {
    await this.prisma.trial.update({
      where: { id: job.trialId },
      data: { status, error, finishedAt: new Date(), ...(discardedCostUsd > 0 ? { costUsd: discardedCostUsd } : {}) },
    });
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

/** Errors that will fail the same way on every attempt: retrying only spends money and time. */
const PERMANENT_ERROR =
  /billing|credits?\b|quota|unauthori[sz]ed|forbidden|authentication|invalid[ _-]?(x-)?(api[ _-]?)?key|\b40[13]\b/i;

/**
 * Why this attempt is worth retrying, or null when it is not. Only transient failures are retried:
 * a crash or an exit without a usable result. Never retried: a clean exit (the scorers decide, so a
 * wrong answer stays `failed`), a timeout (a hang usually repeats and doubles the wall-clock), a cancel,
 * the agent's own run budget, and permanent errors such as billing, quota or a bad key.
 */
export function retryReason(execution: Execution): string | null {
  if (execution.endedBy !== 'exit') return null;
  const r = execution.result;
  if (r && r.exit_code === 0) return null;
  const message = r?.error ?? execution.stderrTail;
  if (/budget/i.test(r?.error ?? '') || PERMANENT_ERROR.test(message)) return null;
  return r ? r.error || `exit code ${r.exit_code}` : `no result (exit code ${execution.exitCode ?? 'none'})`;
}

/** Exponential backoff with jitter: base, 2x base, 4x base ... capped at 30 s, each scaled by 0.5-1.0. */
export function backoffMs(baseMs: number, retry: number, random: () => number = Math.random): number {
  const ceiling = Math.min(baseMs * 2 ** (retry - 1), 30_000);
  return Math.round(ceiling * (0.5 + random() / 2));
}

/** An unknown price stays unknown (null) rather than being shown as only the discarded attempts' cost. */
function withDiscarded(cost: number | null, discarded: number): number | null {
  return cost === null ? null : cost + discarded;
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
