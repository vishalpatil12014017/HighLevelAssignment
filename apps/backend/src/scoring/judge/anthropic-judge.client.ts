import { z } from 'zod';
import {
  GradeSchema,
  httpError,
  JudgeCallError,
  JUDGE_TIMEOUT_MS,
  parseGrade,
  type JudgeClient,
  type JudgeRequest,
  type JudgeResult,
} from './judge-client.js';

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
]);

function forStructuredOutput(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(forStructuredOutput);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !UNSUPPORTED_KEYWORDS.has(key))
      .map(([key, v]) => [key, forStructuredOutput(v)]),
  );
}

/** The judge's reply must be JSON matching this schema (structured outputs). */
const GRADE_FORMAT = { type: 'json_schema', schema: forStructuredOutput(z.toJSONSchema(GradeSchema)) };

/** If the judge model declines, the API re-runs the request on a fallback model it chooses. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

interface MessagesResponse {
  model: string;
  stop_reason: string | null;
  content: Array<{ type: string; text?: string }>;
  usage: { input_tokens: number; output_tokens: number };
}

/** Calls the Anthropic Messages API directly. */
export class AnthropicJudgeClient implements JudgeClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async grade({ model, system, prompt }: JudgeRequest): Promise<JudgeResult> {
    const res = await this.fetchFn(`${this.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': FALLBACK_BETA,
      },
      body: JSON.stringify({
        model,
        // Thinking is on by default on current models and counts toward this limit.
        max_tokens: 16_000,
        system,
        messages: [{ role: 'user', content: prompt }],
        output_config: { format: GRADE_FORMAT, effort: 'medium' },
        fallbacks: 'default',
      }),
      signal: AbortSignal.timeout(JUDGE_TIMEOUT_MS),
    });
    if (!res.ok) throw await httpError('Anthropic API error', res);

    const body = (await res.json()) as MessagesResponse;
    // From here on the call was answered, and billed: failures carry the usage so it is charged.
    const usage = { inputTokens: body.usage.input_tokens, outputTokens: body.usage.output_tokens };
    const billed = (message: string) => new JudgeCallError(message, { usage, servedBy: body.model });
    if (body.stop_reason === 'refusal') throw billed('Judge refused to grade this answer');
    if (body.stop_reason === 'max_tokens') throw billed('Judge output was cut off (max_tokens)');
    const text = body.content.find((b) => b.type === 'text')?.text;
    if (!text) throw billed('Judge returned no grade');
    return { ...parseGrade(text, billed), usage, servedBy: body.model };
  }
}
