import { CreateTaskSchema, type CreateTaskInput, type ScorerDefinitionInput } from '@evals/shared';
import { computed, ref } from 'vue';
import { fromScorer, newScorerDraft, splitList, toScorer, type ScorerDraft } from './scorer-form';

export const NEW_SUITE = '__new__';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The New task form's state. The form, JSON mode and AI drafts all go through `toInput` and
 * `load`, so a task looks the same whichever way it was written.
 */
export function useTaskForm(initialSuite = '') {
  const suite = ref(initialSuite);
  const suiteName = ref('');
  const suiteDescription = ref('');
  const name = ref('');
  const prompt = ref('');
  const timeoutSec = ref(180);
  const tags = ref('');
  const difficulty = ref('');
  const fixtures = ref<Array<{ path: string; content: string }>>([]);
  const scorers = ref<ScorerDraft[]>([newScorerDraft()]);
  /** Fields the form does not show (task slug, suite slug, task source); kept for the round trip. */
  const hidden = ref<{ slug?: string; suiteSlug?: string; source?: unknown; tags?: { text: string; list: string[] } }>(
    {},
  );

  const isNewSuite = computed(() => suite.value === NEW_SUITE);
  const fixturePaths = computed(() => fixtures.value.map((f) => f.path.trim()).filter(Boolean));
  /** True while nothing has been typed into the task itself (the suite choice does not count). */
  const isEmpty = computed(
    () =>
      !name.value.trim() &&
      !prompt.value.trim() &&
      !tags.value.trim() &&
      !difficulty.value.trim() &&
      Number(timeoutSec.value) === 180 &&
      fixtures.value.length === 0 &&
      scorers.value.every((s) => JSON.stringify(s) === JSON.stringify(newScorerDraft(s.type))),
  );

  /** The body of POST /api/tasks. */
  function toInput(): CreateTaskInput {
    const { slug, suiteSlug, source } = hidden.value;
    return {
      ...(isNewSuite.value
        ? {
            newSuite: {
              ...(suiteSlug ? { slug: suiteSlug } : {}),
              name: suiteName.value.trim(),
              description: suiteDescription.value.trim(),
            },
          }
        : { suite: suite.value }),
      ...(slug ? { slug } : {}),
      task: {
        name: name.value.trim(),
        prompt: prompt.value,
        timeoutSec: Number(timeoutSec.value),
        ...(difficulty.value.trim() ? { difficulty: difficulty.value.trim() } : {}),
        ...(source !== undefined ? { source: source as CreateTaskInput['task']['source'] } : {}),
        // Loaded tags are kept as they were while the text is unchanged (a tag may contain a comma).
        tags: hidden.value.tags?.text === tags.value ? hidden.value.tags.list : splitList(tags.value),
        // Drop reference files whose fixture was removed after they were ticked.
        scorers: scorers.value.map((s) =>
          toScorer({ ...s, referenceFiles: s.referenceFiles.filter((p) => fixturePaths.value.includes(p)) }),
        ),
      },
      fixtures: fixtures.value.map((f) => ({ path: f.path.trim(), content: f.content })),
    };
  }

  /**
   * Fills the form from a (possibly partial) POST /api/tasks body. Without `suite` or `newSuite`
   * the current suite choice is kept, so an AI draft lands in the suite already picked.
   */
  function load(input: Record<string, unknown>): void {
    if (isObject(input.newSuite)) {
      suite.value = NEW_SUITE;
      suiteName.value = text(input.newSuite.name);
      suiteDescription.value = text(input.newSuite.description);
    } else if (typeof input.suite === 'string') {
      suite.value = input.suite;
    }
    const task = isObject(input.task) ? input.task : {};
    name.value = text(task.name);
    prompt.value = text(task.prompt);
    timeoutSec.value = typeof task.timeoutSec === 'number' ? task.timeoutSec : 180;
    difficulty.value = text(task.difficulty);
    tags.value = Array.isArray(task.tags) ? task.tags.map(String).join(', ') : '';
    const list = Array.isArray(task.scorers) ? task.scorers.filter(isObject) : [];
    scorers.value = list.length ? list.map(fromScorer) : [newScorerDraft()];
    fixtures.value = Array.isArray(input.fixtures)
      ? input.fixtures.filter(isObject).map((f) => ({ path: text(f.path), content: text(f.content) }))
      : [];
    hidden.value = {
      ...(typeof input.slug === 'string' ? { slug: input.slug } : {}),
      ...(isObject(input.newSuite) && typeof input.newSuite.slug === 'string'
        ? { suiteSlug: input.newSuite.slug }
        : {}),
      ...(task.source !== undefined ? { source: task.source } : {}),
      ...(Array.isArray(task.tags) ? { tags: { text: tags.value, list: task.tags.map(String) } } : {}),
    };
  }

  return {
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
    isEmpty,
    toInput,
    load,
  };
}

export type JsonCheck = { ok: true; value: Record<string, unknown> } | { ok: false; problems: string[] };

/** Parses and validates the JSON mode text by the same rules as the backend. */
export function checkTaskJson(source: string): JsonCheck {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (err) {
    return { ok: false, problems: [`Not valid JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (!isObject(value)) return { ok: false, problems: ['The JSON must be an object like { "suite": …, "task": … }'] };
  const parsed = CreateTaskSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)),
    };
  }
  return { ok: true, value };
}

/** The shell commands a task would run on this machine (its command scorers). */
export function commandsOf(scorers: ScorerDefinitionInput[] | unknown): string[] {
  if (!Array.isArray(scorers)) return [];
  return scorers
    .filter(
      (s): s is { type: 'command'; run: string } => isObject(s) && s.type === 'command' && typeof s.run === 'string',
    )
    .map((s) => s.run);
}
