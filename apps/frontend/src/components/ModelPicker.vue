<script setup lang="ts">
import { computed } from 'vue';
import { useProviderModels } from '@/api/queries';
import type { ModelInfo, ProviderInfo } from '@/api/types';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/lib/form';

/**
 * Provider + model choice. Only providers whose key (or address) is set in .env can be picked.
 * The model field suggests the provider's own model list but accepts any model ID.
 * `requireTools` (agent models): models the provider says cannot call tools are not suggested,
 * because Hermes works through tools. The judge does not need tools.
 */
const props = defineProps<{ id: string; providers: ProviderInfo[]; requireTools?: boolean }>();
const provider = defineModel<string>('provider', { required: true });
const model = defineModel<string>('model', { required: true });

const models = useProviderModels(provider);
const all = computed(() => models.data.value?.models ?? []);
const list = computed(() => (props.requireTools ? all.value.filter((m) => m.tools !== false) : all.value));
const hidden = computed(() => all.value.length - list.value.length);
const noTools = computed(() => props.requireTools && all.value.some((m) => m.id === model.value && m.tools === false));
/** "GPT-5 · $1.25 in / $10 out per 1M tokens" */
function describe(m: ModelInfo): string {
  const usd = (n: number) => `$${Number(n.toPrecision(3))}`;
  const price = m.price
    ? m.price.input === 0 && m.price.output === 0
      ? 'free'
      : `${usd(m.price.input)} in / ${usd(m.price.output)} out per 1M tokens`
    : '';
  return [m.name, price].filter(Boolean).join(' · ');
}
const loadError = computed(() => (models.error.value instanceof Error ? models.error.value.message : null));
const placeholder = computed(
  () =>
    ({
      anthropic: 'e.g. claude-haiku-5-5',
      openrouter: 'provider/model, e.g. openai/gpt-5',
      openai: 'e.g. gpt-5',
      custom: 'e.g. llama3.3',
    })[provider.value] ?? 'model ID',
);
</script>

<template>
  <div class="grid gap-4 sm:grid-cols-2">
    <div class="space-y-2">
      <Label :for="`${props.id}-provider`">Provider</Label>
      <select :id="`${props.id}-provider`" v-model="provider" :class="selectClass" required @change="model = ''">
        <option value="" disabled>Choose a provider…</option>
        <option v-for="p in props.providers" :key="p.name" :value="p.name" :disabled="!p.available">
          {{ p.label }}{{ p.available ? '' : ` (${p.reason})` }}
        </option>
      </select>
    </div>
    <div class="space-y-2">
      <Label :for="`${props.id}-model`">Model</Label>
      <Input
        :id="`${props.id}-model`"
        v-model="model"
        :list="`${props.id}-models`"
        :placeholder="placeholder"
        :disabled="!provider"
        autocomplete="off"
        required
      />
      <datalist :id="`${props.id}-models`">
        <option v-for="m in list" :key="m.id" :value="m.id">{{ describe(m) }}</option>
      </datalist>
      <p class="text-xs text-muted-foreground" aria-live="polite">
        <template v-if="!provider">Pick a provider first.</template>
        <template v-else-if="loadError">Could not load the model list ({{ loadError }}). Type the model ID.</template>
        <template v-else-if="models.isFetching.value">Loading models…</template>
        <template v-else>
          {{ list.length }} models available<template v-if="hidden">
            ({{ hidden }} hidden because they cannot call tools)</template
          >: type to filter, or enter any model ID.
        </template>
      </p>
      <p v-if="noTools" class="text-xs text-destructive" role="alert">
        This model cannot call tools, so the agent will not be able to read or write files or run commands.
      </p>
    </div>
  </div>
</template>
