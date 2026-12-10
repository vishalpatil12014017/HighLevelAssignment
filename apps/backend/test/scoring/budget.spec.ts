import { describe, expect, it } from 'vitest';
import { scoreBudget } from '../../src/scoring/scorers/budget.js';
import { outcome, scorer, toolUse } from './helpers.js';

const used = outcome({
  usage: { tokens: { input: 900, output: 100 }, durationMs: 12_000 },
  events: [toolUse('terminal'), toolUse('write_file'), toolUse('terminal')],
});

describe('budget scorer', () => {
  it('passes when every limit is kept, limits being inclusive', () => {
    const def = scorer({ type: 'budget', maxTokens: 1000, maxDurationMs: 12_000, maxToolCalls: 3 });
    const r = scoreBudget(def, used);
    expect(r).toMatchObject({ passed: true, value: 1, details: { tokens: 1000, durationMs: 12_000, toolCalls: 3 } });
    expect(r.reason).toBe('Within budget: 1000 tokens (max 1000), 12.0s (max 12.0s), 3 tool call(s) (max 3).');
  });

  it('gives partial credit per limit and names each one that was broken', () => {
    const def = scorer({ type: 'budget', maxTokens: 999, maxDurationMs: 60_000, maxToolCalls: 2 });
    const r = scoreBudget(def, used);
    expect(r.passed).toBe(false);
    expect(r.value).toBeCloseTo(1 / 3);
    expect(r.reason).toBe('Over budget on 2 of 3: 1000 tokens (max 999), 3 tool call(s) (max 2).');
    expect(r.details).toMatchObject({ broken: ['1000 tokens (max 999)', '3 tool call(s) (max 2)'] });
  });

  it('counts input and output tokens, and only the limits that are set', () => {
    const r = scoreBudget(scorer({ type: 'budget', maxTokens: 1000 }), used);
    expect(r).toMatchObject({ passed: true, value: 1 });
    expect(r.reason).not.toContain('tool call');
  });

  it('maxToolCalls 0 forbids tools', () => {
    const def = scorer({ type: 'budget', maxToolCalls: 0 });
    expect(scoreBudget(def, outcome()).passed).toBe(true);
    expect(scoreBudget(def, outcome({ events: [toolUse('terminal')] })).passed).toBe(false);
  });

  it('fails the token limit when the agent reported no usage, but still judges the others', () => {
    const def = scorer({ type: 'budget', maxTokens: 10_000, maxDurationMs: 60_000 });
    const r = scoreBudget(def, outcome({ usage: { tokens: null, durationMs: 5_000 } }));
    expect(r).toMatchObject({ passed: false, value: 0.5, details: { tokens: null } });
    expect(r.reason).toContain('tokens unknown');
  });
});
