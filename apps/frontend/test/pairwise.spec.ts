import type { Comparison } from '@evals/shared';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import PairwiseTable from '../src/components/PairwiseTable.vue';

const comparison = (baseline: string, candidate: string, over: Partial<Comparison> = {}): Comparison => ({
  baseline,
  candidate,
  pairedTasks: 6,
  passRateDiff: 1,
  passRateDiffCi: { low: 1, high: 1 },
  pValue: 2 / 64,
  pValueAdjusted: 6 / 64,
  scoreDiff: 1,
  scoreDiffCi: { low: 1, high: 1 },
  tasksBetter: 6,
  tasksWorse: 0,
  tasksTied: 0,
  verdict: 'no_significant_difference',
  minimumDetectableDiff: null,
  notes: [],
  ...over,
});

describe('PairwiseTable', () => {
  it('lists every pair with its p-value alone and after the correction', () => {
    const wrapper = mount(PairwiseTable, {
      props: {
        comparisons: [
          comparison('A', 'B'),
          comparison('A', 'C', { passRateDiff: 0, pValue: 1, pValueAdjusted: 1, tasksBetter: 0, tasksTied: 6 }),
          comparison('B', 'C', {
            passRateDiff: -1,
            passRateDiffCi: { low: -1, high: -1 },
            tasksBetter: 0,
            tasksWorse: 6,
          }),
        ],
        tested: 3,
        index: new Map([
          ['A', 0],
          ['B', 1],
          ['C', 2],
        ]),
      },
    });
    expect(wrapper.findAll('tbody tr')).toHaveLength(3);
    expect(wrapper.find('thead').text()).toContain('Holm-adjusted p (over 3)');
    expect(wrapper.find('caption').text()).toContain('first configuration of the pair minus the second');
    const cb = wrapper.find('[data-testid="pair-C-B"]').text();
    expect(cb).toContain('−100 pp');
    expect(cb).toContain('p = 0.031'); // alone
    expect(cb).toContain('p = 0.094'); // corrected
    expect(cb).toContain('0 / 6 / 0');
    expect(cb).toContain('No significant difference');
  });

  it('shows dashes for a pair that was not tested, as the report sends it (1 paired task, p = 1)', () => {
    const wrapper = mount(PairwiseTable, {
      props: {
        comparisons: [
          comparison('A', 'B', {
            pairedTasks: 1,
            pValue: 1,
            pValueAdjusted: null,
            passRateDiffCi: { low: 1, high: 1 },
            verdict: 'insufficient_data',
          }),
        ],
        tested: 0,
        index: new Map(),
      },
    });
    const cells = wrapper.findAll('[data-testid="pair-B-A"] td').map((td) => td.text());
    expect(cells.slice(2, 5)).toEqual(['—', '—', '—']); // CI, p alone, p corrected
    expect(cells[6]).toContain('Not enough data');
  });
});
