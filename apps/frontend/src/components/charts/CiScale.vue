<script setup lang="ts">
import { computed } from 'vue';
import { points } from '@/lib/format';

/**
 * A pass-rate difference (candidate − baseline) with its 95% CI on a −100..+100 point axis.
 * One mark, one interval, a zero line: if the interval does not cross zero, the difference is real.
 */
const props = defineProps<{
  diff: number | null;
  low: number | null;
  high: number | null;
  /** e.g. "B − A" */
  label: string;
}>();

const WIDTH = 480;
const PAD = 28;
const TICKS = [-1, -0.5, 0, 0.5, 1];
const x = (v: number): number => PAD + ((Math.max(-1, Math.min(1, v)) + 1) / 2) * (WIDTH - 2 * PAD);

const hasData = computed(() => props.diff !== null && props.low !== null && props.high !== null);
const summary = computed(() =>
  hasData.value
    ? `${props.label}: ${points(props.diff)}, 95% confidence interval ${points(props.low)} to ${points(props.high)}`
    : `${props.label}: not enough data`,
);
</script>

<template>
  <svg :viewBox="`0 0 ${WIDTH} 72`" class="h-auto w-full max-w-xl" role="img" :aria-label="summary">
    <title>{{ summary }}</title>
    <!-- grid + ticks (recessive) -->
    <g v-for="t in TICKS" :key="t">
      <line
        :x1="x(t)"
        :x2="x(t)"
        y1="14"
        y2="50"
        :stroke="t === 0 ? 'var(--viz-axis)' : 'var(--viz-grid)'"
        :stroke-width="t === 0 ? 2 : 1"
      />
      <text :x="x(t)" y="66" text-anchor="middle" font-size="11" fill="var(--viz-ink-2)">{{ points(t) }}</text>
    </g>
    <template v-if="hasData">
      <!-- confidence interval -->
      <line
        :x1="x(low!)"
        :x2="x(high!)"
        y1="32"
        y2="32"
        stroke="var(--viz-ink)"
        stroke-width="2"
        stroke-linecap="round"
      />
      <line
        :x1="x(low!)"
        :x2="x(low!)"
        y1="26"
        y2="38"
        stroke="var(--viz-ink)"
        stroke-width="2"
        stroke-linecap="round"
      />
      <line
        :x1="x(high!)"
        :x2="x(high!)"
        y1="26"
        y2="38"
        stroke="var(--viz-ink)"
        stroke-width="2"
        stroke-linecap="round"
      />
      <!-- point estimate, with a surface ring so it stays visible over the interval line -->
      <circle
        :cx="x(diff!)"
        cy="32"
        r="6"
        fill="var(--viz-ink)"
        stroke="var(--viz-surface)"
        stroke-width="2"
        data-testid="estimate"
      />
      <text :x="x(diff!)" y="12" text-anchor="middle" font-size="12" font-weight="600" fill="var(--viz-ink)">
        {{ points(diff) }}
      </text>
    </template>
    <text v-else :x="WIDTH / 2" y="36" text-anchor="middle" font-size="12" fill="var(--viz-ink-2)">
      Not enough data
    </text>
  </svg>
</template>
