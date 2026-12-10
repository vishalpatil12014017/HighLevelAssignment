import { describe, expect, it } from 'vitest';
import { ScorerDefinitionSchema, ScorerListSchema } from '../src/index.js';

const parse = (input: unknown) => ScorerDefinitionSchema.safeParse(input);

describe('scorer definitions', () => {
  it('llm_judge votes: default 1, odd only, at most 5', () => {
    expect(ScorerDefinitionSchema.parse({ type: 'llm_judge', rubric: 'r' })).toMatchObject({ votes: 1 });
    expect(parse({ type: 'llm_judge', rubric: 'r', votes: 3 }).success).toBe(true);
    expect(parse({ type: 'llm_judge', rubric: 'r', votes: 5 }).success).toBe(true);
    // Strict: a misspelt "vote: 5" is an error, not a silent single vote.
    expect(parse({ type: 'llm_judge', rubric: 'r', vote: 5 }).success).toBe(false);
    for (const votes of [0, 2, 4, 7, 1.5]) {
      expect(parse({ type: 'llm_judge', rubric: 'r', votes }).success, String(votes)).toBe(false);
    }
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
