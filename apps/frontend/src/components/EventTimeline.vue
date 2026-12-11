<script setup lang="ts">
import { Flag, MessageSquare, Radio, Terminal, Wrench, CircleHelp } from '@lucide/vue';
import { computed, ref } from 'vue';
import type { StoredEvent } from '@/api/types';
import { duration, tokens } from '@/lib/format';

/**
 * Every Hermes event of a trial, in order. Tool calls are shown together with their results,
 * so the reader can follow what the agent did and what came back. Consecutive stderr lines are
 * one collapsed block, so diagnostics do not bury the agent's events.
 */
const props = defineProps<{ events: StoredEvent[] }>();

interface Row {
  key: number;
  kind: 'system' | 'text' | 'tool' | 'result' | 'stderr' | 'unknown';
  offsetMs: number;
  event: StoredEvent;
  result?: StoredEvent;
  /** For a stderr block: its consecutive stderr lines. */
  lines?: StoredEvent[];
}

const showStderr = ref(true);
const stderrLines = computed(() => props.events.filter((e) => e.type === 'stderr' && !e.payload.dropped).length);
const stderrDropped = computed(() =>
  props.events.reduce((n, e) => n + (e.type === 'stderr' ? Number(e.payload.dropped ?? 0) : 0), 0),
);

const rows = computed<Row[]>(() => {
  const start = props.events[0] ? new Date(props.events[0].at).getTime() : 0;
  const results = new Map(
    props.events.filter((e) => e.type === 'tool_result').map((e) => [String(e.payload.tool_call_id), e]),
  );
  const out: Row[] = [];
  for (const e of props.events) {
    if (e.type === 'tool_result') continue;
    const last = out.at(-1);
    if (e.type === 'stderr') {
      if (!showStderr.value) continue;
      if (last?.kind === 'stderr') {
        last.lines!.push(e);
        continue;
      }
    }
    out.push({
      key: e.seq,
      kind: e.type === 'tool_use' ? 'tool' : (e.type as Row['kind']),
      offsetMs: new Date(e.at).getTime() - start,
      event: e,
      result: e.type === 'tool_use' ? results.get(String(e.payload.tool_call_id)) : undefined,
      lines: e.type === 'stderr' ? [e] : undefined,
    });
  }
  return out;
});

const ICONS = { system: Radio, text: MessageSquare, tool: Wrench, result: Flag, stderr: Terminal, unknown: CircleHelp };
const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`;
const storedCount = (lines: StoredEvent[]) => lines.filter((l) => !l.payload.dropped).length;
const stderrText = (lines: StoredEvent[]) =>
  lines
    .filter((l) => !l.payload.dropped)
    .map((l) => l.payload.text)
    .join('\n');
const blockDropped = (lines: StoredEvent[]) => lines.find((l) => l.payload.dropped)?.payload.text as string | undefined;
const pretty = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
const resultTokens = (p: Record<string, unknown>) => p.tokens as { input: number; output: number; cache_read?: number };
</script>

<template>
  <label v-if="stderrLines || stderrDropped" class="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
    <input v-model="showStderr" type="checkbox" />
    Show stderr ({{ lines(stderrLines) }}{{ stderrDropped ? `, ${stderrDropped} more not stored` : '' }})
  </label>
  <ol class="space-y-3" aria-label="Event timeline">
    <li v-if="events.length === 0" class="text-sm text-muted-foreground">No events yet.</li>
    <li v-for="row in rows" :key="row.key" class="flex gap-3">
      <div class="flex w-16 shrink-0 flex-col items-end pt-0.5 text-xs text-muted-foreground tabular-nums">
        +{{ duration(row.offsetMs) }}
      </div>
      <component :is="ICONS[row.kind]" class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div class="min-w-0 flex-1 text-sm">
        <template v-if="row.kind === 'system'">
          <span class="text-muted-foreground">Session started · model {{ row.event.payload.model ?? '—' }}</span>
        </template>

        <template v-else-if="row.kind === 'text'">
          <p class="whitespace-pre-wrap">{{ row.event.payload.text }}</p>
        </template>

        <template v-else-if="row.kind === 'tool'">
          <p class="font-medium">
            Tool call: <code class="rounded bg-muted px-1">{{ row.event.payload.name }}</code>
          </p>
          <details class="mt-1">
            <summary class="cursor-pointer text-xs text-muted-foreground">Input</summary>
            <pre class="mt-1 max-h-64 overflow-auto rounded bg-muted p-2 text-xs">{{
              pretty(row.event.payload.input)
            }}</pre>
          </details>
          <details v-if="row.result" class="mt-1">
            <summary class="cursor-pointer text-xs text-muted-foreground">Result</summary>
            <pre class="mt-1 max-h-64 overflow-auto rounded bg-muted p-2 text-xs">{{
              pretty(row.result.payload.output)
            }}</pre>
          </details>
          <p v-else class="mt-1 text-xs text-muted-foreground">No result recorded.</p>
        </template>

        <template v-else-if="row.kind === 'result'">
          <p class="font-medium">
            Finished · exit code {{ row.event.payload.exit_code }} ·
            {{ duration(row.event.payload.duration_ms as number) }}
          </p>
          <p class="text-xs text-muted-foreground">
            {{ tokens(resultTokens(row.event.payload).input) }} input tokens ({{
              tokens(resultTokens(row.event.payload).cache_read ?? 0)
            }}
            from cache) · {{ tokens(resultTokens(row.event.payload).output) }} output tokens
          </p>
          <p v-if="row.event.payload.error" class="mt-1 text-xs" style="color: var(--status-critical)">
            {{ row.event.payload.error }}
          </p>
        </template>

        <template v-else-if="row.kind === 'stderr'">
          <!-- The "not stored" marker comes when the process ends, so it can be a block on its own. -->
          <details v-if="storedCount(row.lines!)" class="text-xs">
            <summary class="cursor-pointer text-muted-foreground">
              stderr · {{ lines(storedCount(row.lines!)) }}
            </summary>
            <pre class="mt-1 max-h-64 overflow-auto rounded bg-muted p-2 whitespace-pre-wrap">{{
              stderrText(row.lines!)
            }}</pre>
          </details>
          <p v-if="blockDropped(row.lines!)" class="mt-1 text-xs text-muted-foreground">
            {{ blockDropped(row.lines!) }}
          </p>
        </template>

        <template v-else>
          <p class="text-xs text-muted-foreground">Unrecognised output line</p>
          <pre class="mt-1 max-h-40 overflow-auto rounded bg-muted p-2 text-xs">{{ row.event.payload.raw }}</pre>
        </template>
      </div>
    </li>
  </ol>
</template>
