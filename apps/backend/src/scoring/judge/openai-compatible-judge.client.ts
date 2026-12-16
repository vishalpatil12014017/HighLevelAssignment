import {
  describeHttpError,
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

const JSON_INSTRUCTION =
  'Reply with only a JSON object: {"score": <number between 0 and 1>, "reason": "<one or two sentences>"}.';

interface ChatResponse {
  model?: string;
  choices: Array<{ message: { content: string | null }; finish_reason?: string | null }>;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

/** Calls an OpenAI-compatible Chat Completions API (OpenAI, OpenRouter, ...). */
export class OpenAiCompatibleJudgeClient implements JudgeClient, JsonClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async grade({ model, system, prompt }: JudgeRequest): Promise<JudgeResult> {
    const { json, usage } = await this.completeJson({
      model,
      system,
      prompt,
      jsonSchema: {},
      jsonInstruction: JSON_INSTRUCTION,
      role: 'Judge',
      act: 'grade this answer',
      product: 'grade',
      timeoutMs: JUDGE_TIMEOUT_MS,
      maxTokens: 0,
      temperature: 0,
    });
    return { ...GradeSchema.parse(json), usage };
  }

  async completeJson(request: JsonRequest): Promise<JsonResult> {
    const { model, system, prompt, jsonInstruction, role, product, timeoutMs, temperature } = request;
    const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model,
        ...(temperature !== undefined ? { temperature } : {}),
        // No max_tokens: models' limits differ, and a value above a model's limit is an error.
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `${system}\n\n${jsonInstruction}` },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`${role} API error ${await describeHttpError(res)}`);

    const body = (await res.json()) as ChatResponse;
    const choice = body.choices[0];
    if (choice?.finish_reason === 'length') throw new Error(`${role} output was cut off (max_tokens)`);
    const text = choice?.message.content;
    if (!text) throw new Error(`${role} returned no ${product}`);
    return {
      json: parseJsonReply(text, role),
      usage: { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0 },
      ...(body.model ? { servedBy: body.model } : {}),
    };
  }
}
