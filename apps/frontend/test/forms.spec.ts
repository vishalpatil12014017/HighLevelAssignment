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

function stubApi(): void {
  posted.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        posted.push({ url, body });
        return Response.json(
          { id: 'new-id', slug: 'created-slug', suite: 'my-suite', task: 'x', ...body },
          { status: 201 },
        );
      }
      return url in GET ? Response.json(GET[url]) : Response.json({ message: 'not found' }, { status: 404 });
    }),
  );
}

async function render(page: Component, query: Record<string, string> = {}): Promise<VueWrapper> {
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
    await wrapper.find('#system-prompt').setValue('  Use the house style.\n');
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
          settings: { reasoning: 'low', systemPrompt: 'Use the house style.' },
        },
      },
    ]);
  });

  it('leaves out a system prompt that is only whitespace, and counts characters', async () => {
    const wrapper = await render(NewConfigPage);
    await wrapper.find('#name').setValue('Plain');
    await wrapper.find('#agent-provider').setValue('openrouter');
    await flushPromises();
    await wrapper.find('#agent-model').setValue('openai/gpt-5');
    await wrapper.find('#system-prompt').setValue(' \n\t ');
    expect(wrapper.find('[data-testid="system-prompt-count"]').text()).toBe('4 / 20,000');
    await submit(wrapper);

    expect(posted).toHaveLength(1);
    expect(posted[0]!.body).not.toHaveProperty('settings.systemPrompt');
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
