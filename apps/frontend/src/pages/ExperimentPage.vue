<script setup lang="ts">
import { Play } from '@lucide/vue';
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useExperiment, useStartRun, useSuite } from '@/api/queries';
import ConfigDot from '@/components/ConfigDot.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { dateTime, duration } from '@/lib/format';
import { defaultBaselineId } from '@/lib/run-compare';

const props = defineProps<{ id: string }>();
const router = useRouter();
const experiment = useExperiment(() => props.id);
const suite = useSuite(() => experiment.data.value?.suite.slug);
const startRun = useStartRun();
const e = computed(() => experiment.data.value);

async function run(): Promise<void> {
  const started = await startRun.mutateAsync(props.id);
  await router.push({ name: 'run', params: { id: started.id } });
}

function runDuration(r: { startedAt: string | null; finishedAt: string | null }): string {
  return r.startedAt && r.finishedAt
    ? duration(new Date(r.finishedAt).getTime() - new Date(r.startedAt).getTime())
    : '—';
}
</script>

<template>
  <Skeleton v-if="experiment.isPending.value" class="h-64" />
  <ProblemsAlert v-else-if="experiment.error.value" :error="experiment.error.value" />
  <div v-else-if="e" class="space-y-6">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-2xl font-semibold">{{ e.name }}</h1>
        <p class="max-w-3xl text-sm text-muted-foreground">{{ e.description }}</p>
      </div>
      <Button :disabled="startRun.isPending.value" @click="run"><Play /> Run experiment</Button>
    </div>
    <ProblemsAlert :error="startRun.error.value" />

    <div class="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>Configurations</CardTitle></CardHeader>
        <CardContent>
          <ul class="space-y-2 text-sm">
            <li v-for="(c, i) in e.configs" :key="c.id" class="flex items-center gap-2">
              <ConfigDot :index="i" :label="c.label" />
              <span class="font-medium">{{ c.name }}</span>
              <span class="text-muted-foreground">{{ c.provider }}/{{ c.model }}</span>
              <span v-if="i === 0" class="text-xs text-muted-foreground">(baseline)</span>
            </li>
          </ul>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Setup</CardTitle></CardHeader>
        <CardContent>
          <dl class="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
            <dt class="text-muted-foreground">Suite</dt>
            <dd>{{ e.suite.name }} ({{ suite.data.value?.tasks.length ?? '…' }} tasks)</dd>
            <dt class="text-muted-foreground">Repetitions</dt>
            <dd>{{ e.trialsPerTask }} per task and configuration</dd>
            <dt class="text-muted-foreground">Trials per run</dt>
            <dd>{{ (suite.data.value?.tasks.length ?? 0) * e.configs.length * e.trialsPerTask }}</dd>
            <dt class="text-muted-foreground">Profile scope</dt>
            <dd>
              {{
                e.profileScope === 'sequence'
                  ? 'Shared across tasks (memory can carry over)'
                  : 'Fresh profile per trial'
              }}
            </dd>
            <dt class="text-muted-foreground">Judge</dt>
            <dd>{{ e.judge ? `${e.judge.provider}/${e.judge.model}` : 'Default judge' }}</dd>
            <dt class="text-muted-foreground">Source</dt>
            <dd>{{ e.source === 'yaml' ? `experiments/${e.slug}.yaml` : 'Created in the app' }}</dd>
          </dl>
        </CardContent>
      </Card>
    </div>

    <Card>
      <CardHeader><CardTitle>Runs</CardTitle></CardHeader>
      <CardContent>
        <p v-if="e.runs.length === 0" class="text-sm text-muted-foreground">No runs yet.</p>
        <Table v-else>
          <TableHeader>
            <TableRow>
              <TableHead>Status</TableHead>
              <TableHead>Started</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead class="sr-only">Open</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="r in e.runs" :key="r.id">
              <TableCell><StatusBadge :status="r.status" /></TableCell>
              <TableCell>{{ dateTime(r.startedAt ?? r.createdAt) }}</TableCell>
              <TableCell>{{ runDuration(r) }}</TableCell>
              <TableCell class="space-x-4 text-right">
                <RouterLink
                  v-if="!['queued', 'running'].includes(r.status) && defaultBaselineId(e.runs, r.id)"
                  :to="{ name: 'run', params: { id: r.id }, query: { baseline: defaultBaselineId(e.runs, r.id) } }"
                  class="text-sm underline-offset-4 hover:underline"
                  >Compare with previous</RouterLink
                >
                <RouterLink
                  :to="{ name: 'run', params: { id: r.id } }"
                  class="text-sm underline-offset-4 hover:underline"
                  >Open report</RouterLink
                >
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </CardContent>
    </Card>

    <Card v-if="suite.data.value">
      <CardHeader
        ><CardTitle>Tasks in “{{ suite.data.value.name }}”</CardTitle></CardHeader
      >
      <CardContent>
        <ol class="space-y-2 text-sm">
          <li v-for="(t, i) in suite.data.value.tasks" :key="t.id">
            <details>
              <summary class="cursor-pointer">
                <span class="text-muted-foreground tabular-nums">{{ i + 1 }}.</span> {{ t.name }}
              </summary>
              <p class="mt-1 ml-5 whitespace-pre-wrap text-muted-foreground">{{ t.prompt }}</p>
              <p class="mt-1 ml-5 text-xs text-muted-foreground">
                Scored by: {{ t.scorers.map((s) => s.name ?? s.type).join(' · ') }}
              </p>
            </details>
          </li>
        </ol>
      </CardContent>
    </Card>
  </div>
</template>
