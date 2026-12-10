import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter } from 'vue-router';
import ExperimentPage from '../src/pages/ExperimentPage.vue';
import { parseCapInput } from '../src/lib/form';

describe('parseCapInput', () => {
  it('reads an empty field as no cap', () => {
    expect(parseCapInput('')).toEqual({ ok: true });
    expect(parseCapInput('   ')).toEqual({ ok: true });
  });

  it('reads a positive amount, with or without a dollar sign', () => {
    expect(parseCapInput('0.25')).toEqual({ ok: true, maxCostUsd: 0.25 });
    expect(parseCapInput(' $5 ')).toEqual({ ok: true, maxCostUsd: 5 });
  });

  it('rejects zero, negatives and text', () => {
    for (const text of ['0', '-1', 'abc', '1e999', '5 dollars', '$', '0x10', '1e2', 'Infinity']) {
      expect(parseCapInput(text).ok).toBe(false);
    }
  });
});

const EXPERIMENT = {
  id: 'exp-1',
  slug: 'exp',
  name: 'Experiment',
  description: '',
  source: 'app',
  trialsPerTask: 1,
  profileScope: 'trial',
  judge: null,
  suite: { slug: 'core', name: 'Core' },
  configs: [{ id: 'c1', label: 'A', name: 'Haiku', provider: 'anthropic', model: 'claude-haiku-5-5' }],
  runs: [],
};

const posted: Array<{ url: string; body: unknown }> = [];

async function renderExperiment(): Promise<VueWrapper> {
  posted.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posted.push({ url, body: JSON.parse(String(init.body)) });
        return Response.json({ id: 'run-1', status: 'queued', trials: 1 }, { status: 202 });
      }
      if (url === '/api/experiments/exp-1') return Response.json(EXPERIMENT);
      if (url === '/api/suites/core') return Response.json({ slug: 'core', name: 'Core', tasks: [] });
      return Response.json({ message: 'not found' }, { status: 404 });
    }),
  );
  const stub = { render: () => null };
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'page', component: ExperimentPage, props: { id: 'exp-1' } },
      { path: '/runs/:id', name: 'run', component: stub },
    ],
  });
  await router.push('/');
  await router.isReady();
  const wrapper = mount(ExperimentPage, {
    props: { id: 'exp-1' },
    global: { plugins: [router, [VueQueryPlugin, { queryClient: new QueryClient() }]] },
    attachTo: document.body,
  });
  await flushPromises();
  return wrapper;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

describe('Starting a run', () => {
  it('sends no cap when the field is empty', async () => {
    const wrapper = await renderExperiment();
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(posted).toEqual([{ url: '/api/experiments/exp-1/runs', body: {} }]);
  });

  it('sends the cap typed in the field', async () => {
    const wrapper = await renderExperiment();
    await wrapper.find('#cap').setValue('0.5');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(posted).toEqual([{ url: '/api/experiments/exp-1/runs', body: { maxCostUsd: 0.5 } }]);
  });

  it('blocks an invalid cap and says why', async () => {
    const wrapper = await renderExperiment();
    await wrapper.find('#cap').setValue('0');
    expect(wrapper.find('button[type="submit"]').attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('Enter an amount in US dollars above 0');
    await wrapper.find('form').trigger('submit');
    await flushPromises();
    expect(posted).toEqual([]);
  });
});
