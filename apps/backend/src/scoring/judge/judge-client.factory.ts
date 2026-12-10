import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { PROVIDERS, type ProviderName } from '../../providers/providers.js';
import { AnthropicJudgeClient } from './anthropic-judge.client.js';
import type { JudgeClient } from './judge-client.js';
import { DEFAULT_RETRY, limitedClient, Semaphore } from './judge-limits.js';
import { OpenAiCompatibleJudgeClient } from './openai-compatible-judge.client.js';

@Injectable()
export class JudgeClientFactory {
  /** One pool for the whole process, so trials x votes cannot flood the judge API. */
  readonly #slots: Semaphore;

  constructor(private readonly config: AppConfig) {
    this.#slots = new Semaphore(config.judgeLimits.concurrency);
  }

  create(provider: ProviderName): JudgeClient {
    const status = this.config.providerStatus(provider);
    if (!status.available) throw new Error(`The ${provider} judge is not available: ${status.reason}`);
    const key = this.config.apiKey(provider) ?? 'not-needed';
    const baseUrl = this.config.baseUrl(provider)!; // available implies an address
    const client =
      PROVIDERS[provider].api === 'anthropic'
        ? new AnthropicJudgeClient(key, baseUrl)
        : new OpenAiCompatibleJudgeClient(key, baseUrl);
    return limitedClient(client, this.#slots, { ...DEFAULT_RETRY, maxRetries: this.config.judgeLimits.maxRetries });
  }
}
