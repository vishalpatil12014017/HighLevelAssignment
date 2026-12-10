import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { PROVIDER_NAMES, PROVIDERS, type ProviderName } from '../providers/providers.js';
import { REPO_ROOT } from './paths.js';

/** Empty values (e.g. `KEY=` copied from .env.example) count as "not set". */
const OptionalSecret = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const Flag = z
  .enum(['0', '1', 'true', 'false'])
  .optional()
  .transform((v) => v === '1' || v === 'true');

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Loopback only by default: the UI can create tasks whose command scorers run on this machine.
  HOST: z.string().min(1).default('127.0.0.1'),
  DATABASE_URL: z.string().startsWith('file:').optional(),
  JUDGE_PROVIDER: z.enum(PROVIDER_NAMES).default('anthropic'),
  JUDGE_MODEL: z.string().min(1).default('claude-sonnet-5-5'),
  ANTHROPIC_API_KEY: OptionalSecret,
  OPENROUTER_API_KEY: OptionalSecret,
  OPENAI_API_KEY: OptionalSecret,
  // Any OpenAI-compatible endpoint (Ollama, vLLM, LM Studio, Groq, Together, ...). The key is optional.
  CUSTOM_BASE_URL: OptionalSecret.pipe(z.url({ protocol: /^https?$/ }).optional()),
  CUSTOM_API_KEY: OptionalSecret,
  HERMES_BIN: z.string().min(1).optional(),
  HERMES_ROOT: z.string().min(1).optional(),
  TRIAL_FILES_DIR: z.string().min(1).optional(),
  SKILLS_DIR: z.string().min(1).optional(),
  RUNNER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(3),
  TRIAL_KILL_GRACE_SEC: z.coerce.number().int().min(0).max(600).default(30),
  // Extra attempts for a trial that crashed or exited without a result (0 = never retry).
  TRIAL_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(0),
  // First backoff delay; it doubles each retry (capped at 30 s) with jitter.
  TRIAL_RETRY_BASE_MS: z.coerce.number().int().min(0).max(60_000).default(2000),
  KEEP_TRIAL_FILES: Flag,
  SERVE_UI: Flag,
  CATALOG_DIR: z.string().min(1).optional(),
  CATALOG_SYNC_ON_START: z
    .enum(['0', '1', 'true', 'false'])
    .optional()
    .transform((v) => v === undefined || v === '1' || v === 'true'),
});

export interface RunnerSettings {
  /** The `hermes` launcher. */
  hermesBin: string;
  /** Eval data root: shared runtime + one profile per trial (separate from ~/.hermes). */
  hermesRoot: string;
  /** Where trial workspaces are created (outside the repository, D13). */
  trialFilesDir: string;
  /** Custom skills that agent configurations can enable. */
  skillsDir: string;
  concurrency: number;
  /** Extra seconds after a task's timeout before the trial is killed. */
  killGraceSec: number;
  keepTrialFiles: boolean;
  /** Extra attempts for a trial that failed for a transient reason (crash, no result). */
  maxRetries: number;
  /** First retry delay in ms; doubles each attempt. */
  retryBaseMs: number;
}

/** Validated settings, read once at startup. Invalid values stop the app with a clear message. */
export interface ProviderStatus {
  available: boolean;
  /** Why it is not available, e.g. "Set OPENAI_API_KEY in .env". */
  reason: string | null;
}

export class AppConfig {
  readonly port: number;
  readonly host: string;
  readonly databaseUrl: string;
  /** Default judge; an experiment may override it. */
  readonly judge: { provider: ProviderName; model: string };
  readonly runner: RunnerSettings;
  /** Where tasks/, configs/ and experiments/ live, and whether to import them at startup. */
  readonly catalog: { dir: string; syncOnStart: boolean };
  /** When set (by `npm start`), the backend also serves the built web app from this folder. */
  readonly uiDir: string | null;
  readonly #keys: Record<ProviderName, string | undefined>;
  readonly #customBaseUrl: string | undefined;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const parsed = EnvSchema.safeParse(env);
    if (!parsed.success) {
      throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
    }
    const e = parsed.data;
    this.port = e.PORT;
    this.host = e.HOST;
    this.databaseUrl = e.DATABASE_URL ?? `file:${path.join(REPO_ROOT, '.data', 'evals.db')}`;
    this.judge = { provider: e.JUDGE_PROVIDER, model: e.JUDGE_MODEL };
    this.runner = {
      hermesBin: e.HERMES_BIN ?? path.join(homedir(), '.local', 'bin', 'hermes'),
      // Outside the repository on purpose: agents can see their own HERMES_HOME, and a path inside
      // the repo led one straight to the task files with the expected answers (Step 10 finding).
      hermesRoot: path.resolve(e.HERMES_ROOT ?? path.join(homedir(), '.agent-evals', 'hermes-root')),
      trialFilesDir: path.resolve(e.TRIAL_FILES_DIR ?? path.join(tmpdir(), 'agent-evals')),
      skillsDir: path.resolve(e.SKILLS_DIR ?? path.join(REPO_ROOT, 'skills')),
      concurrency: e.RUNNER_CONCURRENCY,
      killGraceSec: e.TRIAL_KILL_GRACE_SEC,
      keepTrialFiles: e.KEEP_TRIAL_FILES,
      maxRetries: e.TRIAL_MAX_RETRIES,
      retryBaseMs: e.TRIAL_RETRY_BASE_MS,
    };
    this.uiDir = e.SERVE_UI ? path.join(REPO_ROOT, 'apps', 'frontend', 'dist') : null;
    this.catalog = {
      dir: path.resolve(e.CATALOG_DIR ?? REPO_ROOT),
      syncOnStart: e.CATALOG_SYNC_ON_START,
    };
    this.#keys = {
      anthropic: e.ANTHROPIC_API_KEY,
      openrouter: e.OPENROUTER_API_KEY,
      openai: e.OPENAI_API_KEY,
      custom: e.CUSTOM_API_KEY,
    };
    this.#customBaseUrl = e.CUSTOM_BASE_URL?.replace(/\/+$/, '');
  }

  /** API key for a provider, or undefined when it is not configured. */
  apiKey(provider: ProviderName): string | undefined {
    return this.#keys[provider];
  }

  /** API address of a provider; the custom endpoint's comes from CUSTOM_BASE_URL. */
  baseUrl(provider: ProviderName): string | undefined {
    return PROVIDERS[provider].baseUrl ?? this.#customBaseUrl;
  }

  /** A provider can be used when its key is set (or, for the custom endpoint, its address). */
  providerStatus(provider: ProviderName): ProviderStatus {
    const spec = PROVIDERS[provider];
    if (!this.baseUrl(provider)) return { available: false, reason: 'Set CUSTOM_BASE_URL in .env' };
    if (spec.keyRequired && !this.apiKey(provider)) return { available: false, reason: `Set ${spec.keyEnv} in .env` };
    return { available: true, reason: null };
  }
}
