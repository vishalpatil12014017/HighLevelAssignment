<script setup lang="ts">
import { MAX_SYSTEM_PROMPT_CHARS, slugify } from '@evals/shared';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useCreateConfig, useProviders, useSkills } from '@/api/queries';
import ModelPicker from '@/components/ModelPicker.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { REASONING_LEVELS, selectClass, textareaClass, TOOLSETS } from '@/lib/form';

const route = useRoute();
const router = useRouter();
const providers = useProviders();
const skills = useSkills();
const create = useCreateConfig();

const name = ref('');
const description = ref('');
const provider = ref('');
const model = ref('');
const toolsets = ref<string[]>(['file', 'terminal']);
const pickedSkills = ref<string[]>([]);
const memory = ref(false);
const maxTurns = ref<number | ''>('');
const reasoning = ref('');
const systemPrompt = ref('');

const slug = computed(() => slugify(name.value));
const noProvider = computed(() => providers.data.value && !providers.data.value.providers.some((p) => p.available));
const canSubmit = computed(() => slug.value && provider.value && model.value.trim());

function toggle(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

async function submit(): Promise<void> {
  const created = await create.mutateAsync({
    name: name.value.trim(),
    description: description.value.trim(),
    provider: provider.value,
    model: model.value.trim(),
    toolsets: toolsets.value,
    skills: pickedSkills.value,
    memory: memory.value,
    settings: {
      ...(maxTurns.value !== '' ? { maxTurns: Number(maxTurns.value) } : {}),
      ...(reasoning.value ? { reasoning: reasoning.value as (typeof REASONING_LEVELS)[number] } : {}),
      ...(systemPrompt.value.trim() ? { systemPrompt: systemPrompt.value.trim() } : {}),
    },
  });
  // Opened from New experiment: go back there with the new configuration ticked.
  if (route.query.return === 'new-experiment') {
    await router.push({ name: 'new-experiment', query: { added: created.slug } });
  } else {
    await router.push({ name: 'catalog', query: { tab: 'configs' } });
  }
}
</script>

<template>
  <Card class="mx-auto max-w-2xl">
    <CardHeader>
      <CardTitle>New agent configuration</CardTitle>
      <CardDescription>
        A configuration is one way of running the agent: model, tools, skills and memory. It is saved as
        <code>configs/{{ slug || 'name' }}.yaml</code>, like the hand-written ones.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <form class="space-y-5" @submit.prevent="submit">
        <ProblemsAlert :error="create.error.value ?? providers.error.value" />
        <p v-if="noProvider" class="rounded-md border p-3 text-sm">
          No provider is available yet. Add an API key to <code>.env</code> (for example
          <code>ANTHROPIC_API_KEY</code> or <code>OPENROUTER_API_KEY</code>) and restart the app.
        </p>

        <div class="space-y-2">
          <Label for="name">Name</Label>
          <Input id="name" v-model="name" placeholder="e.g. GPT-5 with web search" required />
        </div>
        <div class="space-y-2">
          <Label for="description">Description (optional)</Label>
          <Input id="description" v-model="description" />
        </div>

        <ModelPicker
          id="agent"
          v-model:provider="provider"
          v-model:model="model"
          require-tools
          :providers="providers.data.value?.providers ?? []"
        />
        <p class="text-xs text-muted-foreground">
          Costs are tracked for Claude models and for OpenRouter models (OpenRouter's published price, fixed when a run
          starts). Other models run normally but show no cost.
        </p>

        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">Tools</legend>
          <div class="grid gap-1 sm:grid-cols-2">
            <label v-for="t in TOOLSETS" :key="t.name" class="flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                class="mt-0.5 size-4"
                :checked="toolsets.includes(t.name)"
                @change="toolsets = toggle(toolsets, t.name)"
              />
              <span
                ><code>{{ t.name }}</code> <span class="text-muted-foreground">{{ t.description }}</span></span
              >
            </label>
          </div>
        </fieldset>

        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">Skills</legend>
          <p v-if="!skills.data.value?.length" class="text-sm text-muted-foreground">
            No skills found in <code>skills/</code>.
          </p>
          <label v-for="s in skills.data.value" :key="s" class="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              class="size-4"
              :checked="pickedSkills.includes(s)"
              @change="pickedSkills = toggle(pickedSkills, s)"
            />
            <code>{{ s }}</code>
          </label>
        </fieldset>

        <label class="flex cursor-pointer items-center gap-2 text-sm">
          <input v-model="memory" type="checkbox" class="size-4" />
          Hermes memory on (facts carry over between sessions in the same profile)
        </label>

        <div class="grid gap-4 sm:grid-cols-2">
          <div class="space-y-2">
            <Label for="max-turns">Max turns (optional)</Label>
            <Input id="max-turns" v-model.number="maxTurns" type="number" min="1" placeholder="Hermes default" />
          </div>
          <div class="space-y-2">
            <Label for="reasoning">Reasoning effort (optional)</Label>
            <select id="reasoning" v-model="reasoning" :class="selectClass">
              <option value="">Hermes default</option>
              <option v-for="r in REASONING_LEVELS" :key="r" :value="r">{{ r }}</option>
            </select>
          </div>
        </div>

        <div class="space-y-2">
          <Label for="system-prompt">System prompt (optional)</Label>
          <textarea
            id="system-prompt"
            v-model="systemPrompt"
            :class="textareaClass"
            rows="5"
            :maxlength="MAX_SYSTEM_PROMPT_CHARS"
            placeholder='Added to Hermes&apos;s own system prompt on every call, e.g. "Answer with the result only, no explanation."'
          />
          <div class="flex justify-between gap-4 text-xs text-muted-foreground">
            <p>
              To compare two prompts, make two configurations that differ only here and run them in one experiment. It
              is saved in the configuration file, so keep secrets out of it; <code>${</code> is not allowed.
            </p>
            <span data-testid="system-prompt-count" class="shrink-0 tabular-nums">
              {{ systemPrompt.length.toLocaleString('en-US') }} / {{ MAX_SYSTEM_PROMPT_CHARS.toLocaleString('en-US') }}
            </span>
          </div>
        </div>

        <div class="flex gap-2">
          <Button type="submit" :disabled="!canSubmit || create.isPending.value">Create configuration</Button>
          <Button type="button" variant="outline" @click="router.back()">Cancel</Button>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
