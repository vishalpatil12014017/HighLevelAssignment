<script setup lang="ts">
import type { Comparison } from '@evals/shared';
import ConfigDot from '@/components/ConfigDot.vue';
import VerdictBadge from '@/components/VerdictBadge.vue';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { points, pValue } from '@/lib/format';

/** Every pair of configs, with p-values before and after Holm's correction. */
defineProps<{
  comparisons: Comparison[];
  /** How many comparisons were tested: the m of Holm's correction. */
  tested: number;
  /** Position of each config label, for its colour. */
  index: Map<string, number>;
}>();
</script>

<template>
  <Table>
    <caption class="mt-2 caption-bottom text-left text-xs text-muted-foreground">
      Differences are the first configuration of the pair minus the second. A pair needs at least 2 tasks run by both to
      be tested.
    </caption>
    <TableHeader>
      <TableRow>
        <TableHead>Pair</TableHead>
        <TableHead class="text-right">Pass rate difference</TableHead>
        <TableHead class="text-right">95% CI</TableHead>
        <TableHead class="text-right">p alone</TableHead>
        <TableHead class="text-right">Holm-adjusted p (over {{ tested }})</TableHead>
        <TableHead class="text-right">Tasks better / worse / tied</TableHead>
        <TableHead>Verdict</TableHead>
      </TableRow>
    </TableHeader>
    <TableBody>
      <TableRow
        v-for="c in comparisons"
        :key="`${c.baseline}-${c.candidate}`"
        :data-testid="`pair-${c.candidate}-${c.baseline}`"
      >
        <TableCell>
          <span class="flex items-center gap-1.5">
            <ConfigDot :index="index.get(c.candidate) ?? 0" :label="c.candidate" />
            <span class="text-muted-foreground">vs</span>
            <ConfigDot :index="index.get(c.baseline) ?? 0" :label="c.baseline" />
          </span>
        </TableCell>
        <TableCell class="text-right tabular-nums">{{ points(c.passRateDiff) }}</TableCell>
        <TableCell class="text-right tabular-nums">{{
          c.passRateDiffCi && c.pairedTasks >= 2
            ? `${points(c.passRateDiffCi.low)} to ${points(c.passRateDiffCi.high)}`
            : '—'
        }}</TableCell>
        <TableCell class="text-right tabular-nums">{{ c.pairedTasks < 2 ? '—' : pValue(c.pValue) }}</TableCell>
        <TableCell class="text-right tabular-nums font-medium">{{ pValue(c.pValueAdjusted) }}</TableCell>
        <TableCell class="text-right tabular-nums"
          >{{ c.tasksBetter }} / {{ c.tasksWorse }} / {{ c.tasksTied }}</TableCell
        >
        <TableCell><VerdictBadge :verdict="c.verdict" /></TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
