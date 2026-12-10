import type { Interval } from '@evals/shared';
import { bootstrapMeanCi, pairedPermutationTest } from './stats.js';

export const CONFIDENCE = 0.95;
export const BOOTSTRAP_RESAMPLES = 10_000;
export const SEED = 42;
const BOOTSTRAP = { resamples: BOOTSTRAP_RESAMPLES, confidence: CONFIDENCE, seed: SEED };

/** One pair of configs, as per-task differences (candidate minus baseline). */
export interface PairInput {
  baseline: string;
  candidate: string;
  diffs: number[];
  scoreDiffs: number[];
}

export interface PassStats {
  ci: Interval | null;
  pValue: number | null;
}

/** Least-recently-used map with a size bound. */
class Lru<V> {
  readonly #map = new Map<string, V>();
  constructor(private readonly size: number) {}

  get(key: string): V | undefined {
    const value = this.#map.get(key);
    if (value !== undefined) {
      this.#map.delete(key); // re-inserted as the most recently used
      this.#map.set(key, value);
    }
    return value;
  }

  has(key: string): boolean {
    return this.#map.has(key);
  }

  set(key: string, value: V): void {
    this.#map.set(key, value);
    if (this.#map.size > this.size) this.#map.delete(this.#map.keys().next().value!);
  }

  get count(): number {
    return this.#map.size;
  }

  clear(): void {
    this.#map.clear();
  }
}

/**
 * The resampling is the slow part (about 15 ms a pair with 30 tasks, and n configs make
 * n(n-1)/2 pairs). With a fixed seed its results depend only on the differences, so they are
 * kept by value: the pass-rate statistics by the pass-rate differences, the score interval by
 * the score differences, so a change to one does not recompute the other. Same input, same
 * numbers, cached or not. Bounded: the largest run (26 configs) needs 325 of each.
 */
export const STATS_CACHE_SIZE = 2_000;
const passCache = new Lru<PassStats>(STATS_CACHE_SIZE);
const scoreCache = new Lru<{ ci: Interval | null }>(STATS_CACHE_SIZE);
let computed = { pass: 0, score: 0 };

const keyOf = (values: number[]) => values.join(',');

export function passStats(diffs: number[]): PassStats {
  const key = keyOf(diffs);
  const hit = passCache.get(key);
  if (hit) return hit;
  computed.pass++;
  const stats = { ci: bootstrapMeanCi(diffs, BOOTSTRAP), pValue: pairedPermutationTest(diffs, { seed: SEED }) };
  passCache.set(key, stats);
  return stats;
}

export function scoreCi(scoreDiffs: number[]): Interval | null {
  const key = keyOf(scoreDiffs);
  const hit = scoreCache.get(key);
  if (hit) return hit.ci;
  computed.score++;
  const ci = bootstrapMeanCi(scoreDiffs, BOOTSTRAP);
  scoreCache.set(key, { ci });
  return ci;
}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Computes the statistics of the pairs not in the cache yet, one at a time, letting the event
 * loop run in between: a large report then delays other requests and the run's live stream by
 * one pair's computation (milliseconds), not by the whole report (seconds). Called before the
 * synchronous buildReport, which then finds everything cached.
 */
export async function warmPairStats(pairs: PairInput[]): Promise<void> {
  for (const { diffs, scoreDiffs } of pairs) {
    if (!passCache.has(keyOf(diffs))) {
      passStats(diffs);
      await nextTurn();
    }
    if (!scoreCache.has(keyOf(scoreDiffs))) {
      scoreCi(scoreDiffs);
      await nextTurn();
    }
  }
}

/** For tests: computations since the last clear (cache misses), and the number of entries. */
export const pairStatsCache = {
  computed: () => ({ ...computed }),
  entries: () => ({ pass: passCache.count, score: scoreCache.count }),
  clear: () => {
    passCache.clear();
    scoreCache.clear();
    computed = { pass: 0, score: 0 };
  },
};
