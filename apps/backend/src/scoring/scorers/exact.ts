import type { ScorerOf } from '@evals/shared';
import { check, preview, type ScoreCheck, type TrialOutcome } from '../types.js';

export function scoreExact(def: ScorerOf<'exact'>, outcome: TrialOutcome): ScoreCheck {
  const normalize = (s: string): string => {
    const t = def.trim ? s.trim() : s;
    return def.caseSensitive ? t : t.toLowerCase();
  };
  const passed = normalize(outcome.finalText) === normalize(def.expected);
  return check(
    passed,
    passed
      ? `Final answer equals "${preview(def.expected)}".`
      : `Expected "${preview(def.expected)}" but the final answer was "${preview(outcome.finalText)}".`,
  );
}
