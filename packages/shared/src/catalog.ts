import { z } from 'zod';
import { AgentSettingsSchema, PROFILE_SCOPES, SafeName } from './runs.js';
import { ScorerListSchema, WorkspacePath } from './scorers.js';

/** Slugs come from file and folder names: lowercase letters, digits and hyphens. */
export const SlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and - only');

const unique = (values: string[]) => new Set(values).size === values.length;

/** configs/<slug>.yaml */
export const ConfigFileSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().default(''),
  provider: z.string().min(1),
  model: z.string().min(1),
  toolsets: z.array(SafeName).default([]),
  skills: z.array(SafeName).default([]),
  memory: z.boolean().default(false),
  settings: AgentSettingsSchema.default({}),
});

/**
 * tasks/<suite>/suite.yaml — `tasks` lists task folders in run order. With `from`, the task
 * folders are read from another suite's folder (tasks/<from>/), so a smaller suite can reuse
 * tasks without copying them.
 */
export const SuiteFileSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().default(''),
  from: SlugSchema.optional(),
  tasks: z.array(SlugSchema).min(1).refine(unique, 'task names must be unique'),
});

/** Where a task comes from, for tasks taken from a public benchmark. */
export const TaskSourceSchema = z.strictObject({
  benchmark: z.string().min(1),
  /** The item's id in the benchmark, e.g. "algebra/test/123". */
  id: z.string().min(1),
  // http(s) only: the catalog renders it as a link, and z.url() alone accepts javascript: URLs.
  url: z.url({ protocol: /^https?$/ }).optional(),
  license: z.string().min(1),
});

/** tasks/<suite>/<task>/task.yaml — files in the task's fixtures/ folder are copied into the workspace. */
export const TaskFileSchema = z.strictObject({
  name: z.string().min(1),
  prompt: z.string().min(1),
  timeoutSec: z.number().int().min(1).max(3600).default(180),
  /**
   * A difficulty label, e.g. "Level 3" or "interview". Benchmarks keep their own labels; the
   * report groups results by it, in suite order.
   */
  difficulty: z.string().min(1).max(40).optional(),
  source: TaskSourceSchema.optional(),
  tags: z.array(z.string()).default([]),
  scorers: ScorerListSchema,
});

/** experiments/<slug>.yaml, and the body of POST /api/experiments. The first config is the baseline. */
export const ExperimentFileSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().default(''),
  suite: SlugSchema,
  configs: z.array(SlugSchema).min(1).max(26).refine(unique, 'configs must be unique'),
  trialsPerTask: z.number().int().min(1).max(20).default(3),
  profileScope: z.enum(PROFILE_SCOPES).default('trial'),
  judge: z.strictObject({ provider: z.string().min(1), model: z.string().min(1) }).optional(),
});

export const CreateExperimentSchema = ExperimentFileSchema;

/**
 * Turns a display name into a slug for a file or folder name: "GPT 5 (no tools)" -> "gpt-5-no-tools".
 * Returns '' when nothing usable is left.
 */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // accents: "é" -> "e"
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

/** Body of POST /api/configs: a config file, plus an optional slug (otherwise taken from the name). */
export const CreateConfigSchema = ConfigFileSchema.extend({ slug: SlugSchema.optional() });

/** A fixture's path: folders separated by /, each a real name (no empty parts, no ".", no NUL). */
const FixturePath = WorkspacePath.refine(
  (p) => !p.includes('\\') && !p.includes('\0') && p.split('/').every((part) => part !== '' && part !== '.'),
  'use folder/file names separated by / (no empty parts, no ".", no backslashes)',
);
const FixtureInputSchema = z.object({ path: FixturePath, content: z.string() });
/**
 * A task's fixtures. Paths are compared ignoring case, since macOS and Windows file systems do,
 * and a file cannot also be a folder of another fixture.
 */
const FixtureListSchema = z
  .array(FixtureInputSchema)
  .max(50)
  .default([])
  .refine((list) => unique(list.map((f) => f.path.toLowerCase())), 'fixture paths must be unique (ignoring case)')
  .refine(
    (list) => !list.some((a) => list.some((b) => b.path.toLowerCase().startsWith(`${a.path.toLowerCase()}/`))),
    'a fixture path cannot also be a folder of another fixture',
  );

/**
 * Body of POST /api/tasks: a task file and its fixtures, added to an existing suite (`suite`) or
 * to a new one (`newSuite`). The task's slug is taken from its name unless given.
 */
export const CreateTaskSchema = z
  .strictObject({
    suite: SlugSchema.optional(),
    newSuite: z
      .strictObject({
        slug: SlugSchema.optional(),
        name: z.string().min(1),
        description: z.string().default(''),
      })
      .optional(),
    slug: SlugSchema.optional(),
    task: TaskFileSchema,
    fixtures: FixtureListSchema,
  })
  .refine((d) => (d.suite === undefined) !== (d.newSuite === undefined), {
    message: 'give either an existing suite or a new suite, not both',
    path: ['suite'],
  });

/**
 * Body of PUT /api/suites/:suite/tasks/:task: the whole task file and its fixtures, which replace
 * the ones on disk. `version` is the one GET returned; a task changed since then is not overwritten.
 * The suite and the task's slug (its folder) are fixed: they are in the URL.
 */
export const UpdateTaskSchema = z.strictObject({
  version: z.string().min(1),
  task: TaskFileSchema,
  fixtures: FixtureListSchema,
});

export type ConfigFile = z.output<typeof ConfigFileSchema>;
export type SuiteFile = z.output<typeof SuiteFileSchema>;
export type TaskFile = z.output<typeof TaskFileSchema>;
export type ExperimentFile = z.output<typeof ExperimentFileSchema>;
export type CreateExperimentInput = z.input<typeof CreateExperimentSchema>;
export type CreateConfigInput = z.input<typeof CreateConfigSchema>;
export type CreateTaskInput = z.input<typeof CreateTaskSchema>;
export type UpdateTaskInput = z.input<typeof UpdateTaskSchema>;

/** GET /api/suites/:suite/tasks/:task: a task as saved on disk, in the shape the task form loads. */
export interface TaskForEditing {
  suite: string;
  slug: string;
  task: TaskFile;
  fixtures: Array<{ path: string; content: string }>;
  /** Changes whenever task.yaml or a fixture changes on disk. */
  version: string;
  /** The folder holding the files, e.g. tasks/demo/one: another suite's when this suite uses `from`. */
  filesIn: string;
}
