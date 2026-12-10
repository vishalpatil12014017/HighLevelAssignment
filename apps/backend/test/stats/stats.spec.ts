import { describe, expect, it } from 'vitest';
import {
  bootstrapMeanCi,
  holmAdjust,
  median,
  minimumDetectableDiff,
  pairedPermutationTest,
  seededRandom,
  wilsonInterval,
} from '../../src/stats/stats.js';

describe('wilsonInterval', () => {
  it('matches the textbook value for 8 of 10', () => {
    const ci = wilsonInterval(8, 10)!;
    expect(ci.low).toBeCloseTo(0.4902, 3);
    expect(ci.high).toBeCloseTo(0.9433, 3);
  });

  it('stays inside [0, 1] at the extremes and is null without data', () => {
    expect(wilsonInterval(0, 5)!.low).toBe(0);
    expect(wilsonInterval(5, 5)!.high).toBe(1);
    expect(wilsonInterval(0, 0)).toBeNull();
  });
});

describe('bootstrapMeanCi', () => {
  it('is reproducible with the same seed', () => {
    const values = [0.2, -0.1, 0.5, 0, 0.3, 0.1];
    expect(bootstrapMeanCi(values, { seed: 7 })).toEqual(bootstrapMeanCi(values, { seed: 7 }));
  });

  it('collapses to the value when every value is the same', () => {
    const ci = bootstrapMeanCi([0.4, 0.4, 0.4])!;
    expect(ci.low).toBeCloseTo(0.4, 12);
    expect(ci.high).toBeCloseTo(0.4, 12);
  });

  it('contains the sample mean', () => {
    const values = [1, 0, 1, 1, 0, 1, 1, 0.5];
    const ci = bootstrapMeanCi(values)!;
    const m = values.reduce((a, b) => a + b, 0) / values.length;
    expect(ci.low).toBeLessThanOrEqual(m);
    expect(ci.high).toBeGreaterThanOrEqual(m);
  });
});

describe('pairedPermutationTest', () => {
  it('gives the exact p-value when every task moves the same way', () => {
    expect(pairedPermutationTest([1, 1, 1, 1, 1])).toBeCloseTo(2 / 32, 12); // never < 0.05 with 5 tasks
    expect(pairedPermutationTest([1, 1, 1, 1, 1, 1])).toBeCloseTo(2 / 64, 12);
  });

  it('ignores tied tasks in the count of extreme patterns', () => {
    expect(pairedPermutationTest([1, 1, 1, 1, 1, 1, 1, 0, 0, 0])).toBeCloseTo(2 / 128, 12);
  });

  it('returns 1 when nothing changed and null without data', () => {
    expect(pairedPermutationTest([0, 0, 0])).toBe(1);
    expect(pairedPermutationTest([])).toBeNull();
  });

  it('uses a reproducible Monte Carlo estimate for many tasks', () => {
    const diffs = Array.from({ length: 30 }, (_, i) => (i % 5 === 0 ? -0.2 : 0.5));
    const p = pairedPermutationTest(diffs)!;
    expect(p).toBeLessThan(0.001);
    expect(pairedPermutationTest(diffs)).toBe(p);
  });
});

describe('holmAdjust', () => {
  // Expected values agree with statsmodels' multipletests(method='holm') and R's p.adjust.
  const close = (actual: (number | null)[], expected: (number | null)[]) => {
    expect(actual).toHaveLength(expected.length);
    actual.forEach((a, i) => (expected[i] === null ? expect(a).toBeNull() : expect(a).toBeCloseTo(expected[i]!, 12)));
  };

  it('multiplies the k-th smallest p by (m - k) and keeps the input order', () => {
    close(holmAdjust([0.01, 0.04, 0.03, 0.005]), [0.03, 0.06, 0.06, 0.02]);
  });

  it('never lets a larger raw p end up with a smaller adjusted p (running maximum)', () => {
    // 0.04 alone would be 0.04 × 1; it must not drop below the 0.06 of the smaller 0.03.
    close(holmAdjust([0.03, 0.04]), [0.06, 0.06]);
    close(holmAdjust([0.0625, 0.03125, 0.015625]), [0.0625, 0.0625, 0.046875]);
  });

  it('caps at 1, treats ties alike, and leaves a single test unchanged', () => {
    close(holmAdjust([0.5, 0.6]), [1, 1]);
    close(holmAdjust([0.02, 0.02, 0.02]), [0.06, 0.06, 0.06]);
    close(holmAdjust([0.03]), [0.03]);
    expect(holmAdjust([])).toEqual([]);
  });

  it('skips untested entries: they stay null and do not count in m', () => {
    close(holmAdjust([null, 0.02, 0.04, null]), [null, 0.04, 0.04, null]);
  });

  it('is between the raw p and Bonferroni for any input', () => {
    const random = seededRandom(7);
    for (let run = 0; run < 200; run++) {
      const ps = Array.from({ length: 1 + Math.floor(random() * 10) }, () => random() ** 3);
      holmAdjust(ps).forEach((adj, i) => {
        expect(adj!).toBeGreaterThanOrEqual(ps[i]!);
        expect(adj!).toBeLessThanOrEqual(Math.min(1, ps[i]! * ps.length) + 1e-15);
      });
    }
  });
});

describe('helpers', () => {
  it('median handles even and odd lengths', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('minimumDetectableDiff shrinks with more tasks and is null without spread', () => {
    const few = minimumDetectableDiff([0, 1, 0, 1])!;
    const many = minimumDetectableDiff(Array.from({ length: 16 }, (_, i) => i % 2))!;
    expect(many).toBeLessThan(few);
    expect(minimumDetectableDiff([0.5, 0.5, 0.5])).toBeNull();
  });

  it('seededRandom is deterministic and in [0, 1)', () => {
    const a = seededRandom(1);
    const b = seededRandom(1);
    for (let i = 0; i < 100; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
  });
});
