import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { PROVIDERS, type ProviderName } from '../../providers/providers.js';
import { AnthropicJudgeClient } from './anthropic-judge.client.js';
import type { JsonClient, JudgeClient } from './judge-client.js';
import { OpenAiCompatibleJudgeClient } from './openai-compatible-judge.client.js';

@Injectable()
export class JudgeClientFactory {
  constructor(private readonly config: AppConfig) {}

  /** A client for a provider whose key (or address) is set; throws with the variable to set otherwise. */
  create(provider: ProviderName): JudgeClient & JsonClient {
    const status = this.config.providerStatus(provider);
    if (!status.available) throw new Error(`The ${provider} judge is not available: ${status.reason}`);
    const key = this.config.apiKey(provider) ?? 'not-needed';
    const baseUrl = this.config.baseUrl(provider)!; // available implies an address
    return PROVIDERS[provider].api === 'anthropic'
      ? new AnthropicJudgeClient(key, baseUrl)
      : new OpenAiCompatibleJudgeClient(key, baseUrl);
  }
}
