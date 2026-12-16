import { z } from 'zod';
import {
  describeHttpError,
  forStructuredOutput,
  GradeSchema,
  JUDGE_TIMEOUT_MS,
  parseJsonReply,
  type JsonClient,
  type JsonRequest,
  type JsonResult,
  type JudgeClient,
  type JudgeRequest,
  type JudgeResult,
} from './judge-client.js';

/** The judge's reply must be JSON matching this schema (structured outputs). */
const GRADE_SCHEMA = forStructuredOutput(z.toJSONSchema(GradeSchema)) as Record<string, unknown>;

/** If the model declines, the API re-runs the request on a fallback model it chooses. */
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

interface MessagesResponse {
  model: string;
  stop_reason: string | null;
  content: Array<{ type: string; text?: string }>;
  usage: { input_tokens: number; output_tokens: number };
}

/** Calls the Anthropic Messages API directly. */
export class AnthropicJudgeClient implements JudgeClient, JsonClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async grade({ model, system, prompt }: JudgeRequest): Promise<JudgeResult> {
    const { json, usage, servedBy } = await this.completeJson({
      model,
      system,
      prompt,
      jsonSchema: GRADE_SCHEMA,
      jsonInstruction: '',
      role: 'Judge',
      act: 'grade this answer',
      product: 'grade',
      timeoutMs: JUDGE_TIMEOUT_MS,
      // Thinking is on by default on current models and counts toward this limit.
      maxTokens: 16_000,
    });
    return { ...GradeSchema.parse(json), usage, ...(servedBy ? { servedBy } : {}) };
  }

  async completeJson(request: JsonRequest): Promise<JsonResult> {
    const { model, system, prompt, jsonSchema, jsonInstruction, role, act, product, timeoutMs, maxTokens } = request;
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
        max_tokens: maxTokens,
        system: jsonSchema ? system : `${system}\n\n${jsonInstruction}`,
        messages: [{ role: 'user', content: prompt }],
        output_config: {
          ...(jsonSchema ? { format: { type: 'json_schema', schema: jsonSchema } } : {}),
          effort: 'medium',
        },
        fallbacks: 'default',
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Anthropic API error ${await describeHttpError(res)}`);

    const body = (await res.json()) as MessagesResponse;
    if (body.stop_reason === 'refusal') throw new Error(`${role} refused to ${act}`);
    if (body.stop_reason === 'max_tokens') throw new Error(`${role} output was cut off (max_tokens)`);
    const text = body.content.find((b) => b.type === 'text')?.text;
    if (!text) throw new Error(`${role} returned no ${product}`);
    return {
      json: parseJsonReply(text, role),
      usage: { inputTokens: body.usage.input_tokens, outputTokens: body.usage.output_tokens },
      servedBy: body.model,
    };
  }
}
