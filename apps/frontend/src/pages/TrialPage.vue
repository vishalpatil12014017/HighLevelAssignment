<script setup lang="ts">
import { ArrowLeft, CircleCheck, CircleMinus, CircleX } from '@lucide/vue';
import { computed } from 'vue';
import { useTrial } from '@/api/queries';
import EventTimeline from '@/components/EventTimeline.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRunStream } from '@/composables/useRunStream';
import { checkState, type CheckState } from '@/lib/checks';
import { duration, tokens, usd } from '@/lib/format';

const props = defineProps<{ id: string }>();
const trial = useTrial(() => props.id);
const t = computed(() => trial.data.value);
const running = computed(() => ['queued', 'running'].includes(t.value?.status ?? ''));
useRunStream(() => t.value?.runId, running);

const failedRequired = computed(() => (t.value?.scores ?? []).filter((s) => s.required && checkState(s) === 'failed'));
const CHECK_LOOK: Record<CheckState, { icon: typeof CircleCheck; color: string; label: string }> = {
  passed: { icon: CircleCheck, color: 'var(--status-good)', label: 'Passed' },
  failed: { icon: CircleX, color: 'var(--status-critical)', label: 'Failed' },
  not_run: { icon: CircleMinus, color: 'var(--muted-foreground)', label: 'Not run' },
};
const pretty = (value: unknown): string => JSON.stringify(value, null, 2);
</script>

<template>
  <Skeleton v-if="trial.isPending.value" class="h-64" />
  <ProblemsAlert v-else-if="trial.error.value" :error="trial.error.value" />
  <div v-else-if="t" class="space-y-6">
    <div>
      <RouterLink
        :to="{ name: 'run', params: { id: t.runId } }"
        class="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline"
      >
        <ArrowLeft class="size-4" /> Back to run
      </RouterLink>
      <h1 class="mt-1 flex flex-wrap items-center gap-3 text-2xl font-semibold">
        {{ t.task?.name ?? 'Trial' }} <StatusBadge :status="t.status" />
      </h1>
      <p class="text-sm text-muted-foreground">
        Config {{ t.config?.label }} · {{ t.config?.name }} ({{ t.config?.provider }}/{{ t.config?.model }}) ·
        repetition {{ t.repetition }}
      </p>
    </div>

    <!-- Why it passed or failed, in one sentence -->
    <Card>
      <CardHeader>
        <CardTitle
          >Why it
          {{
            t.status === 'passed' ? 'passed' : t.status === 'failed' ? 'failed' : `ended as “${t.status}”`
          }}</CardTitle
        >
        <CardDescription v-if="t.error">{{ t.error }}</CardDescription>
      </CardHeader>
      <CardContent class="space-y-2 text-sm">
        <p v-if="running" class="text-muted-foreground">Still running — this page updates live.</p>
        <p v-else-if="t.status === 'passed'">Every required check passed.</p>
        <ul v-else-if="failedRequired.length" class="space-y-1">
          <li v-for="s in failedRequired" :key="s.id">
            <strong>{{ s.name }}:</strong> {{ s.reason }}
          </li>
        </ul>
        <div class="flex flex-wrap gap-x-6 gap-y-1 pt-2 text-muted-foreground">
          <span>Score {{ t.score === null ? '—' : t.score.toFixed(2) }}</span>
          <span>Time {{ duration(t.durationMs) }}</span>
          <span
            >Tokens {{ tokens(t.inputTokens) }} in ({{ tokens(t.cacheReadTokens) }} cached) /
            {{ tokens(t.outputTokens) }} out</span
          >
          <span
            >Cost {{ usd(t.costUsd) }} agent + {{ usd(t.judgeCostUsd) }} judge{{
              t.scores.some((s) => checkState(s) === 'not_run') ? ' (judge not run)' : ''
            }}</span
          >
          <span v-if="t.exitCode !== null">Exit code {{ t.exitCode }}</span>
        </div>
      </CardContent>
    </Card>

    <Tabs default-value="checks">
      <TabsList>
        <TabsTrigger value="checks">Checks ({{ t.scores.length }})</TabsTrigger>
        <TabsTrigger value="timeline">Timeline ({{ t.events.length }})</TabsTrigger>
        <TabsTrigger value="answer">Final answer</TabsTrigger>
        <TabsTrigger value="task">Task</TabsTrigger>
      </TabsList>

      <TabsContent value="checks">
        <Card>
          <CardContent class="pt-6">
            <p v-if="t.scores.length === 0" class="text-sm text-muted-foreground">
              No checks ran (the trial was cancelled or is still running).
            </p>
            <ul class="divide-y">
              <li v-for="s in t.scores" :key="s.id" class="space-y-1 py-3 text-sm">
                <p class="flex flex-wrap items-center gap-2">
                  <component
                    :is="CHECK_LOOK[checkState(s)].icon"
                    class="size-4"
                    :style="{ color: CHECK_LOOK[checkState(s)].color }"
                    aria-hidden="true"
                  />
                  <strong>{{ CHECK_LOOK[checkState(s)].label }}:</strong> {{ s.name }}
                  <Badge variant="secondary">{{ s.scorer }}</Badge>
                  <Badge v-if="!s.required" variant="outline">optional</Badge>
                  <span v-if="checkState(s) !== 'not_run'" class="text-muted-foreground tabular-nums"
                    >score {{ s.value.toFixed(2) }}</span
                  >
                </p>
                <p class="pl-6">{{ s.reason }}</p>
                <details v-if="s.details" class="pl-6">
                  <summary class="cursor-pointer text-xs text-muted-foreground">Details</summary>
                  <pre class="mt-1 max-h-64 overflow-auto rounded bg-muted p-2 text-xs">{{ pretty(s.details) }}</pre>
                </details>
              </li>
            </ul>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="timeline">
        <Card
          ><CardContent class="pt-6"><EventTimeline :events="t.events" /></CardContent
        ></Card>
      </TabsContent>

      <TabsContent value="answer">
        <Card>
          <CardContent class="pt-6">
            <pre v-if="t.finalText" class="whitespace-pre-wrap text-sm">{{ t.finalText }}</pre>
            <p v-else class="text-sm text-muted-foreground">No final answer.</p>
          </CardContent>
        </Card>
      </TabsContent>

      <TabsContent value="task">
        <Card v-if="t.task">
          <CardContent class="space-y-4 pt-6 text-sm">
            <div>
              <h2 class="font-medium">Prompt</h2>
              <pre class="mt-1 whitespace-pre-wrap rounded bg-muted p-3">{{ t.task.prompt }}</pre>
            </div>
            <div v-if="t.task.fixtures.length">
              <h2 class="font-medium">Files given to the agent</h2>
              <details v-for="f in t.task.fixtures" :key="f.path" class="mt-1">
                <summary class="cursor-pointer">
                  <code>{{ f.path }}</code>
                </summary>
                <pre class="mt-1 max-h-64 overflow-auto rounded bg-muted p-2 text-xs">{{ f.content }}</pre>
              </details>
            </div>
            <div>
              <h2 class="font-medium">Scorers</h2>
              <pre class="mt-1 max-h-80 overflow-auto rounded bg-muted p-2 text-xs">{{ pretty(t.task.scorers) }}</pre>
            </div>
            <p class="text-muted-foreground">
              Time limit {{ t.task.timeoutSec }} s · task and config as frozen when the run started.
            </p>
          </CardContent>
        </Card>
      </TabsContent>
    </Tabs>
  </div>
</template>
