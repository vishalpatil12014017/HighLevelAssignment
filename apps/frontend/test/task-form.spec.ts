import { CreateTaskSchema, ScorerDefinitionSchema } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { fromScorer, newScorerDraft, toScorer } from '../src/lib/scorer-form';
import { checkTaskJson, commandsOf, NEW_SUITE, useTaskForm } from '../src/lib/task-form';

const FULL = {
  newSuite: { slug: 'my-suite', name: 'My suite', description: 'Mine' },
  slug: 'count-words',
  task: {
    name: 'Count words',
    prompt: 'How many words are in notes.txt? Reply with the number only.',
    timeoutSec: 120,
    difficulty: 'easy',
    source: { benchmark: 'Own', id: '1', license: 'MIT' },
    tags: ['files', 'counting'],
    scorers: [
      { type: 'exact', required: true, expected: '4', caseSensitive: false, trim: false },
      { type: 'regex', required: false, pattern: '^\\d+$', flags: 'i' },
      { type: 'tool_call', required: false, tool: 'read_file', min: 1, inputMatches: { path: 'notes' } },
      { type: 'file', required: false, path: 'out.md', equals: 'x', matches: '^x$' },
      { type: 'command', required: false, run: 'test -f out.md', expectExitCode: 0, timeoutSec: 30 },
      {
        type: 'llm_judge',
        name: 'clear',
        required: false,
        rubric: 'Bare number.',
        passThreshold: 0.8,
        includeToolCalls: true,
        referenceFiles: ['notes.txt'],
      },
    ],
  },
  fixtures: [{ path: 'notes.txt', content: 'one two three four' }],
};

describe('fromScorer', () => {
  it('is the inverse of toScorer for every type, keeping fields the form does not show', () => {
    for (const scorer of FULL.task.scorers) {
      expect(toScorer(fromScorer(scorer)), scorer.type).toEqual(scorer);
    }
  });

  it('drops hidden fields when the scorer type is changed in the form', () => {
    const draft = fromScorer({ type: 'tool_call', tool: 'terminal', inputMatches: { command: 'ls' } });
    draft.type = 'exact';
    draft.expected = 'hi';
    expect(toScorer(draft)).toEqual({ type: 'exact', required: true, expected: 'hi', caseSensitive: false });
  });

  it("drops a file scorer's second condition when its check is changed", () => {
    const draft = fromScorer({ type: 'file', path: 'a.md', equals: 'x', matches: '^x$' });
    draft.fileCheck = 'exists';
    expect(toScorer(draft)).toEqual({ type: 'file', required: true, path: 'a.md' });
  });

  it('loads what it can from partial input and defaults the rest', () => {
    const draft = fromScorer({ type: 'nonsense', required: 'yes' });
    expect(draft).toMatchObject({ type: 'exact', required: true, expected: '' });
    expect(ScorerDefinitionSchema.safeParse(toScorer({ ...newScorerDraft('llm_judge'), rubric: 'r' })).success).toBe(
      true,
    );
  });
});

describe('useTaskForm', () => {
  it('round-trips a full task body without losing anything', () => {
    const form = useTaskForm();
    form.load(FULL);
    expect(form.suite.value).toBe(NEW_SUITE);
    expect(form.toInput()).toEqual(FULL);
    expect(CreateTaskSchema.safeParse(form.toInput()).success).toBe(true);
  });

  it('keeps the suite choice when the input has none (AI drafts)', () => {
    const form = useTaskForm('core');
    form.load({ task: { name: 'x' } });
    expect(form.suite.value).toBe('core');
    expect(form.toInput()).toMatchObject({ suite: 'core', task: { name: 'x', timeoutSec: 180, tags: [] } });
    expect(form.scorers.value).toHaveLength(1);
  });

  it('knows when nothing has been typed into the task, the time limit included', () => {
    const form = useTaskForm('core');
    expect(form.isEmpty.value).toBe(true);
    form.timeoutSec.value = 300;
    expect(form.isEmpty.value).toBe(false);
    form.timeoutSec.value = 180;
    form.name.value = 'Something';
    expect(form.isEmpty.value).toBe(false);
  });

  it('keeps tags that contain a comma while the tags are not edited', () => {
    const form = useTaskForm('core');
    form.load({ task: { name: 'x', tags: ['python, basics', 'io'] } });
    expect(form.toInput().task.tags).toEqual(['python, basics', 'io']);
    form.tags.value = 'a, b';
    expect(form.toInput().task.tags).toEqual(['a', 'b']);
  });
});

describe('checkTaskJson', () => {
  it('accepts a valid body', () => {
    expect(checkTaskJson(JSON.stringify(FULL))).toEqual({ ok: true, value: FULL });
  });

  it('reports syntax errors, non-objects and schema problems with their paths', () => {
    const syntax = checkTaskJson('{ "task": ');
    expect(syntax.ok || syntax.problems[0]).toMatch(/^Not valid JSON/);
    const list = checkTaskJson('[]');
    expect(list.ok || list.problems[0]).toMatch(/must be an object/);
    const bad = checkTaskJson(JSON.stringify({ suite: 'core', task: { ...FULL.task, prompt: '' } }));
    expect(bad.ok || bad.problems).toEqual([expect.stringMatching(/^task\.prompt: /)]);
  });
});

describe('commandsOf', () => {
  it('lists the commands of command scorers only', () => {
    expect(commandsOf(FULL.task.scorers)).toEqual(['test -f out.md']);
    expect(commandsOf(undefined)).toEqual([]);
  });
});
