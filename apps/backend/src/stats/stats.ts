import type { Interval } from '@evals/shared';

/** Two-sided 95% normal quantile. */
export const Z_95 = 1.959963984540054;
/** Normal quantile for 80% power. */
const Z_POWER_80 = 0.8416212335729143;

/** Small, fast, seedable PRNG (mulberry32), so bootstrap and permutation results are reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function sampleSd(values: number[]): number {
  const m = mean(values);
  if (m === null || values.length < 2) return 0;
  return Math.sqrt(values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1));
}

/** Wilson score interval for a proportion: well-behaved at small n and at 0% / 100%. */
export function wilsonInterval(successes: number, n: number, z = Z_95): Interval | null {
  if (n === 0) return null;
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/** Percentile bootstrap CI for the mean of `values` (resampling the values with replacement). */
export function bootstrapMeanCi(
  values: number[],
  { resamples = 10_000, confidence = 0.95, seed = 42 } = {},
): Interval | null {
  const n = values.length;
  if (n === 0) return null;
  const random = seededRandom(seed);
  const means = new Float64Array(resamples);
  for (let b = 0; b < resamples; b++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += values[Math.floor(random() * n)] as number;
    means[b] = sum / n;
  }
  means.sort();
  const alpha = (1 - confidence) / 2;
  return { low: quantile(means, alpha), high: quantile(means, 1 - alpha) };
}

/**
 * Two-sided paired sign-flip permutation test: under "no difference", each task's difference is
 * equally likely to have either sign. Exact enumeration for up to `exactUpTo` tasks, otherwise
 * a seeded Monte Carlo estimate.
 */
export function pairedPermutationTest(
  diffs: number[],
  { exactUpTo = 16, resamples = 20_000, seed = 42 } = {},
): number | null {
  const n = diffs.length;
  if (n === 0) return null;
  const observed = Math.abs(diffs.reduce((a, b) => a + b, 0));
  const atLeastAsExtreme = (s: number): boolean => Math.abs(s) >= observed - 1e-12;

  if (n <= exactUpTo) {
    const total = 2 ** n;
    let extreme = 0;
    for (let mask = 0; mask < total; mask++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += mask & (1 << i) ? -(diffs[i] as number) : (diffs[i] as number);
      if (atLeastAsExtreme(s)) extreme++;
    }
    return extreme / total;
  }

  const random = seededRandom(seed);
  let extreme = 0;
  for (let b = 0; b < resamples; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += random() < 0.5 ? -(diffs[i] as number) : (diffs[i] as number);
    if (atLeastAsExtreme(s)) extreme++;
  }
  return (extreme + 1) / (resamples + 1);
}

/**
 * Holm–Bonferroni adjusted p-values, in the input order. Sorted ascending, the k-th smallest
 * (k from 0) is multiplied by (m - k), and a running maximum keeps the adjusted values in the
 * same order as the raw ones, so a test is never rejected after one with a smaller p was not.
 * Controls the chance of any false "better"/"worse" across all m tests at the 5% level, and is
 * never stricter than Bonferroni (p × m). Null entries were not tested: they stay null and do not
 * count in m.
 */
export function holmAdjust(pValues: (number | null)[]): (number | null)[] {
  const tested = pValues.flatMap((p, i) => (p === null ? [] : [{ p, i }])).sort((a, b) => a.p - b.p || a.i - b.i);
  const m = tested.length;
  const adjusted: (number | null)[] = pValues.map(() => null);
  let runningMax = 0;
  tested.forEach(({ p, i }, k) => {
    runningMax = Math.max(runningMax, Math.min(1, (m - k) * p));
    adjusted[i] = runningMax;
  });
  return adjusted;
}

/**
 * Approximate smallest mean difference detectable with 80% power at the 5% level, from the
 * observed spread of per-task differences. Null when it cannot be estimated.
 */
export function minimumDetectableDiff(diffs: number[]): number | null {
  if (diffs.length < 2) return null;
  const sd = sampleSd(diffs);
  if (sd === 0) return null;
  return ((Z_95 + Z_POWER_80) * sd) / Math.sqrt(diffs.length);
}

function quantile(sorted: Float64Array, q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] as number;
  const b = sorted[hi] as number;
  return a + (b - a) * (pos - lo);
}
