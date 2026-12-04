<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useConfigs, useCreateExperiment, useProviders, useSuites } from '@/api/queries';
import ConfigDot from '@/components/ConfigDot.vue';
import ModelPicker from '@/components/ModelPicker.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/lib/form';

const router = useRouter();
const suites = useSuites();
const configs = useConfigs();
const create = useCreateExperiment();
const providers = useProviders();

const name = ref('');
const description = ref('');
const suite = ref('');
/** Configs in the order they were picked: the first is the baseline (A). */
const picked = ref<string[]>([]);
const trialsPerTask = ref(3);
const profileScope = ref<'trial' | 'sequence'>('trial');

// The judge starts as the default from .env (JUDGE_PROVIDER / JUDGE_MODEL) and can be changed.
const judgeProvider = ref('');
const judgeModel = ref('');
const defaultJudge = computed(() => providers.data.value?.defaultJudge);
watch(
  defaultJudge,
  (d) => {
    if (d && !judgeProvider.value) {
      judgeProvider.value = d.provider;
      judgeModel.value = d.model;
    }
  },
  { immediate: true },
);
const judgeChanged = computed(
  () =>
    !!judgeProvider.value &&
    !!judgeModel.value.trim() &&
    (judgeProvider.value !== defaultJudge.value?.provider || judgeModel.value.trim() !== defaultJudge.value?.model),
);
function resetJudge(): void {
  if (!defaultJudge.value) return;
  judgeProvider.value = defaultJudge.value.provider;
  judgeModel.value = defaultJudge.value.model;
}

const canSubmit = computed(() => name.value.trim() && suite.value && picked.value.length >= 2);

function toggle(slug: string): void {
  picked.value = picked.value.includes(slug) ? picked.value.filter((s) => s !== slug) : [...picked.value, slug];
}

async function submit(): Promise<void> {
  const created = await create.mutateAsync({
    name: name.value.trim(),
    description: description.value.trim(),
    suite: suite.value,
    configs: picked.value,
    trialsPerTask: trialsPerTask.value,
    profileScope: profileScope.value,
    // Only a changed judge is stored; otherwise the experiment follows the default in .env.
    ...(judgeChanged.value ? { judge: { provider: judgeProvider.value, model: judgeModel.value.trim() } } : {}),
  });
  await router.push({ name: 'experiment', params: { id: created.id } });
}
</script>

<template>
  <Card class="mx-auto max-w-2xl">
    <CardHeader>
      <CardTitle>New experiment</CardTitle>
      <CardDescription>
        Pick a task suite and at least two configurations. The first configuration you pick is the baseline that the
        others are compared against.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <form class="space-y-5" @submit.prevent="submit">
        <ProblemsAlert :error="create.error.value" />

        <div class="space-y-2">
          <Label for="name">Name</Label>
          <Input id="name" v-model="name" placeholder="e.g. Haiku with and without reasoning" required />
        </div>
        <div class="space-y-2">
          <Label for="description">Description (optional)</Label>
          <Input id="description" v-model="description" />
        </div>

        <div class="space-y-2">
          <Label for="suite">Task suite</Label>
          <select id="suite" v-model="suite" :class="selectClass" required>
            <option value="" disabled>Choose a suite…</option>
            <option v-for="s in suites.data.value" :key="s.slug" :value="s.slug">
              {{ s.name }} ({{ s.taskCount }} tasks)
            </option>
          </select>
        </div>

        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">Configurations</legend>
          <label
            v-for="c in configs.data.value"
            :key="c.slug"
            class="flex cursor-pointer items-center gap-3 rounded-md border p-2 text-sm hover:bg-accent"
          >
            <input type="checkbox" :checked="picked.includes(c.slug)" class="size-4" @change="toggle(c.slug)" />
            <ConfigDot
              v-if="picked.includes(c.slug)"
              :index="picked.indexOf(c.slug)"
              :label="String.fromCharCode(65 + picked.indexOf(c.slug))"
            />
            <span class="font-medium">{{ c.name }}</span>
            <span class="text-muted-foreground">{{ c.provider }}/{{ c.model }}</span>
          </label>
          <p class="text-xs text-muted-foreground">Pick at least two.</p>
        </fieldset>

        <div class="grid gap-4 sm:grid-cols-2">
          <div class="space-y-2">
            <Label for="trials">Repetitions per task</Label>
            <Input id="trials" v-model.number="trialsPerTask" type="number" min="1" max="20" />
          </div>
          <div class="space-y-2">
            <Label for="scope">Profile scope</Label>
            <select id="scope" v-model="profileScope" :class="selectClass">
              <option value="trial">Fresh profile per trial</option>
              <option value="sequence">Shared across tasks (for memory)</option>
            </select>
          </div>
        </div>

        <fieldset class="space-y-2">
          <legend class="text-sm font-medium">Judge model</legend>
          <p class="text-xs text-muted-foreground">
            Grades tasks that use an LLM-judge scorer; other tasks ignore it. The default comes from
            <code>JUDGE_PROVIDER</code> / <code>JUDGE_MODEL</code> in <code>.env</code>.
          </p>
          <ModelPicker
            id="judge"
            v-model:provider="judgeProvider"
            v-model:model="judgeModel"
            :providers="providers.data.value?.providers ?? []"
          />
          <p v-if="judgeChanged" class="text-xs">
            Using a different judge than the default.
            <button type="button" class="underline" @click="resetJudge">Back to the default</button>
          </p>
        </fieldset>

        <div class="flex gap-2">
          <Button type="submit" :disabled="!canSubmit || create.isPending.value">Create experiment</Button>
          <Button type="button" variant="outline" @click="router.back()">Cancel</Button>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
