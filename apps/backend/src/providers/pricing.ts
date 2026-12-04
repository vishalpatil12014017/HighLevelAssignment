import type { ModelPrice } from '@evals/shared';

export type { ModelPrice };

export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * Built-in prices: Anthropic first-party list prices (checked 2026-12-04). Cache writes are 1.25x input
 * (5-minute cache). Haiku 5.5's cache-read price was not in our source; 0.1x input is assumed,
 * and its prices apply to prompts up to 100K tokens. OpenRouter models are priced from
 * OpenRouter's own model list when a run starts (ModelListService.price). Anything else gets no
 * cost (null).
 */
const PRICES: Record<string, ModelPrice> = {
  'anthropic/claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'anthropic/claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'anthropic/claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
};

export function priceOf(provider: string, model: string): ModelPrice | undefined {
  return PRICES[`${provider}/${model}`];
}

/** Cost in USD. Hermes' input count already includes cached tokens, so they are split out first (D14). */
export function costUsd(price: ModelPrice | null | undefined, t: TokenCounts): number | null {
  if (!price) return null;
  const uncached = Math.max(0, t.input - t.cacheRead - t.cacheWrite);
  return (
    (uncached * price.input +
      t.cacheRead * price.cacheRead +
      t.cacheWrite * price.cacheWrite +
      t.output * price.output) /
    1_000_000
  );
}
