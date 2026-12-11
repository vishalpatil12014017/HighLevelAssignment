import { describe, expect, it } from 'vitest';
import { checkState } from '../src/lib/checks';

describe('checkState', () => {
  it('shows a skipped judge as not run, and other checks as passed or failed', () => {
    expect(checkState({ passed: false, details: { skipped: true, skippedAfter: 'exact' } })).toBe('not_run');
    expect(checkState({ passed: true, details: null })).toBe('passed');
    expect(checkState({ passed: false })).toBe('failed');
    expect(checkState({ passed: false, details: { scorerError: true } })).toBe('failed');
  });
});
