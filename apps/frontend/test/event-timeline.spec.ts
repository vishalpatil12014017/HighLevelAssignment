import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { StoredEvent } from '../src/api/types';
import EventTimeline from '../src/components/EventTimeline.vue';

let seq = 0;
const ev = (type: StoredEvent['type'], payload: Record<string, unknown>): StoredEvent => ({
  id: seq,
  seq: seq++,
  type,
  payload,
  at: new Date(1_700_000_000_000 + seq * 10).toISOString(),
});
const err = (text: string, dropped?: number) => ev('stderr', dropped ? { text, dropped } : { text });

const events = (): StoredEvent[] => {
  seq = 0;
  return [
    ev('system', { model: 'm' }),
    err('warn: one'),
    err('warn: two'),
    ev('text', { text: 'hello' }),
    err('warn: three'),
    ev('unknown', { raw: 'not json' }),
    err('… 7 more stderr line(s) not stored (limit: 200 lines or 32 KiB per trial)', 7),
  ];
};

describe('EventTimeline stderr', () => {
  it('shows consecutive stderr lines as one collapsed block, between the agent events', () => {
    const wrapper = mount(EventTimeline, { props: { events: events() } });
    const blocks = wrapper.findAll('details');
    expect(blocks.map((b) => b.find('summary').text())).toEqual(['stderr · 2 lines', 'stderr · 1 line']);
    expect(blocks[0]!.find('pre').text()).toBe('warn: one\nwarn: two');
    expect(wrapper.findAll('li')).toHaveLength(6); // system, stderr ×2, text, stderr, unknown, marker
  });

  it('says how many lines were not stored, without an empty block for the marker', () => {
    const wrapper = mount(EventTimeline, { props: { events: events() } });
    expect(wrapper.find('label').text()).toBe('Show stderr (3 lines, 7 more not stored)');
    expect(wrapper.findAll('li').at(-1)!.text()).toContain('7 more stderr line(s) not stored');
    expect(wrapper.findAll('li').at(-1)!.find('details').exists()).toBe(false);
  });

  it('keeps the fallback for unrecognised lines', () => {
    const wrapper = mount(EventTimeline, { props: { events: events() } });
    expect(wrapper.text()).toContain('Unrecognised output line');
    expect(wrapper.text()).toContain('not json');
  });

  it('hides every stderr row when the toggle is off', async () => {
    const wrapper = mount(EventTimeline, { props: { events: events() } });
    await wrapper.find('input[type="checkbox"]').setValue(false);
    expect(wrapper.findAll('details')).toHaveLength(0);
    expect(wrapper.text()).not.toContain('not stored (limit');
    expect(wrapper.findAll('li')).toHaveLength(3);
  });

  it('shows no toggle when the trial wrote no stderr', () => {
    const wrapper = mount(EventTimeline, { props: { events: events().filter((e) => e.type !== 'stderr') } });
    expect(wrapper.find('label').exists()).toBe(false);
  });

  it('does not say "No events yet" when the only events are hidden stderr lines', async () => {
    const wrapper = mount(EventTimeline, { props: { events: events().filter((e) => e.type === 'stderr') } });
    await wrapper.find('input[type="checkbox"]').setValue(false);
    expect(wrapper.text()).not.toContain('No events yet');
  });
});
