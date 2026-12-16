<script setup lang="ts">
import { Check, Copy, LoaderCircle, Plus, Sparkles, Trash2, TriangleAlert } from '@lucide/vue';
import { SCORER_TYPES, slugify, type CreateTaskInput, type TaskDraftResponse } from '@evals/shared';
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useCreateTask, useDraftTask, useProviders, useSuites, useTaskForEditing, useUpdateTask } from '@/api/queries';
import ModelPicker from '@/components/ModelPicker.vue';
import ProblemsAlert from '@/components/ProblemsAlert.vue';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass, textareaClass } from '@/lib/form';
import { tokens, usd } from '@/lib/format';
import { newScorerDraft, SCORER_HELP, type ScorerDraft } from '@/lib/scorer-form';
import { checkTaskJson, commandsOf, NEW_SUITE, useTaskForm } from '@/lib/task-form';
import { DRAFT_LIMITS } from '@evals/shared';

/** Set by the edit-task route: the page then edits that task instead of creating one. */
const props = defineProps<{ editSuite?: string; editTask?: string }>();

const route = useRoute();
const router = useRouter();
const suites = useSuites();
const providers = useProviders();
const create = useCreateTask();
const draftTask = useDraftTask();

const form = useTaskForm(typeof route.query.suite === 'string' ? route.query.suite : '');
const {
  suite,
  suiteName,
  suiteDescription,
  name,
  prompt,
  timeoutSec,
  tags,
  difficulty,
  fixtures,
  scorers,
  isNewSuite,
  fixturePaths,
} = form;

const mode = ref<'form' | 'json'>('form');
const jsonText = ref('');
/** The JSON as it was when JSON mode opened: unchanged JSON switches back without validation. */
const jsonOpened = ref('');
const jsonProblems = ref<string[]>([]);
const copied = ref<'yes' | 'failed' | null>(null);

// --- Editing an existing task -----------------------------------------------------------------

const isEdit = computed(() => !!props.editSuite && !!props.editTask);
const editing = useTaskForEditing(
  () => props.editSuite,
  () => props.editTask,
);
const update = useUpdateTask();
/** The version the form was loaded from: a task changed on disk since then is not overwritten. */
const version = ref('');
const filesIn = ref('');
watch(
  () => editing.data.value,
  (d) => {
    if (!d) return;
    form.load({ suite: d.suite, slug: d.slug, task: d.task, fixtures: d.fixtures });
    version.value = d.version;
    filesIn.value = d.filesIn;
    mode.value = 'form';
    jsonProblems.value = [];
  },
  { immediate: true },
);
const suiteLabel = computed(
  () => suites.data.value?.find((s) => s.slug === props.editSuite)?.name ?? props.editSuite ?? '',
);
const borrowed = computed(
  () => isEdit.value && filesIn.value && filesIn.value !== `tasks/${props.editSuite}/${props.editTask}`,
);

/** While editing, JSON may change anything but the suite and the task's folder (they are in the URL). */
function editProblem(value: Record<string, unknown>): string | null {
  if (!isEdit.value) return null;
  const sameSuite = value.newSuite === undefined && value.suite === props.editSuite;
  const sameSlug = value.slug === undefined || value.slug === props.editTask;
  return sameSuite && sameSlug
    ? null
    : `The suite and slug are fixed while editing: keep "suite": "${props.editSuite}" and "slug": "${props.editTask}". To move or rename the task's folder, create a new task.`;
}

// --- Form / JSON mode -------------------------------------------------------------------------

function showJson(): void {
  if (mode.value === 'json') return;
  jsonText.value = jsonOpened.value = JSON.stringify(form.toInput(), null, 2);
  jsonProblems.value = [];
  mode.value = 'json';
}

/** Back to the form, only with JSON that passes the same checks as the backend. */
function showForm(): void {
  if (mode.value === 'form') return;
  if (jsonText.value !== jsonOpened.value) {
    const checked = checkTaskJson(jsonText.value);
    if (!checked.ok) {
      jsonProblems.value = checked.problems;
      return;
    }
    const problem = editProblem(checked.value);
    if (problem) {
      jsonProblems.value = [problem];
      return;
    }
    form.load(checked.value);
  }
  jsonProblems.value = [];
  mode.value = 'form';
}

async function copyJson(): Promise<void> {
  try {
    await navigator.clipboard.writeText(jsonText.value);
    copied.value = 'yes';
  } catch {
    copied.value = 'failed'; // e.g. no clipboard permission: the text can still be selected
  }
  setTimeout(() => (copied.value = null), 2000);
}

// --- Draft with AI ----------------------------------------------------------------------------

const message = ref('');
const drafterProvider = ref('');
const drafterModel = ref('');
const confirmReplace = ref(false);
const drafted = ref<TaskDraftResponse | null>(null);
/** The exact commands the author ticked "I have read these commands" for (JSON), or null. */
const acknowledgedFor = ref<string | null>(null);

// The drafting model starts as the default judge from .env and can be changed per draft.
watch(
  () => providers.data.value?.defaultJudge,
  (d) => {
    if (d && !drafterProvider.value) {
      drafterProvider.value = d.provider;
      drafterModel.value = d.model;
    }
  },
  { immediate: true },
);

const canDraft = computed(
  () => !!message.value.trim() && !!drafterProvider.value && !!drafterModel.value.trim() && !draftTask.isPending.value,
);
const hasWork = computed(
  () => (mode.value === 'json' ? jsonText.value !== jsonOpened.value : false) || !form.isEmpty.value,
);

function requestDraft(): void {
  if (hasWork.value) confirmReplace.value = true;
  else void runDraft();
}

async function runDraft(): Promise<void> {
  confirmReplace.value = false;
  const res = await draftTask
    .mutateAsync({ message: message.value, provider: drafterProvider.value, model: drafterModel.value.trim() })
    .catch(() => null); // shown by the ProblemsAlert under the panel
  if (!res) return;
  form.load({ task: res.draft.task, fixtures: res.draft.fixtures });
  mode.value = 'form';
  jsonProblems.value = [];
  drafted.value = res;
  acknowledgedFor.value = null;
}

/** Shell commands the task would run on this machine. After an AI draft they must be read before saving. */
const commands = computed<string[]>(() => {
  if (mode.value === 'form') return commandsOf(form.toInput().task.scorers);
  try {
    return commandsOf((JSON.parse(jsonText.value) as { task?: { scorers?: unknown } })?.task?.scorers);
  } catch {
    return [];
  }
});
/** "3.7k tokens, $0.02" */
const draftUsage = computed(() => {
  const u = drafted.value?.usage;
  if (!u) return '';
  const count = `${tokens(u.inputTokens + u.outputTokens)} tokens`;
  return u.costUsd === null ? count : `${count}, ${usd(u.costUsd)}`;
});
const reviewCommands = computed(() => (drafted.value ? commands.value : []));
/** Ticking covers the commands shown at that moment: editing or adding one unticks the box. */
const acknowledged = computed({
  get: () => acknowledgedFor.value === JSON.stringify(reviewCommands.value),
  set: (read: boolean) => (acknowledgedFor.value = read ? JSON.stringify(reviewCommands.value) : null),
});
const blockedByCommands = computed(() => reviewCommands.value.length > 0 && !acknowledged.value);
/** While a draft is on its way the form is locked, so nothing typed meanwhile is overwritten. */
const drafting = computed(() => draftTask.isPending.value);
/** The form is locked while a draft or a save is on its way. */
const locked = computed(() => drafting.value || update.isPending.value);

// --- Save -------------------------------------------------------------------------------------

const canSubmit = computed(
  () =>
    !blockedByCommands.value &&
    (mode.value === 'json'
      ? !!jsonText.value.trim()
      : // While editing, the folder name is fixed, so the name need not make one.
        (isEdit.value || slugify(name.value)) &&
        prompt.value.trim() &&
        scorers.value.length > 0 &&
        (isNewSuite.value ? slugify(suiteName.value) : suite.value)),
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
  if (blockedByCommands.value) return;
  let input: CreateTaskInput;
  if (mode.value === 'json') {
    const checked = checkTaskJson(jsonText.value);
    if (!checked.ok) {
      jsonProblems.value = checked.problems;
      return;
    }
    const problem = editProblem(checked.value);
    if (problem) {
      jsonProblems.value = [problem];
      return;
    }
    input = checked.value as CreateTaskInput;
  } else {
    input = form.toInput();
  }
  // A refused save is shown by the ProblemsAlert above the form (from the mutation's error), and
  // the form keeps what was typed; the rejection is handled here so it does not escape as well.
  const saved = await (
    isEdit.value
      ? update.mutateAsync({
          suite: props.editSuite!,
          task: props.editTask!,
          input: { version: version.value, task: input.task, fixtures: input.fixtures ?? [] },
        })
      : create.mutateAsync(input)
  ).catch(() => null);
  if (saved) await router.push({ name: 'catalog', query: { suite: saved.suite } });
}
</script>

<template>
  <Card class="mx-auto max-w-3xl">
    <CardHeader>
      <CardTitle>{{ isEdit ? 'Edit task' : 'New task' }}</CardTitle>
      <CardDescription v-if="isEdit">
        Changes are saved to <code>{{ filesIn || `tasks/${editSuite}/${editTask}` }}/</code> (<code>task.yaml</code> and
        <code>fixtures/</code>) and checked by the same rules as new tasks. Earlier runs keep their own copy of the
        task, so their results do not change; new runs use the edited task.
        <template v-if="borrowed">
          This suite borrows the task from another suite, so the change applies there too.</template
        >
      </CardDescription>
      <CardDescription v-else>
        A task is a prompt for the agent, the files it starts with, and the scorers that decide whether it passed. It is
        saved as YAML under <code>tasks/</code>, like the hand-written ones, and checked by the same rules.
      </CardDescription>
    </CardHeader>
    <CardContent v-if="isEdit && !editing.data.value" class="space-y-3">
      <p v-if="editing.isPending.value" class="text-sm text-muted-foreground">Loading the task…</p>
      <ProblemsAlert :error="editing.error.value" />
    </CardContent>
    <CardContent v-else class="space-y-6">
      <section v-if="!isEdit" aria-labelledby="draft-heading" class="space-y-3 rounded-md border bg-muted/40 p-4">
        <h2 id="draft-heading" class="flex items-center gap-2 text-sm font-medium">
          <Sparkles class="size-4" /> Draft with AI
        </h2>
        <p class="text-xs text-muted-foreground">
          Describe the task in your own words. A model drafts the prompt, scorers, judging rubric and starting files
          into the form below. Nothing is saved until you have reviewed it and clicked <strong>Create task</strong>.
        </p>
        <div class="space-y-2">
          <Label for="draft-message">What should the task test?</Label>
          <textarea
            id="draft-message"
            v-model="message"
            :class="textareaClass"
            rows="3"
            :maxlength="DRAFT_LIMITS.messageChars"
            placeholder="e.g. Give the agent a CSV of orders and ask for the total revenue per customer. Check the numbers, and that the answer explains how they were computed."
          />
        </div>
        <ModelPicker
          id="drafter"
          v-model:provider="drafterProvider"
          v-model:model="drafterModel"
          :providers="providers.data.value?.providers ?? []"
        />
        <div v-if="confirmReplace" role="alert" class="space-y-2 rounded-md border bg-card p-3 text-sm">
          <p>The form already has a task. A draft replaces it (the suite choice is kept).</p>
          <div class="flex gap-2">
            <Button type="button" size="sm" @click="runDraft">Replace with a draft</Button>
            <Button type="button" size="sm" variant="outline" @click="confirmReplace = false">Keep my task</Button>
          </div>
        </div>
        <div v-else class="flex flex-wrap items-center gap-3">
          <Button id="draft-button" type="button" :disabled="!canDraft" @click="requestDraft">
            <LoaderCircle v-if="drafting" class="animate-spin" /><Sparkles v-else />
            {{ drafting ? 'Drafting…' : 'Draft task' }}
          </Button>
          <span v-if="drafting" class="text-xs text-muted-foreground" aria-live="polite">
            This usually takes 10–60 seconds; the form is locked until then.
          </span>
        </div>
        <ProblemsAlert :error="draftTask.error.value" />
      </section>

      <Alert v-if="drafted" data-testid="draft-review">
        <Sparkles class="size-4" />
        <AlertTitle>AI draft from {{ drafted.model }}: review it before saving</AlertTitle>
        <AlertDescription class="space-y-2">
          <p>
            Check every expected answer and rubric: a wrong one fails correct agents in every experiment.
            {{ draftUsage }}.
          </p>
          <ul v-if="drafted.notes.length" class="list-disc pl-4">
            <li v-for="n in drafted.notes" :key="n">{{ n }}</li>
          </ul>
          <div v-if="drafted.problems.length">
            <p class="font-medium text-destructive">Still to fix before it can be saved:</p>
            <ul class="list-disc pl-4 text-destructive">
              <li v-for="p in drafted.problems" :key="p">{{ p }}</li>
            </ul>
          </div>
        </AlertDescription>
      </Alert>

      <div class="inline-flex rounded-md border p-0.5" role="group" aria-label="Edit as">
        <Button
          id="mode-form"
          type="button"
          size="sm"
          :variant="mode === 'form' ? 'secondary' : 'ghost'"
          :aria-pressed="mode === 'form'"
          :disabled="drafting"
          @click="showForm"
        >
          Form
        </Button>
        <Button
          id="mode-json"
          type="button"
          size="sm"
          :variant="mode === 'json' ? 'secondary' : 'ghost'"
          :aria-pressed="mode === 'json'"
          :disabled="drafting"
          @click="showJson"
        >
          JSON
        </Button>
      </div>

      <form class="space-y-6" @submit.prevent="submit">
        <fieldset :disabled="locked" class="min-w-0 space-y-6">
          <ProblemsAlert :error="isEdit ? update.error.value : create.error.value" />

          <section v-if="mode === 'json'" class="space-y-2">
            <div class="flex items-center justify-between">
              <!-- One span: Label is a flex row, which would put gaps around the <code>. -->
              <Label for="task-json"
                ><span v-if="isEdit">Task as JSON (the suite and slug are fixed while editing)</span
                ><span v-else>Task as JSON (the body of <code>POST /api/tasks</code>)</span></Label
              >
              <Button type="button" size="sm" variant="outline" @click="copyJson">
                <Check v-if="copied === 'yes'" /><Copy v-else />
                {{ copied === 'yes' ? 'Copied' : copied === 'failed' ? 'Copy failed: select the text' : 'Copy' }}
              </Button>
            </div>
            <textarea
              id="task-json"
              v-model="jsonText"
              :class="[textareaClass, 'font-mono text-xs']"
              rows="24"
              spellcheck="false"
              :aria-invalid="jsonProblems.length > 0"
            />
            <p class="text-xs text-muted-foreground">
              Paste a task or edit it here. It is checked by the same rules as the form and the YAML files; scorer
              fields the form does not show (such as <code>trim</code> or <code>inputMatches</code>) are kept.
            </p>
            <Alert v-if="jsonProblems.length" variant="destructive" data-testid="json-problems">
              <TriangleAlert class="size-4" />
              <AlertTitle>Fix the JSON first</AlertTitle>
              <AlertDescription>
                <ul class="list-disc pl-4">
                  <li v-for="p in jsonProblems" :key="p" class="whitespace-pre-wrap">{{ p }}</li>
                </ul>
              </AlertDescription>
            </Alert>
          </section>

          <template v-else>
            <section v-if="isEdit" class="space-y-1" data-testid="edit-location">
              <p class="text-sm font-medium">Suite</p>
              <p class="text-sm text-muted-foreground">
                {{ suiteLabel }} · folder <code>{{ editTask }}</code>. These stay as they are: to move or rename the
                folder, create a new task.
              </p>
            </section>
            <section v-else class="space-y-3">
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
                  The task is added at the end of the suite. Earlier runs keep their own copy of the suite, so their
                  results do not change; new runs include this task.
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

                <template v-else-if="s.type === 'command'">
                  <div class="space-y-1">
                    <Label :for="`scorer-${i}-run`">Command (runs in the workspace after the agent finishes)</Label>
                    <!-- A textarea: commands often span lines (heredoc tests), and an <input> drops line breaks. -->
                    <textarea
                      :id="`scorer-${i}-run`"
                      v-model="s.run"
                      :class="[textareaClass, 'font-mono text-xs']"
                      :rows="Math.min(12, Math.max(2, s.run.split('\n').length))"
                      placeholder="e.g. node --test"
                      spellcheck="false"
                    />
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
                      <input v-model="s.includeToolCalls" type="checkbox" class="size-4" /> Show the judge the tool
                      calls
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
          </template>

          <div
            v-if="reviewCommands.length"
            role="alert"
            data-testid="command-review"
            class="space-y-2 rounded-md border border-amber-500/60 bg-amber-500/10 p-3 text-sm"
          >
            <p class="flex items-center gap-2 font-medium">
              <TriangleAlert class="size-4" /> The AI draft runs these commands on this computer
            </p>
            <p class="text-xs text-muted-foreground">
              Command scorers run in the trial workspace, with your user's permissions, every time the task is scored.
              Read them before saving.
            </p>
            <pre
              v-for="(c, i) in reviewCommands"
              :key="i"
              class="max-h-48 overflow-auto rounded bg-muted p-2 font-mono text-xs whitespace-pre-wrap"
              >{{ c }}</pre>
            <label class="flex items-center gap-2">
              <input id="ack-commands" v-model="acknowledged" type="checkbox" class="size-4" /> I have read these
              commands
            </label>
          </div>
        </fieldset>

        <div class="flex gap-2">
          <Button type="submit" :disabled="!canSubmit || create.isPending.value || update.isPending.value || drafting">
            {{ isEdit ? 'Save changes' : 'Create task' }}
          </Button>
          <Button type="button" variant="outline" @click="router.back()">Cancel</Button>
        </div>
      </form>
    </CardContent>
  </Card>
</template>
