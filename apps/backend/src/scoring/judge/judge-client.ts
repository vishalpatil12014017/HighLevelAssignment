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
}

export interface JudgeResult extends Grade {
  usage: { inputTokens: number; outputTokens: number };
  /** Model that actually produced the grade (differs from the request on a refusal fallback). */
  servedBy?: string;
}

/** A request for a reply that is one JSON object. The caller validates the object it gets back. */
export interface JsonRequest {
  model: string;
  system: string;
  prompt: string;
  /**
   * JSON Schema enforced with Anthropic structured outputs. Only for small schemas: the API rejects
   * complex ones ("Schema is too complex"), so larger replies are described in `jsonInstruction`
   * and validated by the caller instead.
   */
  jsonSchema?: Record<string, unknown>;
  /**
   * Appended to the system prompt whenever the format is not enforced: always on OpenAI-compatible
   * APIs (they only guarantee "some JSON"), and on Anthropic when there is no `jsonSchema`.
   */
  jsonInstruction: string;
  /** For error messages: "<role> refused to <act>", "<role> returned no <product>". */
  role: string;
  act: string;
  product: string;
  timeoutMs: number;
  /** Output limit, thinking included. Anthropic only: OpenAI-compatible APIs use the model's own limit. */
  maxTokens: number;
  /** Sent only to OpenAI-compatible APIs (current Anthropic models do not take it). */
  temperature?: number;
}

export interface JsonResult {
  /** The parsed reply, not yet validated. */
  json: unknown;
  usage: { inputTokens: number; outputTokens: number };
  servedBy?: string;
}

export interface JudgeClient {
  grade(request: JudgeRequest): Promise<JudgeResult>;
}

/** Any model call whose reply must be one JSON object (task drafts). The judge clients implement it too. */
export interface JsonClient {
  /** Throws on HTTP errors, refusals, cut-off output and replies that are not JSON. */
  completeJson(request: JsonRequest): Promise<JsonResult>;
}

export const JUDGE_TIMEOUT_MS = 60_000;

/** JSON Schema keywords structured outputs do not accept; zod re-checks them after parsing. */
const UNSUPPORTED_KEYWORDS = new Set([
  '$schema',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
]);

/** A zod schema as a JSON Schema that structured outputs accept. */
export function forStructuredOutput(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(forStructuredOutput);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !UNSUPPORTED_KEYWORDS.has(key))
      .map(([key, v]) => [key, forStructuredOutput(v)]),
  );
}

/**
 * Parses a model's JSON reply. Without an enforced format some models wrap the object in a ```json
 * fence or a sentence, so the outermost {...} is tried as well.
 */
export function parseJsonReply(text: string, role: string): unknown {
  const candidates = [text.trim()];
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next candidate
    }
  }
  throw new Error(`${role} did not reply with JSON: ${text.slice(0, 200)}`);
}

export async function describeHttpError(res: Response): Promise<string> {
  return `${res.status} ${(await res.text()).slice(0, 300)}`;
}
