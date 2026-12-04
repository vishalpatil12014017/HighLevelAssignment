<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useConfigs, useCreateExperiment, useSuites } from '@/api/queries';
import ConfigDot from '@/components/ConfigDot.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const router = useRouter();
const suites = useSuites();
const configs = useConfigs();
const create = useCreateExperiment();

const name = ref('');
const description = ref('');
const suite = ref('');
/** Configs in the order they were picked: the first is the baseline (A). */
const picked = ref<string[]>([]);
const trialsPerTask = ref(3);
const profileScope = ref<'trial' | 'sequence'>('trial');

const canSubmit = computed(() => name.value.trim() && suite.value && picked.value.length >= 2);
const selectClass =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';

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

        <div class="flex gap-2">
          <Button type="submit" :disabled="!canSubmit || create.isPending.value">Create experiment</Button>
          <Button type="button" variant="outline" @click="router.back()">Cancel</Button>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
