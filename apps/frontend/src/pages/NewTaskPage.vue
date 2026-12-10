<script setup lang="ts">
import { Plus, Trash2 } from '@lucide/vue';
import { SCORER_TYPES, slugify } from '@evals/shared';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useCreateTask, useSuites } from '@/api/queries';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass, textareaClass } from '@/lib/form';
import { newScorerDraft, SCORER_HELP, splitList, toScorer, type ScorerDraft } from '@/lib/scorer-form';

const NEW_SUITE = '__new__';
const route = useRoute();
const router = useRouter();
const suites = useSuites();
const create = useCreateTask();

const suite = ref(typeof route.query.suite === 'string' ? route.query.suite : '');
const suiteName = ref('');
const suiteDescription = ref('');
const name = ref('');
const prompt = ref('');
const timeoutSec = ref(180);
const tags = ref('');
const difficulty = ref('');
const fixtures = ref<Array<{ path: string; content: string }>>([]);
const scorers = ref<ScorerDraft[]>([newScorerDraft()]);

const isNewSuite = computed(() => suite.value === NEW_SUITE);
const fixturePaths = computed(() => fixtures.value.map((f) => f.path.trim()).filter(Boolean));
const canSubmit = computed(
  () =>
    slugify(name.value) &&
    prompt.value.trim() &&
    scorers.value.length > 0 &&
    (isNewSuite.value ? slugify(suiteName.value) : suite.value),
);

async function loadFile(index: number, event: Event): Promise<void> {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const entry = fixtures.value[index]!;
  entry.content = await file.text();
  if (!entry.path.trim()) entry.path = file.name;
}

function toggleReference(draft: ScorerDraft, path: string): void {
  draft.referenceFiles = draft.referenceFiles.includes(path)
    ? draft.referenceFiles.filter((p) => p !== path)
    : [...draft.referenceFiles, path];
}

async function submit(): Promise<void> {
  const created = await create.mutateAsync({
    ...(isNewSuite.value
      ? { newSuite: { name: suiteName.value.trim(), description: suiteDescription.value.trim() } }
      : { suite: suite.value }),
    task: {
      name: name.value.trim(),
      prompt: prompt.value,
      timeoutSec: Number(timeoutSec.value),
      ...(difficulty.value.trim() ? { difficulty: difficulty.value.trim() } : {}),
      tags: splitList(tags.value),
      // Drop reference files whose fixture was removed after they were ticked.
      scorers: scorers.value.map((s) =>
        toScorer({ ...s, referenceFiles: s.referenceFiles.filter((p) => fixturePaths.value.includes(p)) }),
      ),
    },
    fixtures: fixtures.value.map((f) => ({ path: f.path.trim(), content: f.content })),
  });
  await router.push({ name: 'catalog', query: { suite: created.suite } });
}
</script>

<template>
  <Card class="mx-auto max-w-3xl">
    <CardHeader>
      <CardTitle>New task</CardTitle>
      <CardDescription>
        A task is a prompt for the agent, the files it starts with, and the scorers that decide whether it passed. It is
        saved as YAML under <code>tasks/</code>, like the hand-written ones, and checked by the same rules.
      </CardDescription>
    </CardHeader>
    <CardContent>
      <form class="space-y-6" @submit.prevent="submit">
        <ProblemsAlert :error="create.error.value" />

        <section class="space-y-3">
          <div class="space-y-2">
            <Label for="suite">Suite</Label>
            <select id="suite" v-model="suite" :class="selectClass" required>
              <option value="" disabled>Choose a suite…</option>
              <option v-for="s in suites.data.value" :key="s.slug" :value="s.slug">
                {{ s.name }} ({{ s.taskCount }} tasks)
              </option>
              <option :value="NEW_SUITE">+ New suite…</option>
            </select>
            <p v-if="suite && !isNewSuite" class="text-xs text-muted-foreground">
              The task is added at the end of the suite. Earlier runs keep their own copy of the suite, so their results
              do not change; new runs include this task.
            </p>
          </div>
          <div v-if="isNewSuite" class="grid gap-4 sm:grid-cols-2">
            <div class="space-y-2">
              <Label for="suite-name">Suite name</Label>
              <Input id="suite-name" v-model="suiteName" required />
            </div>
            <div class="space-y-2">
              <Label for="suite-description">Suite description (optional)</Label>
              <Input id="suite-description" v-model="suiteDescription" />
            </div>
          </div>
        </section>

        <section class="space-y-3">
          <div class="space-y-2">
            <Label for="task-name">Task name</Label>
            <Input id="task-name" v-model="name" placeholder="e.g. Fix the off-by-one bug" required />
          </div>
          <div class="space-y-2">
            <Label for="prompt">Prompt</Label>
            <textarea
              id="prompt"
              v-model="prompt"
              :class="textareaClass"
              rows="5"
              placeholder="What the agent is asked to do. Be explicit about the output format if a scorer checks it."
              required
            />
          </div>
          <div class="grid gap-4 sm:grid-cols-3">
            <div class="space-y-2">
              <Label for="timeout">Time limit (seconds)</Label>
              <Input id="timeout" v-model.number="timeoutSec" type="number" min="1" max="3600" />
            </div>
            <div class="space-y-2">
              <Label for="difficulty">Difficulty (optional)</Label>
              <Input id="difficulty" v-model="difficulty" placeholder="e.g. easy, hard, Level 3" maxlength="40" />
            </div>
            <div class="space-y-2">
              <Label for="tags">Tags (optional, comma-separated)</Label>
              <Input id="tags" v-model="tags" placeholder="e.g. coding, files" />
            </div>
          </div>
        </section>

        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-medium">Files the agent starts with (optional)</h2>
            <Button type="button" size="sm" variant="outline" @click="fixtures.push({ path: '', content: '' })">
              <Plus /> Add file
            </Button>
          </div>
          <div v-for="(f, i) in fixtures" :key="i" class="space-y-2 rounded-md border p-3">
            <div class="flex gap-2">
              <Input v-model="f.path" :aria-label="`File ${i + 1} path`" placeholder="path, e.g. data/orders.csv" />
              <Button
                type="button"
                size="icon"
                variant="ghost"
                :aria-label="`Remove file ${i + 1}`"
                @click="fixtures.splice(i, 1)"
              >
                <Trash2 />
              </Button>
            </div>
            <textarea
              v-model="f.content"
              :aria-label="`File ${i + 1} content`"
              :class="textareaClass"
              rows="4"
              placeholder="File content (text)"
            />
            <input
              type="file"
              class="text-xs text-muted-foreground"
              :aria-label="`Load file ${i + 1} from disk`"
              @change="loadFile(i, $event)"
            />
          </div>
        </section>

        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-sm font-medium">Scorers</h2>
            <Button type="button" size="sm" variant="outline" @click="scorers.push(newScorerDraft())">
              <Plus /> Add scorer
            </Button>
          </div>
          <p class="text-xs text-muted-foreground">
            A trial passes when every required scorer passes. Optional scorers are reported but do not decide.
          </p>

          <div v-for="(s, i) in scorers" :key="i" class="space-y-3 rounded-md border p-3">
            <div class="grid gap-3 sm:grid-cols-[10rem_1fr_auto_auto] sm:items-end">
              <div class="space-y-1">
                <Label :for="`scorer-${i}-type`">Type</Label>
                <select :id="`scorer-${i}-type`" v-model="s.type" :class="selectClass">
                  <option v-for="t in SCORER_TYPES" :key="t" :value="t">{{ t }}</option>
                </select>
              </div>
              <div class="space-y-1">
                <Label :for="`scorer-${i}-name`">Label (optional)</Label>
                <Input :id="`scorer-${i}-name`" v-model="s.name" :placeholder="s.type" />
              </div>
              <label class="flex h-9 items-center gap-2 text-sm">
                <input v-model="s.required" type="checkbox" class="size-4" /> Required
              </label>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                :aria-label="`Remove scorer ${i + 1}`"
                :disabled="scorers.length === 1"
                @click="scorers.splice(i, 1)"
              >
                <Trash2 />
              </Button>
            </div>
            <p class="text-xs text-muted-foreground">{{ SCORER_HELP[s.type] }}</p>

            <template v-if="s.type === 'exact'">
              <div class="space-y-1">
                <Label :for="`scorer-${i}-expected`">Expected answer</Label>
                <Input :id="`scorer-${i}-expected`" v-model="s.expected" />
              </div>
              <label class="flex items-center gap-2 text-sm">
                <input v-model="s.caseSensitive" type="checkbox" class="size-4" /> Case-sensitive
              </label>
            </template>

            <div v-else-if="s.type === 'regex'" class="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <div class="space-y-1">
                <Label :for="`scorer-${i}-pattern`">Pattern</Label>
                <Input :id="`scorer-${i}-pattern`" v-model="s.pattern" placeholder="e.g. ^\d+$" class="font-mono" />
              </div>
              <div class="space-y-1">
                <Label :for="`scorer-${i}-flags`">Flags</Label>
                <Input :id="`scorer-${i}-flags`" v-model="s.flags" placeholder="i, m, s, u" />
              </div>
            </div>

            <div v-else-if="s.type === 'tool_call'" class="grid gap-3 sm:grid-cols-[1fr_6rem_6rem]">
              <div class="space-y-1">
                <Label :for="`scorer-${i}-tool`">Tool name</Label>
                <Input :id="`scorer-${i}-tool`" v-model="s.tool" placeholder="e.g. terminal, write_file" />
              </div>
              <div class="space-y-1">
                <Label :for="`scorer-${i}-min`">Min</Label>
                <Input :id="`scorer-${i}-min`" v-model="s.min" type="number" min="0" />
              </div>
              <div class="space-y-1">
                <Label :for="`scorer-${i}-max`">Max</Label>
                <Input :id="`scorer-${i}-max`" v-model="s.max" type="number" min="0" />
              </div>
            </div>

            <template v-else-if="s.type === 'file'">
              <div class="grid gap-3 sm:grid-cols-[1fr_10rem]">
                <div class="space-y-1">
                  <Label :for="`scorer-${i}-path`">File path in the workspace</Label>
                  <Input :id="`scorer-${i}-path`" v-model="s.path" placeholder="e.g. report.md" />
                </div>
                <div class="space-y-1">
                  <Label :for="`scorer-${i}-check`">Check</Label>
                  <select :id="`scorer-${i}-check`" v-model="s.fileCheck" :class="selectClass">
                    <option value="exists">exists</option>
                    <option value="equals">equals text</option>
                    <option value="matches">matches regex</option>
                  </select>
                </div>
              </div>
              <textarea
                v-if="s.fileCheck !== 'exists'"
                v-model="s.fileText"
                :aria-label="`Scorer ${i + 1} ${s.fileCheck === 'equals' ? 'expected content' : 'pattern'}`"
                :class="[textareaClass, s.fileCheck === 'matches' && 'font-mono']"
                rows="3"
              />
            </template>

            <template v-else-if="s.type === 'json'">
              <div class="grid gap-3 sm:grid-cols-2">
                <div class="space-y-1">
                  <Label :for="`scorer-${i}-json-file`">Workspace file (empty = the final answer)</Label>
                  <Input :id="`scorer-${i}-json-file`" v-model="s.jsonFile" placeholder="e.g. result.json" />
                </div>
                <div class="space-y-1">
                  <Label :for="`scorer-${i}-json-keys`">Required keys (dot paths, comma-separated)</Label>
                  <Input
                    :id="`scorer-${i}-json-keys`"
                    v-model="s.jsonRequiredKeys"
                    placeholder="e.g. user.name, items.0.id"
                    class="font-mono"
                  />
                </div>
              </div>
              <div class="space-y-1">
                <Label :for="`scorer-${i}-json-types`"
                  >Types (path: string | number | boolean | object | array | null)</Label
                >
                <Input
                  :id="`scorer-${i}-json-types`"
                  v-model="s.jsonTypes"
                  placeholder="e.g. user.age: number, tags: array"
                  class="font-mono"
                />
              </div>
              <div class="space-y-1">
                <Label :for="`scorer-${i}-json-equals`">Expected values (JSON object: path → value)</Label>
                <textarea
                  :id="`scorer-${i}-json-equals`"
                  v-model="s.jsonEquals"
                  :class="[textareaClass, 'font-mono']"
                  rows="3"
                  placeholder='e.g. { "status": "ok", "items.0.id": 7 }'
                />
              </div>
            </template>

            <template v-else-if="s.type === 'command'">
              <div class="space-y-1">
                <Label :for="`scorer-${i}-run`">Command (runs in the workspace after the agent finishes)</Label>
                <Input :id="`scorer-${i}-run`" v-model="s.run" placeholder="e.g. node --test" class="font-mono" />
              </div>
              <div class="grid gap-3 sm:grid-cols-2">
                <div class="space-y-1">
                  <Label :for="`scorer-${i}-exit`">Expected exit code</Label>
                  <Input :id="`scorer-${i}-exit`" v-model="s.expectExitCode" type="number" />
                </div>
                <div class="space-y-1">
                  <Label :for="`scorer-${i}-cmd-timeout`">Time limit (seconds)</Label>
                  <Input
                    :id="`scorer-${i}-cmd-timeout`"
                    v-model="s.commandTimeoutSec"
                    type="number"
                    min="1"
                    max="600"
                  />
                </div>
              </div>
            </template>

            <template v-else-if="s.type === 'llm_judge'">
              <div class="space-y-1">
                <Label :for="`scorer-${i}-rubric`">Rubric</Label>
                <textarea
                  :id="`scorer-${i}-rubric`"
                  v-model="s.rubric"
                  :class="textareaClass"
                  rows="4"
                  placeholder="What earns full marks, and what loses points."
                />
              </div>
              <div class="grid gap-3 sm:grid-cols-2">
                <div class="space-y-1">
                  <Label :for="`scorer-${i}-threshold`">Pass threshold (0–1)</Label>
                  <Input
                    :id="`scorer-${i}-threshold`"
                    v-model="s.passThreshold"
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                  />
                </div>
                <label class="flex items-end gap-2 pb-2 text-sm">
                  <input v-model="s.includeToolCalls" type="checkbox" class="size-4" /> Show the judge the tool calls
                </label>
              </div>
              <fieldset v-if="fixturePaths.length" class="space-y-1">
                <legend class="text-sm">Give the judge these files as reference</legend>
                <label v-for="p in fixturePaths" :key="p" class="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    class="size-4"
                    :checked="s.referenceFiles.includes(p)"
                    @change="toggleReference(s, p)"
                  />
                  <code>{{ p }}</code>
                </label>
              </fieldset>
            </template>
          </div>
        </section>

        <div class="flex gap-2">
          <Button type="submit" :disabled="!canSubmit || create.isPending.value">Create task</Button>
          <Button type="button" variant="outline" @click="router.back()">Cancel</Button>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
