import type { ScorerOf } from '@evals/shared';
import { check, preview, type ScoreCheck, type TrialOutcome } from '../types.js';

export function scoreRegex(def: ScorerOf<'regex'>, outcome: TrialOutcome): ScoreCheck {
  const pattern = `/${def.pattern}/${def.flags}`;
  const passed = new RegExp(def.pattern, def.flags).test(outcome.finalText);
  return check(
    passed,
    passed
      ? `Final answer matches ${pattern}.`
      : `Final answer does not match ${pattern}: "${preview(outcome.finalText)}".`,
  );
}
