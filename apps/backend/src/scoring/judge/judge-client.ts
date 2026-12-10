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

export interface JudgeCallInfo {
  /** Present when the provider answered (and so billed the call) but the answer was unusable. */
  usage?: { inputTokens: number; outputTokens: number };
  servedBy?: string;
  /** HTTP status of a failed request. */
  status?: number;
  /** The provider's Retry-After, in milliseconds. */
  retryAfterMs?: number;
}

/** A judge call that failed, with what is known about its cost and whether retrying can help. */
export class JudgeCallError extends Error {
  constructor(
    message: string,
    readonly info: JudgeCallInfo = {},
  ) {
    super(message);
    this.name = 'JudgeCallError';
  }

  /** Rate limited or a server-side failure: the same request may succeed later. */
  get retryable(): boolean {
    const status = this.info.status ?? 0;
    return status === 429 || status >= 500;
  }
}

/** Parses the judge's reply; an unusable reply was still billed, so it fails with that call's usage. */
export function parseGrade(text: string, billed: (message: string) => JudgeCallError): Grade {
  try {
    return GradeSchema.parse(JSON.parse(text));
  } catch (err) {
    throw billed(err instanceof Error ? err.message : String(err));
  }
}

/** The error for a non-2xx response, keeping the existing message and adding status and Retry-After. */
export async function httpError(prefix: string, res: Response): Promise<JudgeCallError> {
  return new JudgeCallError(`${prefix} ${await describeHttpError(res)}`, {
    status: res.status,
    retryAfterMs: parseRetryAfter(res.headers.get('retry-after')),
  });
}

/** Retry-After is either seconds or an HTTP date. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}
