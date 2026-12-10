import { Injectable } from '@nestjs/common';
import type { ScorerOf } from '@evals/shared';
import { JudgeCallError, type JudgeResult } from '../judge/judge-client.js';
import { JudgeClientFactory } from '../judge/judge-client.factory.js';
import { buildJudgePrompt, JUDGE_SYSTEM_PROMPT } from '../judge/judge-prompt.js';
import type { ScoreCheck, ScoringContext, TrialOutcome } from '../types.js';

/**
 * Temperature for multi-vote judging. At 0 the votes would be (nearly) identical and the extra
 * calls would only add cost; sampling lets independent votes disagree, and the median absorbs it.
 */
export const VOTE_TEMPERATURE = 1;

@Injectable()
export class LlmJudgeScorer {
  constructor(private readonly clients: JudgeClientFactory) {}

  async score(def: ScorerOf<'llm_judge'>, outcome: TrialOutcome, ctx: ScoringContext): Promise<ScoreCheck> {
    const client = this.clients.create(ctx.judge.provider);
    const request = { model: ctx.judge.model, system: JUDGE_SYSTEM_PROMPT, prompt: buildJudgePrompt(def, outcome) };
    const multi = def.votes > 1;

    // Votes are independent, so they run in parallel: n votes take about as long as one.
    const settled = await Promise.allSettled(
      Array.from({ length: def.votes }, () =>
        client.grade(multi ? { ...request, temperature: VOTE_TEMPERATURE } : request),
      ),
    );
    const grades = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
    const failures = settled.flatMap((s) => (s.status === 'rejected' ? [s.reason as unknown] : []));
    const failedMessages = failures.map(errorMessage);
    // Every call that was answered was billed, including one whose answer was unusable.
    const calls = [
      ...grades.map((g) => ({ score: g.score, servedBy: g.servedBy ?? ctx.judge.model, usage: g.usage })),
      ...failures.map((err) => ({
        error: errorMessage(err),
        ...(err instanceof JudgeCallError && err.info.usage
          ? { servedBy: err.info.servedBy ?? ctx.judge.model, usage: err.info.usage }
          : {}),
      })),
    ];
    const usage = {
      inputTokens: calls.reduce((sum, c) => sum + (c.usage?.inputTokens ?? 0), 0),
      outputTokens: calls.reduce((sum, c) => sum + (c.usage?.outputTokens ?? 0), 0),
    };
    const judge = `${ctx.judge.provider}/${ctx.judge.model}`;

    // A verdict needs most of the panel: one surviving vote out of five is not a panel.
    if (grades.length < Math.floor(def.votes / 2) + 1) {
      // A single vote's error is thrown unchanged, as before votes existed.
      if (!multi) throw failures[0];
      // Several votes: report the failure as a score (not a throw) so the votes that did run,
      // and were paid for, are still charged. scorerError keeps the trial out of the statistics.
      return {
        passed: false,
        value: 0,
        reason: `Scorer error: only ${grades.length} of ${def.votes} judge votes succeeded: ${failedMessages.join('; ')}`,
        details: { scorerError: true, judge, passThreshold: def.passThreshold, usage, votes: calls },
      };
    }

    const chosen = lowerMedian(grades);
    const scores = grades.map((g) => g.score).sort((a, b) => a - b);
    const label = grades.length % 2 === 1 ? 'Median' : 'Lower middle';
    const failedNote = failures.length ? `; ${failures.length} of ${def.votes} failed` : '';
    return {
      passed: chosen.score >= def.passThreshold,
      value: chosen.score,
      reason: multi
        ? `${label} of ${grades.length} votes (${scores.map((s) => s.toFixed(2)).join(', ')}${failedNote}): ${chosen.reason}`
        : chosen.reason,
      details: {
        judge,
        servedBy: chosen.servedBy ?? ctx.judge.model,
        passThreshold: def.passThreshold,
        usage,
        ...(multi
          ? {
              votes: calls,
              // Rounded: 0.8 - 0.1 is 0.7000000000000001 in floating point.
              spread: Math.round((scores[scores.length - 1]! - scores[0]!) * 1e6) / 1e6,
              ...(failures.length ? { failedVotes: failedMessages } : {}),
            }
          : {}),
      },
    };
  }
}

/**
 * The median vote itself (not an average), so its reason explains the score. With an even count,
 * which happens only when a vote failed, the lower of the two middle votes is taken: a trial never
 * passes on an average of a passing and a failing vote.
 */
export function lowerMedian(grades: JudgeResult[]): JudgeResult {
  const sorted = [...grades].sort((a, b) => a.score - b.score);
  return sorted[(sorted.length - 1) >> 1]!;
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
