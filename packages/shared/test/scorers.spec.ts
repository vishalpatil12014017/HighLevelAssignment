import { describe, expect, it } from 'vitest';
import { ScorerDefinitionSchema, ScorerListSchema } from '../src/index.js';

const parse = (input: unknown) => ScorerDefinitionSchema.safeParse(input);

describe('scorer definitions', () => {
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

describe('judge short-circuit flag', () => {
  it('is off unless a task turns it on, so existing tasks and old run snapshots parse unchanged', () => {
    expect(ScorerDefinitionSchema.parse({ type: 'llm_judge', rubric: 'r' })).toMatchObject({
      skipIfRequiredFails: false,
    });
    expect(ScorerDefinitionSchema.parse({ type: 'llm_judge', rubric: 'r', skipIfRequiredFails: true })).toMatchObject({
      skipIfRequiredFails: true,
    });
    expect(parse({ type: 'llm_judge', rubric: 'r', skipIfRequiredFails: 'yes' }).success).toBe(false);
  });
});
