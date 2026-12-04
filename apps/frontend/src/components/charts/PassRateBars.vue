<script setup lang="ts">
import { computed } from 'vue';
import { pct } from '@/lib/format';
import { seriesColor } from '@/lib/status';

/** Pass rate per config as horizontal bars with Wilson 95% intervals. Values are labelled directly. */
const props = defineProps<{
  items: Array<{ label: string; name: string; passRate: number | null; ci: { low: number; high: number } | null }>;
}>();

const WIDTH = 480;
const LEFT = 150;
const RIGHT = 48;
const ROW = 34;
const TOP = 8;
const x = (v: number): number => LEFT + v * (WIDTH - LEFT - RIGHT);
const height = computed(() => TOP + props.items.length * ROW + 22);
const TICKS = [0, 0.25, 0.5, 0.75, 1];

function describe(item: (typeof props.items)[number]): string {
  if (item.passRate === null) return `${item.label} ${item.name}: no completed trials`;
  const ci = item.ci ? `, 95% interval ${pct(item.ci.low)} to ${pct(item.ci.high)}` : '';
  return `${item.label} ${item.name}: pass rate ${pct(item.passRate)}${ci}`;
}
</script>

<template>
  <svg
    :viewBox="`0 0 ${WIDTH} ${height}`"
    class="h-auto w-full max-w-xl"
    role="img"
    :aria-label="items.map(describe).join('; ')"
  >
    <g v-for="t in TICKS" :key="t">
      <line
        :x1="x(t)"
        :x2="x(t)"
        :y1="TOP"
        :y2="TOP + items.length * ROW"
        :stroke="t === 0 ? 'var(--viz-axis)' : 'var(--viz-grid)'"
        stroke-width="1"
      />
      <text :x="x(t)" :y="height - 6" text-anchor="middle" font-size="11" fill="var(--viz-ink-2)">{{ pct(t) }}</text>
    </g>
    <g v-for="(item, i) in items" :key="item.label">
      <title>{{ describe(item) }}</title>
      <!-- generous hit area for the native tooltip -->
      <rect x="0" :y="TOP + i * ROW" :width="WIDTH" :height="ROW" fill="transparent" />
      <text :x="LEFT - 10" :y="TOP + i * ROW + ROW / 2 + 4" text-anchor="end" font-size="12" fill="var(--viz-ink)">
        {{ item.label }} · {{ item.name.length > 18 ? `${item.name.slice(0, 17)}…` : item.name }}
      </text>
      <template v-if="item.passRate !== null">
        <!-- bar anchored at 0 with a rounded data end -->
        <rect
          :x="x(0)"
          :y="TOP + i * ROW + 9"
          :width="Math.max(0, x(item.passRate) - x(0))"
          height="16"
          rx="4"
          :fill="seriesColor(i)"
        />
        <template v-if="item.ci">
          <line
            :x1="x(item.ci.low)"
            :x2="x(item.ci.high)"
            :y1="TOP + i * ROW + 17"
            :y2="TOP + i * ROW + 17"
            stroke="var(--viz-ink)"
            stroke-width="2"
            stroke-linecap="round"
          />
          <line
            :x1="x(item.ci.low)"
            :x2="x(item.ci.low)"
            :y1="TOP + i * ROW + 12"
            :y2="TOP + i * ROW + 22"
            stroke="var(--viz-ink)"
            stroke-width="2"
          />
          <line
            :x1="x(item.ci.high)"
            :x2="x(item.ci.high)"
            :y1="TOP + i * ROW + 12"
            :y2="TOP + i * ROW + 22"
            stroke="var(--viz-ink)"
            stroke-width="2"
          />
        </template>
        <text :x="x(1) + 8" :y="TOP + i * ROW + ROW / 2 + 4" font-size="12" font-weight="600" fill="var(--viz-ink)">
          {{ pct(item.passRate) }}
        </text>
      </template>
      <text v-else :x="x(0) + 6" :y="TOP + i * ROW + ROW / 2 + 4" font-size="12" fill="var(--viz-ink-2)">
        no data yet
      </text>
    </g>
  </svg>
</template>
