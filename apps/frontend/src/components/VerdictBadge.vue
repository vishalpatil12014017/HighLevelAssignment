<script setup lang="ts">
import { computed } from 'vue';
import { VERDICT } from '@/lib/status';

const props = defineProps<{ verdict: string }>();
const look = computed(() => VERDICT[props.verdict] ?? VERDICT.insufficient_data!);
</script>

<template>
  <span class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-sm font-medium">
    <component :is="look.icon" class="size-4" :style="{ color: look.color }" aria-hidden="true" />
    {{ look.label }}
  </span>
</template>
