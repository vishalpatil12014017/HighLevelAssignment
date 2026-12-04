/**
 * Model providers the platform can call, and where their API keys come from.
 * `hermesExtra` is the optional Hermes package a provider needs (installed once per eval root,
 * before trials start, so parallel trials never race to install it).
 */
export const PROVIDERS = {
  anthropic: {
    keyEnv: 'ANTHROPIC_API_KEY',
    api: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    hermesExtra: 'anthropic',
  },
  openrouter: {
    keyEnv: 'OPENROUTER_API_KEY',
    api: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    hermesExtra: null,
  },
  openai: {
    keyEnv: 'OPENAI_API_KEY',
    api: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    hermesExtra: null,
  },
} as const;

export type ProviderName = keyof typeof PROVIDERS;

export const PROVIDER_NAMES = Object.keys(PROVIDERS) as [ProviderName, ...ProviderName[]];

export function isProviderName(value: string): value is ProviderName {
  return Object.hasOwn(PROVIDERS, value);
}
