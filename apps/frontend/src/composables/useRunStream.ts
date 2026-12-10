import { useQueryClient } from '@tanstack/vue-query';
import { ref, toValue, watchEffect, type MaybeRefOrGetter } from 'vue';
import { keys } from '@/api/queries';

const FINISHED = new Set(['completed', 'failed', 'cancelled', 'budget_exceeded', 'not_found']);
/** Run-level refetches are batched; a busy run sends many events per second. */
const RUN_REFRESH_MS = 750;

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
      if (event.trialId) void client.invalidateQueries({ queryKey: keys.trial(event.trialId) });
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
      live.value = false;
    });
  });

  return { live };
}
