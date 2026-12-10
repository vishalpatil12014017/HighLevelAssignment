import {
  httpError,
  JudgeCallError,
  JUDGE_TIMEOUT_MS,
  parseGrade,
  type JudgeClient,
  type JudgeRequest,
  type JudgeResult,
} from './judge-client.js';

const JSON_INSTRUCTION =
  'Reply with only a JSON object: {"score": <number between 0 and 1>, "reason": "<one or two sentences>"}.';

interface ChatResponse {
  choices: Array<{ message: { content: string | null } }>;
  usage?: { prompt_tokens: number; completion_tokens: number };
}

/** Calls an OpenAI-compatible Chat Completions API (OpenAI, OpenRouter, ...). */
export class OpenAiCompatibleJudgeClient implements JudgeClient {
  constructor(
    private readonly apiKey: string,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async grade({ model, system, prompt, temperature = 0 }: JudgeRequest): Promise<JudgeResult> {
    const res = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify({
        model,
        temperature,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `${system}\n\n${JSON_INSTRUCTION}` },
          { role: 'user', content: prompt },
        ],
      }),
      signal: AbortSignal.timeout(JUDGE_TIMEOUT_MS),
    });
    if (!res.ok) throw await httpError('Judge API error', res);

    const body = (await res.json()) as ChatResponse;
    // Answered, so billed: an unusable reply fails with its usage so the cost is still charged.
    const usage = {
      inputTokens: body.usage?.prompt_tokens ?? 0,
      outputTokens: body.usage?.completion_tokens ?? 0,
    };
    const billed = (message: string) => new JudgeCallError(message, { usage });
    const text = body.choices[0]?.message.content;
    if (!text) throw billed('Judge returned no grade');
    return { ...parseGrade(text, billed), usage };
  }
}
