import { z } from 'zod';
import { ScorerListSchema, WorkspacePath } from './scorers.js';

/** `invalid`: the agent accessed the evaluation's own files (e.g. a task's expected answer) — excluded from results. */
export const TRIAL_STATUSES = [
  'queued',
  'running',
  'passed',
  'failed',
  'error',
  'timeout',
  'invalid',
  'cancelled',
] as const;
/** `budget_exceeded`: the run's cost cap was reached, so some trials were never started. */
export const RUN_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled', 'budget_exceeded'] as const;
export const PROFILE_SCOPES = ['trial', 'sequence'] as const;
export type TrialStatus = (typeof TRIAL_STATUSES)[number];
export type RunStatus = (typeof RUN_STATUSES)[number];
export type ProfileScope = (typeof PROFILE_SCOPES)[number];

/** Names used as directory names or CLI arguments: no paths, no spaces. */
export const SafeName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'letters, digits, - and _ only');

/** A file placed in the trial workspace before the agent starts. */
export const FixtureFileSchema = z.object({ path: WorkspacePath, content: z.string() });

/** Extra Hermes settings an agent configuration may set. */
export const AgentSettingsSchema = z.object({
  maxTurns: z.number().int().min(1).optional(),
  reasoning: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']).optional(),
});

export const SnapshotTaskSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  position: z.number().int(),
  prompt: z.string().min(1),
  timeoutSec: z.number().int().min(1),
  /** Optional: missing in runs from before difficulty labels existed. */
  difficulty: z.string().nullable().optional(),
  fixtures: z.array(FixtureFileSchema),
  scorers: ScorerListSchema,
});

/** USD per 1M tokens. */
export const ModelPriceSchema = z.object({
  input: z.number().nonnegative(),
  output: z.number().nonnegative(),
  cacheRead: z.number().nonnegative(),
  cacheWrite: z.number().nonnegative(),
});

export const SnapshotConfigSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  label: z.string(),
  provider: z.string(),
  model: z.string().min(1),
  toolsets: z.array(SafeName),
  skills: z.array(SafeName),
  memoryEnabled: z.boolean(),
  settings: AgentSettingsSchema,
  /** Price looked up when the run started; null when unknown. Missing in runs from before this field. */
  price: ModelPriceSchema.nullable().optional(),
});

/** A spending limit in US dollars: positive and finite. */
const Usd = z.number().positive().finite();

/** Optional limits for one run (D71). */
export const RunBudgetSchema = z.strictObject({
  /** Once agent + judge spend reaches this, no new trial starts; trials already running finish. */
  maxCostUsd: Usd,
});

/** Body of POST /api/experiments/:id/runs. Empty means no cap. */
export const StartRunSchema = z.strictObject({ maxCostUsd: Usd.optional() });

/** Everything a run needs, frozen when the run starts (D17). */
export const RunSnapshotSchema = z.object({
  experiment: z.object({
    id: z.string(),
    name: z.string(),
    trialsPerTask: z.number().int().min(1),
    profileScope: z.enum(PROFILE_SCOPES),
    judge: z.object({ provider: z.string(), model: z.string(), price: ModelPriceSchema.nullable().optional() }),
  }),
  tasks: z.array(SnapshotTaskSchema).min(1),
  configs: z.array(SnapshotConfigSchema).min(1),
  /** Missing in runs without a cap, including every run from before caps existed. */
  budget: RunBudgetSchema.optional(),
});

export type FixtureFile = z.output<typeof FixtureFileSchema>;
export type ModelPrice = z.output<typeof ModelPriceSchema>;
export type AgentSettings = z.output<typeof AgentSettingsSchema>;
export type SnapshotTask = z.output<typeof SnapshotTaskSchema>;
export type SnapshotConfig = z.output<typeof SnapshotConfigSchema>;
export type RunSnapshot = z.output<typeof RunSnapshotSchema>;
export type RunBudget = z.output<typeof RunBudgetSchema>;
export type StartRunInput = z.input<typeof StartRunSchema>;
