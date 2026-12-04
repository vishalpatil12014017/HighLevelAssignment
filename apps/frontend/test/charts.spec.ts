import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import CiScale from '../src/components/charts/CiScale.vue';
import PassRateBars from '../src/components/charts/PassRateBars.vue';

describe('CiScale', () => {
  it('describes the difference and interval for screen readers', () => {
    const wrapper = mount(CiScale, { props: { diff: 0.25, low: 0.1, high: 0.4, label: 'B − A' } });
    expect(wrapper.find('svg').attributes('aria-label')).toBe(
      'B − A: +25 pp, 95% confidence interval +10 pp to +40 pp',
    );
  });

  it('places the estimate right of zero for a positive difference', () => {
    const wrapper = mount(CiScale, { props: { diff: 0.5, low: 0.2, high: 0.8, label: 'B − A' } });
    const cx = Number(wrapper.find('[data-testid="estimate"]').attributes('cx'));
    expect(cx).toBeGreaterThan(240); // the zero line is at the middle of the 480-wide scale
  });

  it('says so when there is no data', () => {
    const wrapper = mount(CiScale, { props: { diff: null, low: null, high: null, label: 'B − A' } });
    expect(wrapper.text()).toContain('Not enough data');
    expect(wrapper.find('[data-testid="estimate"]').exists()).toBe(false);
  });
});

describe('PassRateBars', () => {
  it('labels every bar with its value', () => {
    const wrapper = mount(PassRateBars, {
      props: {
        items: [
          { label: 'A', name: 'Haiku 5.5', passRate: 0.5, ci: { low: 0.3, high: 0.7 } },
          { label: 'B', name: 'Sonnet 5.5', passRate: 0.75, ci: { low: 0.55, high: 0.88 } },
        ],
      },
    });
    expect(wrapper.text()).toContain('50%');
    expect(wrapper.text()).toContain('75%');
    expect(wrapper.find('svg').attributes('aria-label')).toContain(
      'B Sonnet 5.5: pass rate 75%, 95% interval 55% to 88%',
    );
  });
});
