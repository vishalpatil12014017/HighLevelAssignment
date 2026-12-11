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
  details: z.record(z.string(), z.unknown()).optional(),
  /** Not run (a judge skipped because a required check failed); stored as `details.skipped`. */
  skipped: z.boolean().optional(),
});

export type ScoreResult = z.output<typeof ScoreResultSchema>;

/** Combined verdict for a trial. */
export interface TrialVerdict {
  passed: boolean;
  /** Mean of the values of the scorers that ran (a skipped judge is left out), 0..1. */
  score: number;
  results: ScoreResult[];
}
