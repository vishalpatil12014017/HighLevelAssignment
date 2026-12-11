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

describe('holmAdjust', () => {
  it('matches the textbook step-down values, in input order', () => {
    // Sorted 0.01, 0.03, 0.04 → ×3, ×2, ×1 = 0.03, 0.06, 0.04 → running max 0.03, 0.06, 0.06.
    const adjusted = holmAdjust([0.01, 0.04, 0.03]);
    expect(adjusted[0]).toBeCloseTo(0.03, 12);
    expect(adjusted[1]).toBeCloseTo(0.06, 12);
    expect(adjusted[2]).toBeCloseTo(0.06, 12);
  });

  it('caps at 1, leaves untested entries null and does not count them', () => {
    expect(holmAdjust([0.6, null, 0.4])).toEqual([0.8, null, 0.8]);
    expect(holmAdjust([0.02, null])).toEqual([0.02, null]);
    expect(holmAdjust([0.9, 0.8])).toEqual([1, 1]);
    expect(holmAdjust([])).toEqual([]);
  });
});
