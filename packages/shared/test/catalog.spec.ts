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

  it('accepts a system prompt of exactly the maximum length, counted after trimming', () => {
    const config = (systemPrompt: string) =>
      CreateConfigSchema.safeParse({ name: 'X', provider: 'anthropic', model: 'm', settings: { systemPrompt } });
    const longest = 'x'.repeat(MAX_SYSTEM_PROMPT_CHARS);
    expect(config(longest).success).toBe(true);
    expect(config(`  ${longest}\n`).success).toBe(true);
  });

  it('refuses characters a Hermes profile cannot carry, in the system prompt and the model', () => {
    const config = (model: string, systemPrompt?: string) =>
      CreateConfigSchema.safeParse({ name: 'X', provider: 'anthropic', model, settings: { systemPrompt } });
    for (const bad of ['\u0080', '\u0085', '\u007F', '\u009F', '\uFFFE', '\uFFFF', '\uD800', '\uDC00']) {
      expect(config('m', `Be${bad}brief.`).success, `prompt with U+${bad.charCodeAt(0).toString(16)}`).toBe(false);
      expect(config(`m${bad}`).success, `model with U+${bad.charCodeAt(0).toString(16)}`).toBe(false);
    }
    // Ordinary text, including tabs, line breaks, accents and emoji (a valid surrogate pair), is fine.
    expect(config('m', 'Réponds en français.\n\tBe brief. 👍 \u2028').success).toBe(true);
  });

  it('refuses "${" in a system prompt, which Hermes would expand from its environment', () => {
    const config = (systemPrompt: string) =>
      CreateConfigSchema.safeParse({ name: 'X', provider: 'anthropic', model: 'm', settings: { systemPrompt } });
    const refused = config('Your key is ${ANTHROPIC_API_KEY}.');
    expect(refused.success).toBe(false);
    expect(refused.error?.issues[0]?.message).toContain('${');
    expect(config('Prices are in $ and {braces} are fine; so is $HOME.').success).toBe(true);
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
