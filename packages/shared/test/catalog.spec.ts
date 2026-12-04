import { describe, expect, it } from 'vitest';
import { CreateConfigSchema, CreateTaskSchema, ExperimentFileSchema, slugify } from '../src/index.js';

const task = { name: 'T', prompt: 'p', scorers: [{ type: 'exact', expected: '1' }] };

describe('slugify', () => {
  it('makes file-safe names', () => {
    expect(slugify('GPT 5 (no tools)')).toBe('gpt-5-no-tools');
    expect(slugify('  Café résumé  ')).toBe('cafe-resume');
    expect(slugify('a'.repeat(59) + ' b')).toBe('a'.repeat(59));
    expect(slugify('!!!')).toBe('');
  });
});

describe('create schemas', () => {
  it('accepts a config with or without a slug', () => {
    expect(CreateConfigSchema.parse({ name: 'X', provider: 'openrouter', model: 'a/b' })).toMatchObject({
      toolsets: [],
      memory: false,
    });
    expect(CreateConfigSchema.safeParse({ name: 'X', provider: 'p', model: 'm', slug: 'Bad Slug' }).success).toBe(
      false,
    );
  });

  it('needs exactly one of suite and newSuite', () => {
    expect(CreateTaskSchema.safeParse({ suite: 'core', task }).success).toBe(true);
    expect(CreateTaskSchema.safeParse({ newSuite: { name: 'N' }, task }).success).toBe(true);
    expect(CreateTaskSchema.safeParse({ task }).success).toBe(false);
    expect(CreateTaskSchema.safeParse({ suite: 'core', newSuite: { name: 'N' }, task }).success).toBe(false);
  });

  it('rejects duplicate and unsafe fixture paths', () => {
    const dup = [
      { path: 'a.txt', content: '' },
      { path: 'a.txt', content: '' },
    ];
    expect(CreateTaskSchema.safeParse({ suite: 'core', task, fixtures: dup }).success).toBe(false);
    const unsafe = [{ path: '../a.txt', content: '' }];
    expect(CreateTaskSchema.safeParse({ suite: 'core', task, fixtures: unsafe }).success).toBe(false);
  });

  it('keeps experiment config lists unique', () => {
    expect(ExperimentFileSchema.safeParse({ name: 'E', suite: 's', configs: ['a', 'a'] }).success).toBe(false);
  });
});
