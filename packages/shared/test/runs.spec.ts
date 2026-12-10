import { describe, expect, it } from 'vitest';
import { RetryRunSchema } from '../src/runs.js';

describe('RetryRunSchema', () => {
  it('defaults to every status that never produced a result', () => {
    expect(RetryRunSchema.parse({})).toEqual({ statuses: ['error', 'timeout', 'cancelled'] });
  });

  it('refuses statuses that carry a real result or an integrity violation', () => {
    for (const status of ['passed', 'failed', 'invalid', 'queued', 'running']) {
      expect(RetryRunSchema.safeParse({ statuses: [status] }).success, status).toBe(false);
    }
  });

  it('refuses empty lists and unknown fields', () => {
    expect(RetryRunSchema.safeParse({ statuses: [] }).success).toBe(false);
    expect(RetryRunSchema.safeParse({ trialIds: [] }).success).toBe(false);
    expect(RetryRunSchema.safeParse({ everything: true }).success).toBe(false);
  });
});
