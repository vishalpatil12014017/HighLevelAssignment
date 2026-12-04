<script setup lang="ts">
import type { ScorerType } from '@evals/shared';
import { Badge } from '@/components/ui/badge';
import { JUDGE_LABELS } from '@/lib/judging';

/** Shows how a task is judged, e.g. "regex" or "LLM judge", in front of the task. */
defineProps<{ types: ScorerType[] }>();
</script>

<template>
  <span class="inline-flex flex-wrap gap-1" aria-label="Judged by">
    <Badge
      v-for="t in types"
      :key="t"
      :variant="t === 'llm_judge' ? 'default' : 'outline'"
      :title="JUDGE_LABELS[t].title"
      class="text-[11px]"
      >{{ JUDGE_LABELS[t].label }}</Badge
    >
  </span>
</template>
