import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../config/app-config.js';
import { PROVIDERS, type ProviderName } from '../../providers/providers.js';
import { AnthropicJudgeClient } from './anthropic-judge.client.js';
import type { JudgeClient } from './judge-client.js';
import { OpenAiCompatibleJudgeClient } from './openai-compatible-judge.client.js';

@Injectable()
export class JudgeClientFactory {
  constructor(private readonly config: AppConfig) {}

  create(provider: ProviderName): JudgeClient {
    const spec = PROVIDERS[provider];
    const key = this.config.apiKey(provider);
    if (!key) throw new Error(`${spec.keyEnv} is not set; the ${provider} judge needs it.`);
    return spec.api === 'anthropic'
      ? new AnthropicJudgeClient(key, spec.baseUrl)
      : new OpenAiCompatibleJudgeClient(key, spec.baseUrl);
  }
}
