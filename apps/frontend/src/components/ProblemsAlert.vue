<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue';
import { computed } from 'vue';
import { ApiError } from '@/api/client';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

/** Shows an API error, including the list of validation problems the backend returns. */
const props = defineProps<{ error: unknown }>();
const message = computed(() => (props.error instanceof Error ? props.error.message : String(props.error)));
const problems = computed(() => (props.error instanceof ApiError ? props.error.problems : []));
</script>

<template>
  <Alert v-if="error" variant="destructive">
    <TriangleAlert class="size-4" />
    <AlertTitle>{{ message }}</AlertTitle>
    <AlertDescription v-if="problems.length">
      <ul class="list-disc pl-4">
        <li v-for="p in problems" :key="p" class="whitespace-pre-wrap">{{ p }}</li>
      </ul>
    </AlertDescription>
  </Alert>
</template>
