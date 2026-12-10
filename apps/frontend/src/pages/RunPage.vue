<script setup lang="ts">
import { Square } from '@lucide/vue';
import { computed, ref } from 'vue';
import { useCancelRun, useExperiment, useRun, useRunReport } from '@/api/queries';
import CiScale from '@/components/charts/CiScale.vue';
import PassRateBars from '@/components/charts/PassRateBars.vue';
import JudgeBadges from '@/components/JudgeBadges.vue';
import PairwiseTable from '@/components/PairwiseTable.vue';
import ConfigDot from '@/components/ConfigDot.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import StatusBadge from '@/components/StatusBadge.vue';
import VerdictBadge from '@/components/VerdictBadge.vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useRunStream } from '@/composables/useRunStream';
import { dateTime, duration, pct, points, pValue, usd } from '@/lib/format';
import { STATUS } from '@/lib/status';

const props = defineProps<{ id: string }>();
const run = useRun(() => props.id);
const report = useRunReport(() => props.id);
const experiment = useExperiment(() => run.data.value?.experimentId);
const cancel = useCancelRun();
const cancelOpen = ref(false);

const inProgress = computed(() => ['queued', 'running'].includes(run.data.value?.status ?? ''));
const { live } = useRunStream(() => props.id, inProgress);

/** Trial counts by status, indexable by any status key used in the STATUS table. */
const counts = computed<Record<string, number>>(() => run.data.value?.counts ?? {});
const total = computed(() => run.data.value?.trials.length ?? 0);
const done = computed(() => {
  const c = run.data.value?.counts;
  return c ? c.passed + c.failed + c.error + c.timeout + c.cancelled : 0;
});
const configIndex = computed(() => new Map((report.data.value?.configs ?? []).map((c, i) => [c.label, i])));
const configName = (label: string) => report.data.value?.configs.find((c) => c.label === label)?.name ?? label;
/** The comparisons against the baseline (config A), shown as cards; the full list is the pairs table. */
const baselineComparisons = computed(() => {
  const baseline = report.data.value?.configs[0]?.label;
  return (report.data.value?.comparisons ?? []).filter((c) => c.baseline === baseline);
});
const differingFirst = computed(() =>
  [...(report.data.value?.tasks ?? [])].sort((a, b) => Number(b.differs) - Number(a.differs)),
);
const trialFilter = ref<'all' | 'problems'>('all');
const trials = computed(() =>
  (run.data.value?.trials ?? []).filter((t) => trialFilter.value === 'all' || !['passed', 'queued'].includes(t.status)),
);

async function confirmCancel(): Promise<void> {
  await cancel.mutateAsync(props.id);
  cancelOpen.value = false;
}
</script>

<template>
  <Skeleton v-if="run.isPending.value" class="h-64" />
  <ProblemsAlert v-else-if="run.error.value" :error="run.error.value" />
  <div v-else-if="run.data.value" class="space-y-6">
    <!-- Header -->
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="text-sm text-muted-foreground">
          <RouterLink
            v-if="experiment.data.value"
            :to="{ name: 'experiment', params: { id: experiment.data.value.id } }"
            class="hover:underline"
          >
            {{ experiment.data.value.name }}
          </RouterLink>
        </p>
        <h1 class="flex items-center gap-3 text-2xl font-semibold">
          Run <StatusBadge :status="run.data.value.status" />
          <Badge v-if="live" variant="outline" class="gap-1"
            ><span class="size-2 animate-pulse rounded-full" style="background: var(--status-good)" />Live</Badge
          >
        </h1>
        <p class="text-sm text-muted-foreground">
          Started {{ dateTime(run.data.value.startedAt ?? run.data.value.createdAt) }} · {{ done }} / {{ total }} trials
          done · {{ inProgress ? 'cost so far' : 'cost' }} {{ usd(run.data.value.totalCostUsd) }}
          <span v-if="run.data.value.hermesVersion"> · {{ run.data.value.hermesVersion }}</span>
        </p>
      </div>
      <Dialog v-if="inProgress" v-model:open="cancelOpen">
        <DialogTrigger as-child
          ><Button variant="outline"><Square /> Cancel run</Button></DialogTrigger
        >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this run?</DialogTitle>
            <DialogDescription
              >Running trials are stopped and queued ones are skipped. Finished trials are kept.</DialogDescription
            >
          </DialogHeader>
          <DialogFooter>
            <DialogClose as-child><Button variant="outline">Keep running</Button></DialogClose>
            <Button variant="destructive" :disabled="cancel.isPending.value" @click="confirmCancel">Cancel run</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    <ProblemsAlert :error="cancel.error.value" />
    <p v-if="run.data.value.error" class="text-sm" style="color: var(--status-critical)">{{ run.data.value.error }}</p>

    <!-- Progress -->
    <div class="flex flex-wrap gap-4 text-sm" aria-label="Trials by status">
      <span v-for="(look, status) in STATUS" v-show="counts[status]" :key="status" class="flex items-center gap-1.5">
        <component
          :is="look.icon"
          class="size-4"
          :style="{ color: look.color }"
          :class="{ 'animate-spin': look.spin }"
          aria-hidden="true"
        />
        {{ counts[status] }} {{ look.label.toLowerCase() }}
      </span>
    </div>
    <div
      class="h-2 w-full overflow-hidden rounded-full bg-muted"
      role="progressbar"
      :aria-valuenow="done"
      :aria-valuemax="total"
      aria-label="Run progress"
    >
      <div
        class="h-full rounded-full bg-primary transition-all"
        :style="{ width: `${total ? (done / total) * 100 : 0}%` }"
      />
    </div>

    <!-- Report -->
    <template v-if="report.data.value">
      <p v-if="report.data.value.partial" class="text-sm text-muted-foreground">
        Results so far — the report updates as trials finish{{ inProgress ? '' : ' (the run did not complete)' }}.
      </p>

      <Card v-for="c in baselineComparisons" :key="c.candidate">
        <CardHeader>
          <CardDescription>Is {{ c.candidate }} better than the baseline {{ c.baseline }}?</CardDescription>
          <CardTitle class="flex flex-wrap items-center gap-3">
            <span class="flex items-center gap-2">
              <ConfigDot :index="configIndex.get(c.candidate) ?? 1" :label="c.candidate" />
              {{ configName(c.candidate) }}
              <span class="text-muted-foreground">vs</span>
              <ConfigDot :index="configIndex.get(c.baseline) ?? 0" :label="c.baseline" /> {{ configName(c.baseline) }}
            </span>
            <VerdictBadge :verdict="c.verdict" />
          </CardTitle>
        </CardHeader>
        <CardContent class="space-y-3">
          <p class="text-sm">
            Pass rate difference <strong>{{ points(c.passRateDiff) }}</strong>
            <template v-if="c.passRateDiffCi"
              >(95% CI {{ points(c.passRateDiffCi.low) }} to {{ points(c.passRateDiffCi.high) }})</template
            >
            ·
            <template v-if="report.data.value.testedComparisons > 1 && c.pValueAdjusted !== null"
              >{{ pValue(c.pValueAdjusted) }} after correcting for {{ report.data.value.testedComparisons }} comparisons
              ({{ pValue(c.pValue) }} for this pair alone)</template
            ><template v-else>{{ pValue(c.pValue) }}</template> · over {{ c.pairedTasks }} tasks:
            {{ c.tasksBetter }} better, {{ c.tasksWorse }} worse, {{ c.tasksTied }} tied. Mean score difference
            {{ points(c.scoreDiff) }}.
          </p>
          <CiScale
            :diff="c.passRateDiff"
            :low="c.passRateDiffCi?.low ?? null"
            :high="c.passRateDiffCi?.high ?? null"
            :label="`${c.candidate} − ${c.baseline}`"
          />
          <ul v-if="c.notes.length" class="list-disc pl-5 text-xs text-muted-foreground">
            <li v-for="note in c.notes" :key="note">{{ note }}</li>
          </ul>
        </CardContent>
      </Card>

      <Card v-if="report.data.value.configs.length > 2" data-testid="all-pairs">
        <CardHeader>
          <CardTitle>All pairs</CardTitle>
          <CardDescription>
            Every configuration against every other, not only against the baseline.
            <template v-if="report.data.value.testedComparisons > 1">
              With {{ report.data.value.testedComparisons }} comparisons some would look significant by chance, so
              p-values are corrected (Holm) and the verdicts use the corrected value; the intervals are per pair.
            </template>
            <template v-else>
              Only {{ report.data.value.testedComparisons === 1 ? 'one comparison has' : 'no comparison has' }} enough
              tasks to be tested so far, so there is nothing to correct for.
            </template>
            <template v-if="report.data.value.partial">
              While the run is incomplete the corrected p-values can still change as more pairs are tested.
            </template>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PairwiseTable
            :comparisons="report.data.value.comparisons"
            :tested="report.data.value.testedComparisons"
            :index="configIndex"
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Per configuration</CardTitle>
          <CardDescription>
            Error and timeout count as failures. Excluded: cancelled trials, broken scorers, and invalid trials (the
            agent reached the evaluation's own files).
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-4">
          <PassRateBars
            :items="
              report.data.value.configs.map((c) => ({
                label: c.label,
                name: c.name,
                passRate: c.passRate,
                ci: c.passRateCi,
              }))
            "
          />
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Config</TableHead>
                <TableHead class="text-right">Pass rate</TableHead>
                <TableHead class="text-right">95% interval</TableHead>
                <TableHead class="text-right">Mean score</TableHead>
                <TableHead class="text-right">Errors / timeouts / invalid</TableHead>
                <TableHead class="text-right">Median time</TableHead>
                <TableHead class="text-right">Cost (agent + judge)</TableHead>
                <TableHead class="text-right">Per trial</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="(c, i) in report.data.value.configs" :key="c.configId">
                <TableCell
                  ><span class="flex items-center gap-2"
                    ><ConfigDot :index="i" :label="c.label" />{{ c.name }}</span
                  ></TableCell
                >
                <TableCell class="text-right tabular-nums"
                  >{{ pct(c.passRate) }}
                  <span class="text-xs text-muted-foreground">({{ c.trials.counted }})</span></TableCell
                >
                <TableCell class="text-right tabular-nums">{{
                  c.passRateCi ? `${pct(c.passRateCi.low)}–${pct(c.passRateCi.high)}` : '—'
                }}</TableCell>
                <TableCell class="text-right tabular-nums">{{
                  c.meanScore === null ? '—' : c.meanScore.toFixed(2)
                }}</TableCell>
                <TableCell class="text-right tabular-nums"
                  >{{ c.statusCounts.error }} / {{ c.statusCounts.timeout }} / {{ c.statusCounts.invalid }}</TableCell
                >
                <TableCell class="text-right tabular-nums">{{ duration(c.medianDurationMs) }}</TableCell>
                <TableCell class="text-right tabular-nums"
                  >{{ usd(c.cost.agentUsd) }} + {{ usd(c.cost.judgeUsd) }}</TableCell
                >
                <TableCell class="text-right tabular-nums"
                  >{{ usd(c.cost.perTrialUsd)
                  }}<span v-if="c.cost.unpricedTrials" class="text-xs text-muted-foreground">
                    ({{ c.cost.unpricedTrials }} unpriced)</span
                  ></TableCell
                >
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card v-if="report.data.value.byDifficulty.length">
        <CardHeader>
          <CardTitle>By difficulty</CardTitle>
          <CardDescription>
            Pass rate per difficulty level, easiest first. Descriptive only: each level has too few tasks for a test of
            its own, so the verdict above covers the whole suite.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Difficulty</TableHead>
                <TableHead class="text-right">Tasks</TableHead>
                <TableHead v-for="c in report.data.value.configs" :key="c.label" class="text-right">{{
                  c.label
                }}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="d in report.data.value.byDifficulty" :key="d.difficulty">
                <TableCell>{{ d.difficulty }}</TableCell>
                <TableCell class="text-right tabular-nums">{{ d.tasks }}</TableCell>
                <TableCell v-for="c in report.data.value.configs" :key="c.label" class="text-right tabular-nums">
                  {{ pct(d.byConfig[c.label]?.passRate) }}
                  <span class="text-xs text-muted-foreground">({{ d.byConfig[c.label]?.counted ?? 0 }})</span>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Per task</CardTitle>
          <CardDescription
            >Pass rate per task. Tasks where the configurations differ are listed first — start there.</CardDescription
          >
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Task</TableHead>
                <TableHead v-for="c in report.data.value.configs" :key="c.label" class="text-right">{{
                  c.label
                }}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="t in differingFirst" :key="t.taskId" :class="{ 'bg-muted/60': t.differs }">
                <TableCell>
                  <JudgeBadges :types="t.judgedBy ?? []" class="mr-1" />
                  {{ t.name }}
                  <Badge v-if="t.difficulty" variant="outline" class="ml-1">{{ t.difficulty }}</Badge>
                </TableCell>
                <TableCell v-for="c in report.data.value.configs" :key="c.label" class="text-right tabular-nums">
                  {{ pct(t.byConfig[c.label]?.passRate) }}
                  <span class="text-xs text-muted-foreground">({{ t.byConfig[c.label]?.counted ?? 0 }})</span>
                </TableCell>
                <TableCell class="text-right"><Badge v-if="t.differs" variant="outline">differs</Badge></TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </template>

    <!-- Trials -->
    <Card>
      <CardHeader class="flex flex-row items-center justify-between">
        <CardTitle>Trials</CardTitle>
        <div class="flex gap-1" role="group" aria-label="Filter trials">
          <Button size="sm" :variant="trialFilter === 'all' ? 'secondary' : 'ghost'" @click="trialFilter = 'all'"
            >All</Button
          >
          <Button
            size="sm"
            :variant="trialFilter === 'problems' ? 'secondary' : 'ghost'"
            @click="trialFilter = 'problems'"
            >Not passed</Button
          >
        </div>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Task</TableHead>
              <TableHead>Config</TableHead>
              <TableHead class="text-right">#</TableHead>
              <TableHead>Status</TableHead>
              <TableHead class="text-right">Score</TableHead>
              <TableHead class="text-right">Time</TableHead>
              <TableHead class="text-right">Cost</TableHead>
              <TableHead class="sr-only">Inspect</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="t in trials" :key="t.id">
              <TableCell>{{ t.task }}</TableCell>
              <TableCell><ConfigDot :index="configIndex.get(t.config) ?? 0" :label="t.config" /></TableCell>
              <TableCell class="text-right tabular-nums">{{ t.repetition }}</TableCell>
              <TableCell><StatusBadge :status="t.status" /></TableCell>
              <TableCell class="text-right tabular-nums">{{ t.score === null ? '—' : t.score.toFixed(2) }}</TableCell>
              <TableCell class="text-right tabular-nums">{{ duration(t.durationMs) }}</TableCell>
              <TableCell class="text-right tabular-nums">{{ usd((t.costUsd ?? 0) + t.judgeCostUsd) }}</TableCell>
              <TableCell class="text-right">
                <RouterLink
                  v-if="t.status !== 'queued'"
                  :to="{ name: 'trial', params: { id: t.id } }"
                  class="text-sm underline-offset-4 hover:underline"
                  >Inspect</RouterLink
                >
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  </div>
</template>
