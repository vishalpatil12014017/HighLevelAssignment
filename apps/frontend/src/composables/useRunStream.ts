import { useQueryClient } from '@tanstack/vue-query';
import { ref, toValue, watchEffect, type MaybeRefOrGetter } from 'vue';
import { keys } from '@/api/queries';

const FINISHED = new Set(['completed', 'failed', 'cancelled', 'not_found']);
/** Run-level refetches are batched; a busy run sends many events per second. */
const RUN_REFRESH_MS = 750;
/** A trial's timeline refetch is batched too: a noisy trial can store a stderr line every few milliseconds. */
const TRIAL_REFRESH_MS = 500;

interface StreamMessage {
  type: 'run' | 'trial' | 'event' | 'ping';
  status?: string;
  trialId?: string;
}

/**
 * Subscribes to the run's server-sent events and refetches the affected queries.
 * The stream only says *what changed*; the data still comes from the REST endpoints.
 */
export function useRunStream(runId: MaybeRefOrGetter<string | undefined>, enabled: MaybeRefOrGetter<boolean> = true) {
  const client = useQueryClient();
  const live = ref(false);

  watchEffect((onCleanup) => {
    const id = toValue(runId);
    if (!id || !toValue(enabled)) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    const trialTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const refreshTrial = (trialId: string, now: boolean): void => {
      const pending = trialTimers.get(trialId);
      if (now) {
        if (pending) clearTimeout(pending);
        trialTimers.delete(trialId);
        void client.invalidateQueries({ queryKey: keys.trial(trialId) });
        return;
      }
      if (pending) return;
      trialTimers.set(
        trialId,
        setTimeout(() => {
          trialTimers.delete(trialId);
          void client.invalidateQueries({ queryKey: keys.trial(trialId) });
        }, TRIAL_REFRESH_MS),
      );
    };
    const refreshRun = (): void => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void client.invalidateQueries({ queryKey: keys.run(id) });
        void client.invalidateQueries({ queryKey: keys.report(id) });
      }, RUN_REFRESH_MS);
    };

    const source = new EventSource(`/api/runs/${id}/stream`);
    source.onopen = () => (live.value = true);
    source.onerror = () => (live.value = false); // the browser reconnects by itself
    source.onmessage = (message: MessageEvent<string>) => {
      const event = JSON.parse(message.data) as StreamMessage;
      if (event.type === 'ping') return;
      // A new line waits for the batch; a status change (trial started or finished) shows at once.
      if (event.trialId) refreshTrial(event.trialId, event.type !== 'event');
      refreshRun();
      if (event.type === 'run' && event.status && FINISHED.has(event.status)) {
        source.close(); // otherwise the browser would reconnect to a finished stream
        live.value = false;
        void client.invalidateQueries({ queryKey: ['experiment'] });
        void client.invalidateQueries({ queryKey: keys.experiments });
      }
    };

    onCleanup(() => {
      source.close();
      if (timer) clearTimeout(timer);
      for (const t of trialTimers.values()) clearTimeout(t);
      live.value = false;
    });
  });

  return { live };
}
