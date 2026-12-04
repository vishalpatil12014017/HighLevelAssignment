import { z } from 'zod';
import { AgentSettingsSchema, PROFILE_SCOPES, SafeName } from './runs.js';
import { ScorerListSchema } from './scorers.js';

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

/** tasks/<suite>/suite.yaml — `tasks` lists task folders in run order. */
export const SuiteFileSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().default(''),
  tasks: z.array(SlugSchema).min(1).refine(unique, 'task names must be unique'),
});

/** tasks/<suite>/<task>/task.yaml — files in the task's fixtures/ folder are copied into the workspace. */
export const TaskFileSchema = z.strictObject({
  name: z.string().min(1),
  prompt: z.string().min(1),
  timeoutSec: z.number().int().min(1).max(3600).default(180),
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

export type ConfigFile = z.output<typeof ConfigFileSchema>;
export type SuiteFile = z.output<typeof SuiteFileSchema>;
export type TaskFile = z.output<typeof TaskFileSchema>;
export type ExperimentFile = z.output<typeof ExperimentFileSchema>;
export type CreateExperimentInput = z.input<typeof CreateExperimentSchema>;
