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
export const RUN_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled'] as const;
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
});

/**
 * Trial statuses a finished run may re-queue: failures of the infrastructure, not of the agent.
 * Never `passed` or `failed`: re-rolling real results until they pass would bias the pass rate.
 * Never `invalid`: a retry would hide that the agent read the evaluation's own files.
 */
export const RETRYABLE_TRIAL_STATUSES = ['error', 'timeout', 'cancelled'] as const;

/** Body of POST /runs/:id/retry. Empty body = every error, timeout and cancelled trial. */
export const RetryRunSchema = z
  .object({
    statuses: z
      .array(z.enum(RETRYABLE_TRIAL_STATUSES))
      .min(1)
      .default([...RETRYABLE_TRIAL_STATUSES]),
    /** Only these trials (each must be in the run and have one of `statuses`). */
    trialIds: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict();

export type FixtureFile = z.output<typeof FixtureFileSchema>;
export type ModelPrice = z.output<typeof ModelPriceSchema>;
export type AgentSettings = z.output<typeof AgentSettingsSchema>;
export type SnapshotTask = z.output<typeof SnapshotTaskSchema>;
export type SnapshotConfig = z.output<typeof SnapshotConfigSchema>;
export type RunSnapshot = z.output<typeof RunSnapshotSchema>;
export type RetryRunInput = z.input<typeof RetryRunSchema>;
