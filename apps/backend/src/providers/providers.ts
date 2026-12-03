/** Model providers the platform can call, and where their API keys come from. */
export const PROVIDERS = {
  anthropic: { keyEnv: 'ANTHROPIC_API_KEY', api: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  openrouter: {
    keyEnv: 'OPENROUTER_API_KEY',
    api: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
  openai: { keyEnv: 'OPENAI_API_KEY', api: 'openai-compatible', baseUrl: 'https://api.openai.com/v1' },
} as const;

export type ProviderName = keyof typeof PROVIDERS;

export const PROVIDER_NAMES = Object.keys(PROVIDERS) as [ProviderName, ...ProviderName[]];
