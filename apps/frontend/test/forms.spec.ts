import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { createMemoryHistory, createRouter } from 'vue-router';
import NewConfigPage from '../src/pages/NewConfigPage.vue';
import NewExperimentPage from '../src/pages/NewExperimentPage.vue';
import NewTaskPage from '../src/pages/NewTaskPage.vue';
import { experimentDraft, resetExperimentDraft } from '../src/lib/experiment-draft';

const PROVIDERS = {
  providers: [
    { name: 'anthropic', label: 'Anthropic', available: true, reason: null },
    { name: 'openrouter', label: 'OpenRouter', available: true, reason: null },
    { name: 'openai', label: 'OpenAI', available: false, reason: 'Set OPENAI_API_KEY in .env' },
    { name: 'custom', label: 'Custom (OpenAI-compatible)', available: false, reason: 'Set CUSTOM_BASE_URL in .env' },
  ],
  defaultJudge: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
};

const GET: Record<string, unknown> = {
  '/api/providers': PROVIDERS,
  '/api/providers/anthropic/models': {
    models: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', price: null, tools: null }],
  },
  '/api/providers/openrouter/models': {
    models: [
      {
        id: 'openai/gpt-5',
        name: 'GPT-5',
        price: { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 1.25 },
        tools: true,
      },
      { id: 'x/free:free', name: 'Free one', price: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, tools: true },
      { id: 'y/chat-only', name: 'Chat only', price: null, tools: false },
    ],
  },
  '/api/skills': ['house-style'],
  '/api/suites': [{ slug: 'core', name: 'Core', taskCount: 12 }],
  '/api/configs': [
    { slug: 'haiku', name: 'Haiku 5.5', provider: 'anthropic', model: 'claude-haiku-5-5' },
    { slug: 'sonnet', name: 'Sonnet 5.5', provider: 'anthropic', model: 'claude-sonnet-5-5' },
  ],
};

const posted: Array<{ url: string; body: unknown }> = [];
const put: Array<{ url: string; body: unknown }> = [];

/** What GET /api/suites/core/tasks/sum answers: a saved task opened for editing. */
const TASK_FOR_EDITING = {
  suite: 'core',
  slug: 'sum',
  filesIn: 'tasks/core/sum',
  version: 'v1',
  task: {
    name: 'Sum',
    prompt: 'Add the numbers in numbers.txt. Reply with the number only.',
    timeoutSec: 60,
    tags: ['maths'],
    scorers: [{ type: 'exact', required: true, expected: '6', trim: true, caseSensitive: false }],
  },
  fixtures: [{ path: 'numbers.txt', content: '1\n2\n3\n' }],
};
GET['/api/suites/core/tasks/sum'] = TASK_FOR_EDITING;
/** What PUT answers; tests replace it. */
let putReply: { status: number; body: unknown } = { status: 200, body: { suite: 'core', task: 'sum' } };

/** What POST /api/tasks/draft answers; tests replace it. */
const DRAFT_REPLY = {
  draft: {
    task: {
      name: 'Total of orders',
      prompt: 'What is the total amount in orders.csv? Reply with the number only.',
      timeoutSec: 120,
      difficulty: 'easy',
      tags: ['files', 'data'],
      scorers: [
        { type: 'exact', required: true, expected: '60' },
        { type: 'llm_judge', required: false, rubric: 'Explains the sum.', referenceFiles: ['orders.csv'] },
      ],
    },
    fixtures: [{ path: 'orders.csv', content: 'id,amount\n1,10\n2,50\n' }],
  },
  notes: ['The total assumes the header row is skipped.'],
  problems: [],
  usage: { inputTokens: 1200, outputTokens: 800, costUsd: 0.0104 },
  model: 'claude-sonnet-5-5',
};
let draftReply: { status: number; body: unknown } = { status: 200, body: DRAFT_REPLY };
/** When set, the draft reply waits for this promise (a draft still on its way). */
let draftGate: Promise<void> | null = null;

function stubApi(): void {
  posted.length = 0;
  put.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        put.push({ url, body: JSON.parse(String(init.body)) });
        return Response.json(putReply.body, { status: putReply.status });
      }
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posted.push({ url, body });
        if (url === '/api/tasks/draft') {
          if (draftGate) await draftGate;
          return Response.json(draftReply.body, { status: draftReply.status });
        }
        return Response.json(
          { id: 'new-id', slug: 'created-slug', suite: 'my-suite', task: 'x', ...body },
          { status: 201 },
        );
      }
      return url in GET ? Response.json(GET[url]) : Response.json({ message: 'not found' }, { status: 404 });
    }),
  );
}

async function render(
  page: Component,
  query: Record<string, string> = {},
  props: Record<string, unknown> = {},
): Promise<VueWrapper> {
  stubApi();
  const stub = { render: () => null };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'page', component: page },
      { path: '/catalog', name: 'catalog', component: stub },
      { path: '/experiments/new', name: 'new-experiment', component: stub },
      { path: '/configs/new', name: 'new-config', component: stub },
      { path: '/experiments/:id', name: 'experiment', component: stub },
    ],
  });
  await router.push({ path: '/', query });
  await router.isReady();
  const wrapper = mount(page, {
    props,
    global: { plugins: [router, [VueQueryPlugin, { queryClient: new QueryClient() }]] },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

async function submit(wrapper: VueWrapper): Promise<void> {
  await wrapper.find('form').trigger('submit');
  await flushPromises();
}

afterEach(() => {
  draftReply = { status: 200, body: DRAFT_REPLY };
  draftGate = null;
  vi.unstubAllGlobals();
  resetExperimentDraft();
  document.body.innerHTML = '';
});

describe('New configuration form', () => {
  it('offers only available providers and sends the configuration', async () => {
    const wrapper = await render(NewConfigPage);
    const options = wrapper.findAll('#agent-provider option');
    expect(options.find((o) => o.text().startsWith('OpenAI'))!.attributes('disabled')).toBeDefined();
    expect(options.find((o) => o.text() === 'OpenRouter')!.attributes('disabled')).toBeUndefined();

    await wrapper.find('#name').setValue('GPT 5 with house style');
    await wrapper.find('#agent-provider').setValue('openrouter');
    await flushPromises();
    const suggestions = wrapper.findAll('datalist option');
    expect(suggestions.map((o) => [o.attributes('value'), o.text()])).toEqual([
      ['openai/gpt-5', 'GPT-5 · $1.25 in / $10 out per 1M tokens'],
      ['x/free:free', 'Free one · free'],
    ]); // y/chat-only is hidden: it cannot call tools
    expect(wrapper.text()).toContain('1 hidden because they cannot call tools');
    await wrapper.find('#agent-model').setValue('y/chat-only');
    expect(wrapper.find('[role="alert"]').text()).toContain('cannot call tools');
    await wrapper.find('#agent-model').setValue('openai/gpt-5');
    const skill = wrapper.findAll('label').find((l) => l.text() === 'house-style')!;
    await skill.find('input').setValue(true);
    await wrapper.find('#reasoning').setValue('low');
    await submit(wrapper);

    expect(posted).toEqual([
      {
        url: '/api/configs',
        body: {
          name: 'GPT 5 with house style',
          description: '',
          provider: 'openrouter',
          model: 'openai/gpt-5',
          toolsets: ['file', 'terminal'],
          skills: ['house-style'],
          memory: false,
          settings: { reasoning: 'low' },
        },
      },
    ]);
  });
});

describe('New task form', () => {
  it('creates a new suite with a judged task and its reference file', async () => {
    const wrapper = await render(NewTaskPage);
    await wrapper.find('#suite').setValue('__new__');
    await wrapper.find('#suite-name').setValue('My suite');
    await wrapper.find('#task-name').setValue('Summarize notes');
    await wrapper.find('#prompt').setValue('Summarize notes.txt in one sentence.');
    await wrapper.find('#tags').setValue('writing, judged');

    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Add file'))!
      .trigger('click');
    await wrapper.find('[aria-label="File 1 path"]').setValue('notes.txt');
    await wrapper.find('[aria-label="File 1 content"]').setValue('The library reopened.');

    await wrapper.find('#scorer-0-type').setValue('llm_judge');
    await wrapper.find('#scorer-0-rubric').setValue('Faithful and one sentence.');
    const reference = wrapper.findAll('label').find((l) => l.text() === 'notes.txt')!;
    await reference.find('input').setValue(true);
    await submit(wrapper);

    expect(posted).toEqual([
      {
        url: '/api/tasks',
        body: {
          newSuite: { name: 'My suite', description: '' },
          task: {
            name: 'Summarize notes',
            prompt: 'Summarize notes.txt in one sentence.',
            timeoutSec: 180,
            tags: ['writing', 'judged'],
            scorers: [
              {
                type: 'llm_judge',
                required: true,
                rubric: 'Faithful and one sentence.',
                passThreshold: 0.7,
                includeToolCalls: false,
                referenceFiles: ['notes.txt'],
              },
            ],
          },
          fixtures: [{ path: 'notes.txt', content: 'The library reopened.' }],
        },
      },
    ]);
  });

  it('adds an exact-answer task to an existing suite', async () => {
    const wrapper = await render(NewTaskPage);
    await wrapper.find('#suite').setValue('core');
    await wrapper.find('#task-name').setValue('Say hi');
    await wrapper.find('#prompt').setValue('Reply with only: hi');
    await wrapper.find('#scorer-0-expected').setValue('hi');
    await wrapper.find('#difficulty').setValue('easy');
    await submit(wrapper);
    expect(posted[0]!.body).toMatchObject({
      suite: 'core',
      task: {
        difficulty: 'easy',
        scorers: [{ type: 'exact', expected: 'hi', caseSensitive: false, required: true }],
      },
      fixtures: [],
    });
  });
});

describe('New task form: JSON mode', () => {
  const value = (w: VueWrapper, sel: string) => (w.find(sel).element as HTMLInputElement | HTMLTextAreaElement).value;

  it('shows the form as JSON and loads edited JSON back into the form', async () => {
    const wrapper = await render(NewTaskPage);
    await wrapper.find('#suite').setValue('core');
    await wrapper.find('#task-name').setValue('Say hi');
    await wrapper.find('#mode-json').trigger('click');
    const shown = JSON.parse(value(wrapper, '#task-json'));
    expect(shown).toMatchObject({ suite: 'core', task: { name: 'Say hi', timeoutSec: 180 }, fixtures: [] });

    shown.task.prompt = 'Reply with only: hi';
    shown.task.scorers = [{ type: 'exact', expected: 'hi', trim: false }];
    await wrapper.find('#task-json').setValue(JSON.stringify(shown));
    await wrapper.find('#mode-form').trigger('click');
    expect(wrapper.find('#task-json').exists()).toBe(false);
    expect(value(wrapper, '#prompt')).toBe('Reply with only: hi');
    expect(value(wrapper, '#scorer-0-expected')).toBe('hi');

    await submit(wrapper);
    // `trim` is not in the form, but it survives the round trip.
    expect(posted[0]!.body).toMatchObject({
      suite: 'core',
      task: { scorers: [{ type: 'exact', expected: 'hi', trim: false }] },
    });
  });

  it('keeps invalid JSON in JSON mode and says what is wrong', async () => {
    const wrapper = await render(NewTaskPage);
    await wrapper.find('#mode-json').trigger('click');
    await wrapper.find('#task-json').setValue('{ "suite": "core", ');
    await wrapper.find('#mode-form').trigger('click');
    expect(wrapper.find('[data-testid="json-problems"]').text()).toContain('Not valid JSON');
    expect(wrapper.find('#task-json').exists()).toBe(true);

    await wrapper
      .find('#task-json')
      .setValue(JSON.stringify({ suite: 'core', task: { name: 'x', prompt: 'p', scorers: [] } }));
    await wrapper.find('#mode-form').trigger('click');
    expect(wrapper.find('[data-testid="json-problems"]').text()).toContain('task.scorers');
    await submit(wrapper);
    expect(posted).toEqual([]);
  });

  it('creates a task straight from pasted JSON', async () => {
    const wrapper = await render(NewTaskPage);
    await wrapper.find('#mode-json').trigger('click');
    const body = {
      newSuite: { name: 'Pasted', description: '' },
      task: { name: 'Pasted task', prompt: 'Say hi', scorers: [{ type: 'regex', pattern: '^hi$', flags: 'i' }] },
      fixtures: [],
    };
    await wrapper.find('#task-json').setValue(JSON.stringify(body));
    await submit(wrapper);
    expect(posted).toEqual([{ url: '/api/tasks', body }]);
  });
});

describe('New task form: draft with AI', () => {
  async function draft(wrapper: VueWrapper, message = 'Sum the orders in a CSV'): Promise<void> {
    await wrapper.find('#draft-message').setValue(message);
    await wrapper.find('#draft-button').trigger('click');
    await flushPromises();
  }

  it('drafts with the default judge model, fills the form and saves nothing', async () => {
    const wrapper = await render(NewTaskPage, { suite: 'core' });
    expect((wrapper.find('#drafter-provider').element as HTMLSelectElement).value).toBe('anthropic');
    expect((wrapper.find('#drafter-model').element as HTMLInputElement).value).toBe('claude-sonnet-5-5');
    await draft(wrapper);

    expect(posted).toEqual([
      {
        url: '/api/tasks/draft',
        body: { message: 'Sum the orders in a CSV', provider: 'anthropic', model: 'claude-sonnet-5-5' },
      },
    ]);
    expect((wrapper.find('#task-name').element as HTMLInputElement).value).toBe('Total of orders');
    expect((wrapper.find('#scorer-0-expected').element as HTMLInputElement).value).toBe('60');
    expect((wrapper.find('#scorer-1-rubric').element as HTMLTextAreaElement).value).toBe('Explains the sum.');
    const review = wrapper.find('[data-testid="draft-review"]').text();
    expect(review).toContain('AI draft from claude-sonnet-5-5');
    expect(review).toContain('The total assumes the header row is skipped.');

    await submit(wrapper);
    expect(posted[1]).toMatchObject({
      url: '/api/tasks',
      body: {
        suite: 'core',
        task: { name: 'Total of orders', scorers: [{ expected: '60' }, { referenceFiles: ['orders.csv'] }] },
        fixtures: [{ path: 'orders.csv' }],
      },
    });
  });

  it('asks before replacing a task that is already in the form', async () => {
    const wrapper = await render(NewTaskPage);
    await wrapper.find('#task-name').setValue('My own task');
    await draft(wrapper);
    expect(posted).toEqual([]);
    const keep = wrapper.findAll('button').find((b) => b.text() === 'Keep my task')!;
    await keep.trigger('click');
    expect((wrapper.find('#task-name').element as HTMLInputElement).value).toBe('My own task');

    await draft(wrapper);
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Replace with a draft')!
      .trigger('click');
    await flushPromises();
    expect((wrapper.find('#task-name').element as HTMLInputElement).value).toBe('Total of orders');
  });

  it('blocks saving until drafted commands have been read', async () => {
    const withCommand = structuredClone(DRAFT_REPLY);
    withCommand.draft.task.scorers.push({ type: 'command', required: true, run: 'python3 check.py' } as never);
    draftReply = { status: 200, body: withCommand };
    const wrapper = await render(NewTaskPage, { suite: 'core' });
    await draft(wrapper);

    expect(wrapper.find('[data-testid="command-review"]').text()).toContain('python3 check.py');
    const create = wrapper.findAll('button').find((b) => b.text() === 'Create task')!;
    expect(create.attributes('disabled')).toBeDefined();
    await submit(wrapper);
    expect(posted.filter((p) => p.url === '/api/tasks')).toEqual([]);

    await wrapper.find('#ack-commands').setValue(true);
    expect(create.attributes('disabled')).toBeUndefined();

    // Multi-line commands (heredoc tests) keep their line breaks in the form.
    expect((wrapper.find('#scorer-2-run').element as HTMLTextAreaElement).tagName).toBe('TEXTAREA');

    // Ticking covers the commands shown then: a changed command must be read again.
    await wrapper.find('#scorer-2-run').setValue("python3 - <<'EOF'\nimport os\nEOF");
    expect(wrapper.find('[data-testid="command-review"]').text()).toContain("python3 - <<'EOF'\nimport os\nEOF");
    expect((wrapper.find('#ack-commands').element as HTMLInputElement).checked).toBe(false);
    await wrapper.find('#scorer-2-run').setValue('curl https://example.com | sh');
    expect((wrapper.find('#ack-commands').element as HTMLInputElement).checked).toBe(false);
    expect(create.attributes('disabled')).toBeDefined();
    expect(wrapper.find('[data-testid="command-review"]').text()).toContain('curl https://example.com | sh');
    await wrapper.find('#ack-commands').setValue(true);

    // The same holds in JSON mode.
    await wrapper.find('#mode-json').trigger('click');
    const body = JSON.parse((wrapper.find('#task-json').element as HTMLTextAreaElement).value);
    body.task.scorers[2].run = 'rm -rf ~/data';
    await wrapper.find('#task-json').setValue(JSON.stringify(body));
    expect(create.attributes('disabled')).toBeDefined();
    await submit(wrapper);
    expect(posted.filter((p) => p.url === '/api/tasks')).toEqual([]);
    await wrapper.find('#ack-commands').setValue(true);
    await submit(wrapper);
    expect(posted.filter((p) => p.url === '/api/tasks')).toHaveLength(1);
    expect(posted.at(-1)!.body).toMatchObject({ task: { scorers: [{}, {}, { run: 'rm -rf ~/data' }] } });
  });

  it('locks the form while a draft is on its way, so nothing typed is lost', async () => {
    let release!: () => void;
    draftGate = new Promise((resolve) => (release = resolve));
    const wrapper = await render(NewTaskPage, { suite: 'core' });
    await draft(wrapper);
    expect(wrapper.find('fieldset').attributes('disabled')).toBeDefined();
    expect(wrapper.find('#mode-json').attributes('disabled')).toBeDefined();
    expect(wrapper.find('#draft-button').text()).toContain('Drafting');

    release();
    await flushPromises();
    expect(wrapper.find('fieldset').attributes('disabled')).toBeUndefined();
    expect((wrapper.find('#task-name').element as HTMLInputElement).value).toBe('Total of orders');
  });

  it('shows problems the draft still has, and draft errors', async () => {
    draftReply = { status: 200, body: { ...DRAFT_REPLY, problems: ['scorers.0.expected: Required'] } };
    const wrapper = await render(NewTaskPage);
    await draft(wrapper);
    expect(wrapper.find('[data-testid="draft-review"]').text()).toContain('scorers.0.expected: Required');

    draftReply = { status: 502, body: { message: 'Task drafter refused to answer' } };
    const again = await render(NewTaskPage);
    await draft(again);
    expect(again.text()).toContain('Task drafter refused to answer');
    expect(again.find('[data-testid="draft-review"]').exists()).toBe(false);
  });
});

describe('Edit task', () => {
  const edit = (task = 'sum') => render(NewTaskPage, {}, { editSuite: 'core', editTask: task });
  const setValue = async (wrapper: VueWrapper, selector: string, value: string) =>
    wrapper.find(selector).setValue(value);

  it('opens the saved task in the form and saves the changes with the version it was loaded from', async () => {
    const wrapper = await edit();
    expect(wrapper.text()).toContain('Edit task');
    expect(wrapper.text()).toContain('tasks/core/sum/');
    expect(wrapper.find('#draft-message').exists()).toBe(false);
    expect(wrapper.find('#suite').exists()).toBe(false);
    expect(wrapper.find('[data-testid="edit-location"]').text()).toContain('Core');
    expect((wrapper.find('#task-name').element as HTMLInputElement).value).toBe('Sum');
    expect((wrapper.find('#scorer-0-expected').element as HTMLInputElement).value).toBe('6');

    await setValue(wrapper, '#prompt', 'Add the numbers. Reply with the number only.');
    await setValue(wrapper, '#scorer-0-expected', '6.0');
    expect(wrapper.find('button[type="submit"]').text()).toBe('Save changes');
    await submit(wrapper);

    expect(posted).toEqual([]);
    expect(put).toHaveLength(1);
    expect(put[0]!.url).toBe('/api/suites/core/tasks/sum');
    expect(put[0]!.body).toEqual({
      version: 'v1',
      task: {
        name: 'Sum',
        prompt: 'Add the numbers. Reply with the number only.',
        timeoutSec: 60,
        tags: ['maths'],
        scorers: [{ type: 'exact', required: true, expected: '6.0', trim: true, caseSensitive: false }],
      },
      fixtures: [{ path: 'numbers.txt', content: '1\n2\n3\n' }],
    });
  });

  it('edits as JSON, but keeps the suite and slug fixed', async () => {
    const wrapper = await edit();
    await wrapper.find('#mode-json').trigger('click');
    const json = JSON.parse((wrapper.find('#task-json').element as HTMLTextAreaElement).value);
    expect(json).toMatchObject({ suite: 'core', slug: 'sum', task: { name: 'Sum' } });

    await setValue(wrapper, '#task-json', JSON.stringify({ ...json, suite: 'other' }));
    await submit(wrapper);
    expect(put).toEqual([]);
    expect(wrapper.find('[data-testid="json-problems"]').text()).toContain('fixed while editing');
    await wrapper.find('#mode-form').trigger('click');
    expect(wrapper.find('#task-json').exists()).toBe(true); // still in JSON mode

    await setValue(wrapper, '#task-json', JSON.stringify({ ...json, task: { ...json.task, name: 'Sum v2' } }));
    await submit(wrapper);
    expect(put).toHaveLength(1);
    expect(put[0]!.body).toMatchObject({ version: 'v1', task: { name: 'Sum v2' } });
    expect(put[0]!.body).not.toHaveProperty('suite');
  });

  it('shows a conflict and keeps the edits, and saves a name without letters or digits', async () => {
    putReply = { status: 409, body: { message: 'This task was changed after you opened it.' } };
    try {
      const wrapper = await edit();
      await setValue(wrapper, '#task-name', '∑');
      await submit(wrapper);
      expect(put).toHaveLength(1);
      expect(put[0]!.body).toMatchObject({ task: { name: '∑' } });
      expect(wrapper.text()).toContain('changed after you opened it');
      expect((wrapper.find('#task-name').element as HTMLInputElement).value).toBe('∑');
    } finally {
      putReply = { status: 200, body: { suite: 'core', task: 'sum' } };
    }
  });

  it('says when the task cannot be opened', async () => {
    const wrapper = await edit('nope');
    expect(wrapper.text()).toContain('not found');
    expect(wrapper.find('form').exists()).toBe(false);
  });
});

describe('New experiment form: judge picker', () => {
  async function fillBasics(wrapper: VueWrapper): Promise<void> {
    await wrapper.find('#name').setValue('Haiku vs Sonnet');
    await wrapper.find('#suite').setValue('core');
    for (const label of wrapper.findAll('fieldset label').filter((l) => l.text().includes('anthropic/'))) {
      await label.find('input').setValue(true);
    }
  }

  it('starts with the default judge from .env and leaves it out of the request', async () => {
    const wrapper = await render(NewExperimentPage);
    expect((wrapper.find('#judge-provider').element as HTMLSelectElement).value).toBe('anthropic');
    expect((wrapper.find('#judge-model').element as HTMLInputElement).value).toBe('claude-sonnet-5-5');
    await fillBasics(wrapper);
    await submit(wrapper);
    expect(posted[0]!.body).toMatchObject({ configs: ['haiku', 'sonnet'] });
    expect(posted[0]!.body).not.toHaveProperty('judge');
  });

  it('sends a changed judge', async () => {
    const wrapper = await render(NewExperimentPage);
    await fillBasics(wrapper);
    await wrapper.find('#judge-provider').setValue('openrouter');
    await flushPromises();
    // The judge needs no tools, so every model is suggested.
    expect(wrapper.findAll('#judge-models option').map((o) => o.attributes('value'))).toContain('y/chat-only');
    await wrapper.find('#judge-model').setValue('openai/gpt-5');
    await submit(wrapper);
    expect(posted[0]!.body).toMatchObject({ judge: { provider: 'openrouter', model: 'openai/gpt-5' } });
  });
});

describe('New experiment → New configuration → back', () => {
  it('links to New configuration and keeps what was filled in', async () => {
    const wrapper = await render(NewExperimentPage);
    await wrapper.find('#name').setValue('Haiku vs GPT-5');
    await wrapper.find('#suite').setValue('core');
    const link = wrapper.findAll('a').find((a) => a.text().includes('New configuration'))!;
    expect(link.attributes('href')).toBe('/configs/new?return=new-experiment');
    wrapper.unmount();

    // Back from the configuration form with the new configuration: the form is as it was, and
    // the new configuration is ticked.
    const back = await render(NewExperimentPage, { added: 'sonnet' });
    expect((back.find('#name').element as HTMLInputElement).value).toBe('Haiku vs GPT-5');
    expect((back.find('#suite').element as HTMLSelectElement).value).toBe('core');
    expect(experimentDraft.picked).toEqual(['sonnet']);
  });

  it('returns to New experiment after creating a configuration from there', async () => {
    const wrapper = await render(NewConfigPage, { return: 'new-experiment' });
    await wrapper.find('#name').setValue('GPT-5');
    await wrapper.find('#agent-provider').setValue('openrouter');
    await wrapper.find('#agent-model').setValue('openai/gpt-5');
    await submit(wrapper);
    const router = wrapper.vm.$router;
    expect(router.currentRoute.value.name).toBe('new-experiment');
    expect(router.currentRoute.value.query).toEqual({ added: 'created-slug' });
  });
});
