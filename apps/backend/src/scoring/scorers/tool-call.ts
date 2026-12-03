import type { HermesEventOf, ScorerOf } from '@evals/shared';
import { check, type ScoreCheck, type TrialOutcome } from '../types.js';

export function scoreToolCall(def: ScorerOf<'tool_call'>, outcome: TrialOutcome): ScoreCheck {
  const toolUses = outcome.events.filter(
    (e): e is HermesEventOf<'tool_use'> => e.type === 'tool_use',
  );
  const named = toolUses.filter((e) => e.name === def.tool);
  const patterns = def.inputMatches;
  const matching = patterns ? named.filter((e) => inputMatches(e.input, patterns)) : named;

  const min = def.min ?? (def.max === 0 ? 0 : 1);
  const count = matching.length;
  const passed = count >= min && (def.max === undefined || count <= def.max);

  const expected =
    def.max === undefined ? `at least ${min}` : min === def.max ? `exactly ${min}` : `${min}–${def.max}`;
  const what = patterns ? `${def.tool} (with matching input)` : def.tool;
  return check(passed, `${what} was called ${count} time(s); expected ${expected}.`, {
    count,
    toolsUsed: [...new Set(toolUses.map((e) => e.name))],
  });
}

/** Every listed input field must exist and its value must match its pattern. */
function inputMatches(input: unknown, patterns: Record<string, string>): boolean {
  if (typeof input !== 'object' || input === null) return false;
  const fields = input as Record<string, unknown>;
  return Object.entries(patterns).every(([key, pattern]) => {
    if (!(key in fields)) return false;
    const value = fields[key];
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return new RegExp(pattern).test(text);
  });
}
