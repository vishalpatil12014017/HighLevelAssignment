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

/** Longest system prompt accepted: it is sent with every model call of every trial. */
export const MAX_SYSTEM_PROMPT_CHARS = 20_000;

/**
 * Characters a Hermes profile cannot carry: DEL and the C1 controls (YAML reads U+0085 as a line
 * break and refuses the rest), the noncharacters U+FFFE/U+FFFF, and lone surrogate halves, which
 * cannot be encoded as UTF-8 for the API.
 */
const UNPRINTABLE = /[\u007F-\u009F\uFFFE\uFFFF]|\p{Cs}/u;

/** Text that is written into a Hermes profile (model name, system prompt). */
export const ProfileText = z.string().refine((s) => !UNPRINTABLE.test(s), 'contains a control or invalid character');

/**
 * Extra Hermes settings an agent configuration may set. Strict, so a misspelt setting
 * (`system_prompt`, `max_turns`) is an error instead of a setting that silently does nothing.
 */
export const AgentSettingsSchema = z.strictObject({
  maxTurns: z.number().int().min(1).optional(),
  reasoning: z.enum(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']).optional(),
  /**
   * Instructions added to Hermes's own system prompt on every model call (Hermes config
   * `agent.system_prompt`), e.g. to compare prompt v1 and v2 on the same model. Trimmed;
   * leave it out for none. It is stored in the catalog and every run snapshot, so it must not
   * hold secrets.
   */
  systemPrompt: z
    .string()
    .trim()
    .min(1, 'leave it out instead of empty')
    .max(MAX_SYSTEM_PROMPT_CHARS)
    .pipe(ProfileText)
    // Hermes expands ${VAR} in config values from the profile's .env, which holds the API key.
    .refine((s) => !s.includes('${'), '"${" is not allowed: Hermes would replace ${NAME} with an environment variable')
    .optional(),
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

export type FixtureFile = z.output<typeof FixtureFileSchema>;
export type ModelPrice = z.output<typeof ModelPriceSchema>;
export type AgentSettings = z.output<typeof AgentSettingsSchema>;
export type SnapshotTask = z.output<typeof SnapshotTaskSchema>;
export type SnapshotConfig = z.output<typeof SnapshotConfigSchema>;
export type RunSnapshot = z.output<typeof RunSnapshotSchema>;
