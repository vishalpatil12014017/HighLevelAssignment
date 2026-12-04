import type { ModelPrice } from '@evals/shared';
import { AppConfig } from '../config/app-config.js';
import { priceOf } from './pricing.js';
import { isProviderName, PROVIDERS, type ProviderName } from './providers.js';

export interface ModelInfo {
  id: string;
  name: string | null;
  /** USD per 1M tokens, when the provider publishes it in its model list (OpenRouter does). */
  price: ModelPrice | null;
  /**
   * Whether the model can call tools (OpenRouter publishes this). Hermes works through tools, so
   * an agent model without them cannot do the tasks. null when the provider does not say.
   */
  tools: boolean | null;
}

interface RawModel {
  id?: unknown;
  display_name?: unknown;
  name?: unknown;
  pricing?: Record<string, unknown>;
  supported_parameters?: unknown;
}

const TIMEOUT_MS = 10_000;
const CACHE_MS = 5 * 60_000;
const MAX_MODELS = 2000;

/**
 * Lists the models a provider offers, from its own API (`/v1/models` or `/models`), so the UI can
 * suggest model IDs. Results are cached for a few minutes. Failures are reported, never hidden:
 * the UI then falls back to typing the model ID. Created by a factory in ProvidersModule, so tests
 * can pass their own `fetch`.
 */
export class ModelListService {
  private readonly cache = new Map<ProviderName, { at: number; models: ModelInfo[] }>();

  constructor(
    private readonly config: AppConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async list(provider: ProviderName): Promise<ModelInfo[]> {
    const cached = this.cache.get(provider);
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.models;

    const status = this.config.providerStatus(provider);
    if (!status.available) throw new Error(`${provider} is not available: ${status.reason}`);
    const baseUrl = this.config.baseUrl(provider)!;
    const key = this.config.apiKey(provider);

    const anthropic = PROVIDERS[provider].api === 'anthropic';
    const url = anthropic ? `${baseUrl}/v1/models?limit=1000` : `${baseUrl}/models`;
    const headers: Record<string, string> = anthropic
      ? { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01' }
      : key
        ? { authorization: `Bearer ${key}` }
        : {};

    const res = await this.fetchFn(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${PROVIDERS[provider].label} model list failed: HTTP ${res.status}`);
    const body = (await res.json()) as { data?: RawModel[] };
    const models = (body.data ?? [])
      .filter((m): m is RawModel & { id: string } => typeof m.id === 'string')
      .map((m) => ({
        id: m.id,
        name: typeof m.display_name === 'string' ? m.display_name : typeof m.name === 'string' ? m.name : null,
        price: provider === 'openrouter' ? openRouterPrice(m.pricing) : null,
        tools: Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('tools') : null,
      }))
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, MAX_MODELS);
    this.cache.set(provider, { at: Date.now(), models });
    return models;
  }

  /**
   * The price to freeze into a run: the built-in table first (Claude models), then the
   * provider's published price (OpenRouter). Never throws: an unknown price means "unpriced".
   */
  async price(provider: string, model: string): Promise<ModelPrice | null> {
    const builtIn = priceOf(provider, model);
    if (builtIn) return builtIn;
    if (provider !== 'openrouter' || !isProviderName(provider)) return null;
    try {
      return (await this.list(provider)).find((m) => m.id === model)?.price ?? null;
    } catch {
      return null;
    }
  }
}

/**
 * OpenRouter publishes USD per token as strings: { prompt, completion, input_cache_read,
 * input_cache_write }. Converted to USD per 1M tokens. A missing cache price falls back to the
 * input price, which can only overstate the cost, never understate it.
 */
export function openRouterPrice(pricing: Record<string, unknown> | undefined): ModelPrice | null {
  const perMillion = (key: string): number | null => {
    const value = Number(pricing?.[key]);
    return pricing?.[key] !== undefined && Number.isFinite(value) && value >= 0
      ? Number((value * 1_000_000).toPrecision(12)) // drop float noise: 0.09999999999999999 -> 0.1
      : null;
  };
  const input = perMillion('prompt');
  const output = perMillion('completion');
  if (input === null || output === null) return null;
  return {
    input,
    output,
    cacheRead: perMillion('input_cache_read') ?? input,
    cacheWrite: perMillion('input_cache_write') ?? input,
  };
}
