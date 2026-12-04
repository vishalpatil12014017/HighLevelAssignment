/**
 * Model providers the platform can call, and how each one is reached.
 *
 * - `keyEnv`: where the API key comes from (and the variable name the trial profile gets).
 * - `api`: which judge client and model-list call to use.
 * - `baseUrl`: fixed API address; `null` for the custom endpoint, whose address comes from
 *   CUSTOM_BASE_URL.
 * - `hermesProvider`: the name Hermes uses. Direct OpenAI is `openai-api` in Hermes; the custom
 *   endpoint is defined in each trial profile's config.yaml under this name.
 * - `hermesExtra`: the optional Hermes package a provider needs, installed once per eval root
 *   before trials start, so parallel trials never race to install it.
 * - `keyRequired`: local servers (Ollama, vLLM, LM Studio) usually need no key.
 */
export const CUSTOM_HERMES_PROVIDER = 'evals-custom';

export const PROVIDERS = {
  anthropic: {
    label: 'Anthropic',
    keyEnv: 'ANTHROPIC_API_KEY',
    api: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    hermesProvider: 'anthropic',
    hermesExtra: 'anthropic',
    keyRequired: true,
  },
  openrouter: {
    label: 'OpenRouter',
    keyEnv: 'OPENROUTER_API_KEY',
    api: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    hermesProvider: 'openrouter',
    hermesExtra: null,
    keyRequired: true,
  },
  openai: {
    label: 'OpenAI',
    keyEnv: 'OPENAI_API_KEY',
    api: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    hermesProvider: 'openai-api',
    hermesExtra: null,
    keyRequired: true,
  },
  custom: {
    label: 'Custom (OpenAI-compatible)',
    keyEnv: 'CUSTOM_API_KEY',
    api: 'openai-compatible',
    baseUrl: null,
    hermesProvider: CUSTOM_HERMES_PROVIDER,
    hermesExtra: null,
    keyRequired: false,
  },
} as const;

export type ProviderName = keyof typeof PROVIDERS;

export const PROVIDER_NAMES = Object.keys(PROVIDERS) as [ProviderName, ...ProviderName[]];

export function isProviderName(value: string): value is ProviderName {
  return Object.hasOwn(PROVIDERS, value);
}

/** The provider name to pass to Hermes (`--provider` and the profile's model.provider). */
export function hermesProviderOf(provider: string): string {
  return isProviderName(provider) ? PROVIDERS[provider].hermesProvider : provider;
}
