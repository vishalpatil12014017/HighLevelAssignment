import { z } from 'zod';
import { SCORER_TYPES } from './scorers.js';

/** One scorer's verdict on one trial. */
export const ScoreResultSchema = z.object({
  scorer: z.enum(SCORER_TYPES),
  name: z.string(),
  required: z.boolean(),
  passed: z.boolean(),
  value: z.number().min(0).max(1),
  reason: z.string(),
  /** `skipped: true` marks a judge that was not run because a required check failed (D75). */
  details: z.record(z.string(), z.unknown()).optional(),
});

export type ScoreResult = z.output<typeof ScoreResultSchema>;

/** Combined verdict for a trial. */
export interface TrialVerdict {
  passed: boolean;
  /** Mean of the values of the scorers that ran (a skipped judge is left out), 0..1. */
  score: number;
  results: ScoreResult[];
}
