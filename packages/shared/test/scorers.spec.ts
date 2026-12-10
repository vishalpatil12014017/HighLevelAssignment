import { describe, expect, it } from 'vitest';
import { ScorerDefinitionSchema, ScorerListSchema } from '../src/index.js';

const parse = (input: unknown) => ScorerDefinitionSchema.safeParse(input);

describe('scorer definitions', () => {
  it('budget: needs at least one limit, and refuses misspelt or impossible limits', () => {
    expect(parse({ type: 'budget' }).success).toBe(false);
    expect(parse({ type: 'budget', max_tokens: 1000 }).success).toBe(false);
    expect(parse({ type: 'budget', maxTokens: 1000, max_seconds: 5 }).success).toBe(false);
    expect(parse({ type: 'budget', maxTokens: 0 }).success).toBe(false);
    expect(parse({ type: 'budget', maxDurationMs: 1.5 }).success).toBe(false);
    expect(parse({ type: 'budget', maxToolCalls: -1 }).success).toBe(false);
    expect(ScorerDefinitionSchema.parse({ type: 'budget', maxToolCalls: 0 })).toEqual({
      type: 'budget',
      required: true,
      maxToolCalls: 0,
    });
  });

  it('applies defaults', () => {
    expect(ScorerDefinitionSchema.parse({ type: 'exact', expected: '391' })).toEqual({
      type: 'exact',
      expected: '391',
      required: true,
      caseSensitive: false,
      trim: true,
    });
  });

  it('rejects an invalid regular expression', () => {
    expect(parse({ type: 'regex', pattern: '(' }).success).toBe(false);
  });

  it('rejects stateful regex flags', () => {
    expect(parse({ type: 'regex', pattern: 'a', flags: 'g' }).success).toBe(false);
  });

  it('rejects file paths that leave the workspace', () => {
    for (const path of ['../x', '/etc/passwd', 'a/../../b', 'C:\\x']) {
      expect(parse({ type: 'file', path }).success).toBe(false);
    }
  });

  it('rejects a tool_call max below min', () => {
    expect(parse({ type: 'tool_call', tool: 'x', min: 2, max: 1 }).success).toBe(false);
  });

  it('rejects unknown scorer types', () => {
    expect(parse({ type: 'vibes' }).success).toBe(false);
  });

  it('requires at least one required scorer in a list', () => {
    const list = [{ type: 'exact', expected: 'a', required: false }];
    expect(ScorerListSchema.safeParse(list).success).toBe(false);
  });
});
