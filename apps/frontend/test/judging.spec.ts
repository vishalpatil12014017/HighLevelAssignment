import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import JudgeBadges from '../src/components/JudgeBadges.vue';
import { judgedBy } from '../src/lib/judging';

describe('judged-by labels', () => {
  it('lists the distinct required scorer types, in order', () => {
    expect(
      judgedBy([
        { type: 'file', required: true },
        { type: 'tool_call', required: false },
        { type: 'regex' },
        { type: 'file' },
      ]),
    ).toEqual(['file', 'regex']);
  });

  it('shows readable labels, with the LLM judge marked out', () => {
    const wrapper = mount(JudgeBadges, { props: { types: ['regex', 'llm_judge', 'command'] } });
    expect(wrapper.findAll('[data-slot="badge"]').map((b) => b.text())).toEqual(['regex', 'LLM judge', 'tests']);
    expect(wrapper.findAll('[data-slot="badge"]')[1]!.attributes('title')).toContain('judge model');
  });
});
