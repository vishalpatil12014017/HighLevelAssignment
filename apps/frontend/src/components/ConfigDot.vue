<script setup lang="ts">
import { seriesColor } from '@/lib/status';

defineProps<{ index: number; label: string }>();
</script>

<template>
  <!-- Identity is the letter; the color only repeats it, so it never carries meaning alone.
       Text is dark on the yellow slot (index 3), white on the others. -->
  <span
    class="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
    :style="{ backgroundColor: seriesColor(index), color: index % 4 === 3 ? '#0b0b0b' : '#ffffff' }"
    >{{ label }}</span
  >
</template>
