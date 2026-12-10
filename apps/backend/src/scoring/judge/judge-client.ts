import { z } from 'zod';

/** What the judge must return. Pass/fail is decided by the platform, not the judge. */
export const GradeSchema = z.strictObject({
  score: z.number().min(0).max(1).describe('0 = does not meet the rubric at all, 1 = fully meets it'),
  reason: z.string().min(1).describe('One or two sentences that cite the rubric'),
});

export type Grade = z.output<typeof GradeSchema>;

export interface JudgeRequest {
  model: string;
  system: string;
  prompt: string;
  /**
   * Sampling temperature, for clients that set one. Unset keeps each client's own default:
   * 0 for OpenAI-compatible APIs (repeatable), the API default for Anthropic (not sent at all).
   */
  temperature?: number;
}

export interface JudgeResult extends Grade {
  usage: { inputTokens: number; outputTokens: number };
  /** Model that actually produced the grade (differs from the request on a refusal fallback). */
  servedBy?: string;
}

export interface JudgeClient {
  grade(request: JudgeRequest): Promise<JudgeResult>;
}

export const JUDGE_TIMEOUT_MS = 60_000;

export async function describeHttpError(res: Response): Promise<string> {
  return `${res.status} ${(await res.text()).slice(0, 300)}`;
}
