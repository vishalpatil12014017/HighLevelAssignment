import type { ScorerOf } from '@evals/shared';
import type { ScoreCheck, TrialOutcome } from '../types.js';

/**
 * The trial stayed within its limits: tokens (input + output), run time and tool calls.
 * Each limit that is set is one check; value = limits kept / limits set, so an agent that is
 * right but slow still gets some credit instead of the same 0 as one that blew every limit.
 */
export function scoreBudget(def: ScorerOf<'budget'>, outcome: TrialOutcome): ScoreCheck {
  const { tokens, durationMs } = outcome.usage;
  const totalTokens = tokens ? tokens.input + tokens.output : null;
  const toolCalls = outcome.events.filter((e) => e.type === 'tool_use').length;

  const kept: string[] = [];
  const broken: string[] = [];
  const limit = (ok: boolean, text: string): void => void (ok ? kept : broken).push(text);

  if (def.maxTokens !== undefined) {
    if (totalTokens === null) broken.push('tokens unknown (the agent reported no usage)');
    else limit(totalTokens <= def.maxTokens, `${totalTokens} tokens (max ${def.maxTokens})`);
  }
  if (def.maxDurationMs !== undefined) {
    limit(durationMs <= def.maxDurationMs, `${seconds(durationMs)} (max ${seconds(def.maxDurationMs)})`);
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

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}
