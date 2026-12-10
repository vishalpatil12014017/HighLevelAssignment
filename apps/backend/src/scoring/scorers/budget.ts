import type { ScorerOf } from '@evals/shared';
import type { ScoreCheck, TrialOutcome } from '../types.js';

/**
 * The trial stayed within its limits: tokens (input + output), run time and tool calls.
 * Each limit that is set is one check; value = limits kept / limits set, so an agent that is
 * right but slow still gets some credit instead of the same 0 as one that blew every limit.
 */
export function scoreBudget(def: ScorerOf<'budget'>, outcome: TrialOutcome): ScoreCheck {
  const { tokens, durationMs } = outcome.usage;
  const toolCalls = outcome.events.filter((e) => e.type === 'tool_use').length;

  // No result (crash, kill): the run did not finish, so it cannot have kept a budget. Crediting the
  // limits it happened to stay under would rank a config that crashes fast above one that is slow
  // but answers, since a trial's score averages every scorer's value.
  if (tokens === null) {
    return {
      passed: false,
      value: 0,
      reason: 'The agent produced no result, so its budget cannot be judged.',
      details: { tokens: null, durationMs, toolCalls, broken: ['no result'] },
    };
  }
  const totalTokens = tokens.input + tokens.output;

  const kept: string[] = [];
  const broken: string[] = [];
  const limit = (ok: boolean, text: string): void => void (ok ? kept : broken).push(text);

  if (def.maxTokens !== undefined) {
    limit(totalTokens <= def.maxTokens, `${totalTokens} tokens (max ${def.maxTokens})`);
  }
  if (def.maxDurationMs !== undefined) {
    limit(durationMs <= def.maxDurationMs, `${ms(durationMs)} (max ${ms(def.maxDurationMs)})`);
  }
  if (def.maxToolCalls !== undefined) {
    limit(toolCalls <= def.maxToolCalls, `${toolCalls} tool call(s) (max ${def.maxToolCalls})`);
  }

  const total = kept.length + broken.length;
  return {
    passed: broken.length === 0,
    value: kept.length / total,
    reason:
      broken.length === 0
        ? `Within budget: ${kept.join(', ')}.`
        : `Over budget on ${broken.length} of ${total}: ${broken.join(', ')}.`,
    details: { tokens: totalTokens, durationMs, toolCalls, broken },
  };
}

/** Exact milliseconds: rounded seconds would print "12.0s (max 12.0s)" for 12,040 ms against 12,000. */
function ms(value: number): string {
  return `${value.toLocaleString('en-US')} ms`;
}
