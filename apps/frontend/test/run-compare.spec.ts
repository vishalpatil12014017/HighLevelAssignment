import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import type { RunSummary } from '../src/api/types';
import RunComparisonCard from '../src/components/RunComparisonCard.vue';
import { baselineChoices, defaultBaselineId } from '../src/lib/run-compare';

const runSummary = (id: string, status: string): RunSummary =>
  ({ id, status, createdAt: '2026-12-01T10:00:00Z', startedAt: null, finishedAt: null }) as RunSummary;

// Newest first, as the API returns them.
const RUNS = [
  runSummary('r5', 'running'),
  runSummary('r4', 'completed'),
  runSummary('r3', 'failed'),
  runSummary('r2', 'completed'),
  runSummary('r1', 'completed'),
];

describe('baseline helpers', () => {
  it('defaults to the newest completed run older than this one', () => {
    expect(defaultBaselineId(RUNS, 'r5')).toBe('r4');
    expect(defaultBaselineId(RUNS, 'r4')).toBe('r2'); // skips the failed r3
    expect(defaultBaselineId(RUNS, 'r1')).toBeUndefined(); // the oldest run
    expect(defaultBaselineId(RUNS, 'unknown')).toBeUndefined();
  });

  it('offers every other completed run', () => {
    expect(baselineChoices(RUNS, 'r4').map((r) => r.id)).toEqual(['r2', 'r1']);
  });
});

const COMPARISON = {
  candidateRunId: 'r4',
  baselineRunId: 'r2',
  verdict: 'regressed',
  minDrop: 0,
  partial: false,
  configs: [
    {
      configSlug: 'haiku',
      name: 'Haiku 5.5',
      baselineLabel: 'A',
      candidateLabel: 'A',
      comparison: {
        pairedTasks: 10,
        passRateDiff: -0.5,
        passRateDiffCi: { low: -0.8, high: -0.2 },
        pValue: 0.002,
        scoreDiff: -0.5,
        scoreDiffCi: null,
        tasksBetter: 0,
        tasksWorse: 5,
        tasksTied: 5,
        minimumDetectableDiff: 0.3,
        notes: [],
      },
      pValueAdjusted: 0.002,
      verdict: 'regressed',
      changedFields: ['model'],
    },
  ],
  unmatched: { tasks: { baseline: [], candidate: [] }, configs: { baseline: [], candidate: [] } },
  changedTasks: [],
  context: {},
  notes: ['Hermes version differs: a → b.'],
  method: {},
};

let requested: string[] = [];

async function renderCard(
  runStatus = 'completed',
  query: Record<string, string> = {},
): Promise<{ wrapper: VueWrapper; router: Router }> {
  requested = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      requested.push(url);
      return url.includes('/compare/r1')
        ? Response.json({ message: 'Run r1 is failed' }, { status: 409 })
        : Response.json(COMPARISON);
    }),
  );
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/runs/:id', name: 'run', component: { render: () => null } }],
  });
  await router.push({ path: '/runs/r4', query });
  await router.isReady();
  const wrapper = mount(RunComparisonCard, {
    props: { runId: 'r4', runStatus, runs: RUNS },
    global: { plugins: [router, [VueQueryPlugin, { queryClient: new QueryClient() }]] },
  });
  await flushPromises();
  return { wrapper, router };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('RunComparisonCard', () => {
  it('compares with the previous completed run by default and shows the verdict per config', async () => {
    const { wrapper } = await renderCard();
    expect(requested).toEqual(['/api/runs/r4/compare/r2']);
    const text = wrapper.text();
    expect(text).toContain('Regressed');
    expect(text).toContain('Haiku 5.5');
    expect(text).toContain('−50 pp');
    expect(text).toContain('changed: model');
    expect(text).toContain('Hermes version differs');
  });

  it('uses ?baseline= and asks for a partial comparison when this run did not complete', async () => {
    await renderCard('cancelled', { baseline: 'r2' });
    expect(requested).toEqual(['/api/runs/r4/compare/r2?allowPartial=true']);
  });

  it('switches baseline from the select, and shows why a comparison was refused', async () => {
    const { wrapper, router } = await renderCard();
    await wrapper.find('select').setValue('r1');
    await flushPromises();
    expect(router.currentRoute.value.query.baseline).toBe('r1');
    expect(requested.at(-1)).toBe('/api/runs/r4/compare/r1');
    expect(wrapper.text()).toContain('Run r1 is failed');
  });

  it('shows a ?baseline= run that is not among the completed runs in the select', async () => {
    const { wrapper } = await renderCard('completed', { baseline: 'r3' });
    expect(requested).toEqual(['/api/runs/r4/compare/r3']);
    const select = wrapper.find('select').element as HTMLSelectElement;
    expect(select.value).toBe('r3');
    expect(select.selectedOptions[0]!.textContent).toBe('Run r3');
  });

  it('shows the per-config notes', async () => {
    COMPARISON.configs[0]!.comparison.notes = [
      'With 10 tasks, differences smaller than about 30 percentage points are unlikely to be detected.',
    ] as never;
    const { wrapper } = await renderCard();
    expect(wrapper.text()).toContain('differences smaller than about 30 percentage points');
    COMPARISON.configs[0]!.comparison.notes = [];
  });

  it('shows nothing when there is no other completed run', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: { render: () => null } }],
    });
    await router.push('/');
    const wrapper = mount(RunComparisonCard, {
      props: { runId: 'r1', runStatus: 'completed', runs: [runSummary('r1', 'completed')] },
      global: { plugins: [router, [VueQueryPlugin, { queryClient: new QueryClient() }]] },
    });
    await flushPromises();
    expect(wrapper.text()).toBe('');
    expect(fetch).not.toHaveBeenCalled();
  });
});
