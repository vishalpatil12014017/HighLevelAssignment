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

  it('sends judge votes only when more than one', () => {
    const judge = { ...newScorerDraft('llm_judge'), rubric: 'r' };
    expect(toScorer(judge)).not.toHaveProperty('votes');
    expect(toScorer({ ...judge, votes: '3' })).toMatchObject({ votes: 3 });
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
