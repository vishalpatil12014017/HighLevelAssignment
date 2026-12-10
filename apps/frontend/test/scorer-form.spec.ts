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
      { ...newScorerDraft('json'), jsonRequiredKeys: 'a.b', jsonTypes: 'a.b: number', jsonEquals: '{"c": [1]}' },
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

  it('builds a json scorer from the comma lists and the JSON object, and sends only what is set', () => {
    const draft = {
      ...newScorerDraft('json'),
      jsonFile: ' out.json ',
      jsonRequiredKeys: 'user.name, items.0.id',
      jsonTypes: 'user.age: number, tags : array',
      jsonEquals: '{ "status": "ok" }',
    };
    expect(toScorer(draft)).toEqual({
      type: 'json',
      required: true,
      path: 'out.json',
      requiredKeys: ['user.name', 'items.0.id'],
      types: { 'user.age': 'number', tags: 'array' },
      equals: { status: 'ok' },
    });
    expect(toScorer(newScorerDraft('json'))).toEqual({ type: 'json', required: true });
    // A type entry without ": type" is sent with an empty type, so validation fails instead of dropping it.
    const noType = toScorer({ ...newScorerDraft('json'), jsonTypes: 'user.age, tags: array' });
    expect(noType).toMatchObject({ types: { 'user.age': '', tags: 'array' } });
    expect(ScorerDefinitionSchema.safeParse(noType).success).toBe(false);
    // Invalid JSON is passed through as text so the API's validation names the problem.
    expect(ScorerDefinitionSchema.safeParse(toScorer({ ...newScorerDraft('json'), jsonEquals: '{oops' })).success).toBe(
      false,
    );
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
