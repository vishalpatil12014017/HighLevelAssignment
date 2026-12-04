import { describe, expect, it } from 'vitest';
import { duration, pct, points, pValue, usd } from '../src/lib/format';

describe('format', () => {
  it('formats pass rates and point differences', () => {
    expect(pct(0.734)).toBe('73%');
    expect(pct(null)).toBe('—');
    expect(points(0.25)).toBe('+25 pp');
    expect(points(-0.1)).toBe('−10 pp');
    expect(points(0)).toBe('±0 pp');
  });

  it('formats small costs with enough precision', () => {
    expect(usd(0.00049)).toBe('$0.00049');
    expect(usd(2.5)).toBe('$2.50');
    expect(usd(null)).toBe('—');
  });

  it('formats durations and p-values', () => {
    expect(duration(850)).toBe('850 ms');
    expect(duration(18_300)).toBe('18.3 s');
    expect(duration(125_000)).toBe('2 min 5 s');
    expect(pValue(0.0001)).toBe('p < 0.001');
    expect(pValue(0.0312)).toBe('p = 0.031');
  });
});
