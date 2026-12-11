<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useRunComparison } from '@/api/queries';
import type { RunSummary } from '@/api/types';
import CiScale from '@/components/charts/CiScale.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import VerdictBadge from '@/components/VerdictBadge.vue';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { selectClass } from '@/lib/form';
import { dateTime, points, pValue } from '@/lib/format';
import { baselineChoices, defaultBaselineId } from '@/lib/run-compare';

/** Regression gate: this run against an earlier completed run of the same experiment (?baseline=<runId>). */
const props = defineProps<{ runId: string; runStatus: string; runs: RunSummary[] }>();
const route = useRoute();
const router = useRouter();

const completed = computed(() => baselineChoices(props.runs, props.runId));
const baseline = computed(() => {
  const asked = typeof route.query.baseline === 'string' ? route.query.baseline : undefined;
  return asked ?? defaultBaselineId(props.runs, props.runId) ?? completed.value[0]?.id;
});
/** The completed runs, plus a ?baseline= run that is not among them, so the select always shows what is compared. */
const choices = computed(() => {
  const options = completed.value.map((r) => ({ id: r.id, label: dateTime(r.startedAt ?? r.createdAt) }));
  const id = baseline.value;
  return id && !options.some((o) => o.id === id) ? [...options, { id, label: `Run ${id.slice(0, 8)}` }] : options;
});
const comparison = useRunComparison(
  () => props.runId,
  baseline,
  () => props.runStatus !== 'completed',
);
const report = computed(() => comparison.data.value);

function choose(event: Event): void {
  const id = (event.target as HTMLSelectElement).value;
  void router.replace({ query: { ...route.query, baseline: id } });
}
</script>

<template>
  <Card v-if="choices.length">
    <CardHeader>
      <CardDescription>Did any configuration get worse than in another run of this experiment?</CardDescription>
      <CardTitle class="flex flex-wrap items-center gap-3">
        Compared with another run
        <VerdictBadge v-if="report" :verdict="report.verdict" />
      </CardTitle>
    </CardHeader>
    <CardContent class="space-y-4">
      <label class="flex flex-wrap items-center gap-2 text-sm">
        Baseline run
        <select :class="selectClass" class="w-auto" :value="baseline" aria-label="Baseline run" @change="choose">
          <option v-for="r in choices" :key="r.id" :value="r.id">{{ r.label }}</option>
        </select>
      </label>
      <ProblemsAlert :error="comparison.error.value" />
      <template v-if="report">
        <div v-for="c in report.configs" :key="c.configSlug" class="space-y-2">
          <p class="flex flex-wrap items-center gap-2 text-sm">
            <strong>{{ c.name }}</strong>
            <VerdictBadge :verdict="c.verdict" />
            Pass rate {{ points(c.comparison.passRateDiff) }}
            <template v-if="c.comparison.passRateDiffCi"
              >(95% CI {{ points(c.comparison.passRateDiffCi.low) }} to
              {{ points(c.comparison.passRateDiffCi.high) }})</template
            >
            · {{ pValue(c.comparison.pValue) }} alone
            <template v-if="report.configs.length > 1">· {{ pValue(c.pValueAdjusted) }} corrected</template>
            · {{ c.comparison.pairedTasks }} tasks
            <span v-if="c.changedFields.length" class="text-muted-foreground">
              · changed: {{ c.changedFields.join(', ') }}</span
            >
          </p>
          <CiScale
            :diff="c.comparison.passRateDiff"
            :low="c.comparison.passRateDiffCi?.low ?? null"
            :high="c.comparison.passRateDiffCi?.high ?? null"
            :label="`${c.name}: this run − baseline`"
          />
          <ul v-if="c.comparison.notes.length" class="list-disc pl-5 text-xs text-muted-foreground">
            <li v-for="note in c.comparison.notes" :key="note">{{ note }}</li>
          </ul>
        </div>
        <ul v-if="report.notes.length" class="list-disc pl-5 text-xs text-muted-foreground">
          <li v-for="note in report.notes" :key="note">{{ note }}</li>
        </ul>
      </template>
    </CardContent>
  </Card>
</template>
