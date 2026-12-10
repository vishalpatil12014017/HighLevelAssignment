import { describe, expect, it } from 'vitest';
import {
  CreateConfigSchema,
  CreateTaskSchema,
  ExperimentFileSchema,
  MAX_SYSTEM_PROMPT_CHARS,
  RunSnapshotSchema,
  slugify,
} from '../src/index.js';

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

  it('takes a trimmed system prompt in the settings, and refuses empty, oversized or misspelt ones', () => {
    const config = (settings: unknown) =>
      CreateConfigSchema.safeParse({ name: 'X', provider: 'anthropic', model: 'm', settings });
    expect(config({ systemPrompt: '  Be brief.\n' }).data?.settings).toEqual({ systemPrompt: 'Be brief.' });
    expect(config({ systemPrompt: '   ' }).success).toBe(false);
    expect(config({ systemPrompt: 'x'.repeat(MAX_SYSTEM_PROMPT_CHARS + 1) }).success).toBe(false);
    expect(config({ system_prompt: 'Be brief.' }).success).toBe(false);
    expect(config({ maxTurns: 5 }).data?.settings).toEqual({ maxTurns: 5 });
  });

  it('reads run snapshots from before system prompts existed', () => {
    const configs = [
      {
        id: 'c',
        slug: 'c',
        name: 'C',
        label: 'A',
        provider: 'anthropic',
        model: 'm',
        toolsets: [],
        skills: [],
        memoryEnabled: false,
        settings: { maxTurns: 4 },
      },
    ];
    const parsed = RunSnapshotSchema.shape.configs.parse(configs);
    expect(parsed[0]!.settings).toEqual({ maxTurns: 4 });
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
