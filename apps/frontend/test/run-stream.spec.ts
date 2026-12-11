import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { defineComponent, h } from 'vue';
import { useRunStream } from '../src/composables/useRunStream';

class FakeEventSource {
  static last: FakeEventSource;
  onopen?: () => void;
  onerror?: () => void;
  onmessage?: (m: MessageEvent<string>) => void;
  closed = false;
  constructor(readonly url: string) {
    FakeEventSource.last = this;
  }
  send(data: object) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
  close() {
    this.closed = true;
  }
}

describe('useRunStream', () => {
  let client: QueryClient;
  let invalidate: MockInstance<QueryClient['invalidateQueries']>;
  const trialRefreshes = () =>
    invalidate.mock.calls.filter(
      ([filters]) => (filters as { queryKey?: unknown[] } | undefined)?.queryKey?.[0] === 'trial',
    ).length;

  const start = () =>
    mount(
      defineComponent({
        setup() {
          useRunStream('run-1');
          return () => h('div');
        },
      }),
      { global: { plugins: [[VueQueryPlugin, { queryClient: client }]] } },
    );

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    client = new QueryClient();
    invalidate = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reloads a trial at most once per 500 ms while its lines stream in', () => {
    start();
    for (let seq = 0; seq < 50; seq++) FakeEventSource.last.send({ type: 'event', trialId: 't1', seq });
    expect(trialRefreshes()).toBe(0);
    vi.advanceTimersByTime(500);
    expect(trialRefreshes()).toBe(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['trial', 't1'] });
  });

  it('reloads at once when a trial changes status, without a second reload from the batch', () => {
    start();
    FakeEventSource.last.send({ type: 'event', trialId: 't1', seq: 0 });
    FakeEventSource.last.send({ type: 'trial', trialId: 't1', status: 'passed' });
    expect(trialRefreshes()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(trialRefreshes()).toBe(1);
  });

  it('closes the stream and drops pending reloads on unmount', () => {
    const wrapper = start();
    FakeEventSource.last.send({ type: 'event', trialId: 't1', seq: 0 });
    wrapper.unmount();
    vi.advanceTimersByTime(1000);
    expect(FakeEventSource.last.closed).toBe(true);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
