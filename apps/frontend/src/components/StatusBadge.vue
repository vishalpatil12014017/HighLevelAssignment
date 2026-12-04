<script setup lang="ts">
import { computed } from 'vue';
import { statusLook } from '@/lib/status';

const props = defineProps<{ status: string }>();
const look = computed(() => statusLook(props.status));
</script>

<template>
  <span class="inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
    <component
      :is="look.icon"
      class="size-4 shrink-0"
      :class="{ 'animate-spin': look.spin }"
      :style="{ color: look.color }"
      aria-hidden="true"
    />
    {{ look.label }}
  </span>
</template>
