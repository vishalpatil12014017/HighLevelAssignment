import { Injectable } from '@nestjs/common';
import type { ScorerOf } from '@evals/shared';
import type { JudgeResult } from '../judge/judge-client.js';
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
    const failures = settled.flatMap((s) => (s.status === 'rejected' ? [errorMessage(s.reason)] : []));

    // A verdict needs most of the panel: one surviving vote out of five is not a panel.
    if (grades.length < Math.floor(def.votes / 2) + 1) {
      const first = settled.find((s) => s.status === 'rejected');
      if (!multi && first) throw first.reason;
      throw new Error(`Only ${grades.length} of ${def.votes} judge votes succeeded: ${failures[0]}`);
    }

    const chosen = lowerMedian(grades);
    const usage = {
      inputTokens: grades.reduce((sum, g) => sum + g.usage.inputTokens, 0),
      outputTokens: grades.reduce((sum, g) => sum + g.usage.outputTokens, 0),
    };
    const scores = grades.map((g) => g.score).sort((a, b) => a - b);
    return {
      passed: chosen.score >= def.passThreshold,
      value: chosen.score,
      reason: multi
        ? `Median of ${grades.length} votes (${scores.map((s) => s.toFixed(2)).join(', ')}): ${chosen.reason}`
        : chosen.reason,
      details: {
        judge: `${ctx.judge.provider}/${ctx.judge.model}`,
        servedBy: chosen.servedBy ?? ctx.judge.model,
        passThreshold: def.passThreshold,
        usage,
        ...(multi
          ? {
              votes: grades.map((g) => ({
                score: g.score,
                servedBy: g.servedBy ?? ctx.judge.model,
                usage: g.usage,
              })),
              spread: scores[scores.length - 1]! - scores[0]!,
              ...(failures.length ? { failedVotes: failures } : {}),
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
