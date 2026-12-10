import { ScorerDefinitionSchema, slugify } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { newScorerDraft, splitList, toScorer } from '../src/lib/scorer-form';

describe('toScorer', () => {
  it('builds a valid definition for every scorer type', () => {
    const drafts = [
      { ...newScorerDraft('exact'), expected: '42' },
      { ...newScorerDraft('regex'), pattern: '^\\d+$', flags: 'i' },
      { ...newScorerDraft('tool_call'), tool: 'terminal', min: '1', max: '' },
      { ...newScorerDraft('file'), path: 'out.md', fileCheck: 'matches' as const, fileText: '^STATUS' },
      { ...newScorerDraft('command'), run: 'node --test', expectExitCode: '0' },
      { ...newScorerDraft('llm_judge'), rubric: 'Correct and short', referenceFiles: ['a.txt'] },
      { ...newScorerDraft('budget'), maxTokens: '50000', maxSeconds: '90', maxToolCalls: '10' },
    ];
    for (const draft of drafts) {
      expect(ScorerDefinitionSchema.safeParse(toScorer(draft)).success, draft.type).toBe(true);
    }
  });

  it('only sends the fields that are set', () => {
    expect(toScorer({ ...newScorerDraft('tool_call'), tool: ' write_file ', max: '0' })).toEqual({
      type: 'tool_call',
      required: true,
      tool: 'write_file',
      max: 0,
    });
    expect(toScorer({ ...newScorerDraft('file'), path: 'x.txt', name: ' has x ', required: false })).toEqual({
      type: 'file',
      path: 'x.txt',
      name: 'has x',
      required: false,
    });
  });

  it('builds a budget scorer: seconds become maxDurationMs, 0 tool calls is kept, empty limits are left out', () => {
    expect(toScorer({ ...newScorerDraft('budget'), maxSeconds: '1.5', maxToolCalls: '0' })).toEqual({
      type: 'budget',
      required: true,
      maxDurationMs: 1500,
      maxToolCalls: 0,
    });
    // A tiny positive limit rounds up to 1 ms instead of becoming an invalid 0.
    expect(toScorer({ ...newScorerDraft('budget'), maxSeconds: '0.0004' })).toMatchObject({ maxDurationMs: 1 });
    // No limit at all is sent as such, so the API says "set at least one" rather than accepting a no-op.
    expect(ScorerDefinitionSchema.safeParse(toScorer(newScorerDraft('budget'))).success).toBe(false);
  });

  it('accepts numbers as well as strings from number inputs', () => {
    const draft = { ...newScorerDraft('llm_judge'), rubric: 'r', passThreshold: 0.9 as unknown as string };
    expect(toScorer(draft)).toMatchObject({ passThreshold: 0.9 });
  });
});

describe('helpers', () => {
  it('splits comma lists and makes slugs', () => {
    expect(splitList('a, b , ,c')).toEqual(['a', 'b', 'c']);
    expect(slugify('GPT 5 (no tools)')).toBe('gpt-5-no-tools');
    expect(slugify('Café résumé')).toBe('cafe-resume');
    expect(slugify('!!!')).toBe('');
  });
});
