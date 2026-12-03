import path from 'node:path';
import { z } from 'zod';
import { PROVIDER_NAMES, type ProviderName } from '../providers/providers.js';
import { REPO_ROOT } from './paths.js';

/** Empty values (e.g. `KEY=` copied from .env.example) count as "not set". */
const OptionalSecret = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined));

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().startsWith('file:').optional(),
  JUDGE_PROVIDER: z.enum(PROVIDER_NAMES).default('anthropic'),
  JUDGE_MODEL: z.string().min(1).default('claude-sonnet-5-5'),
  ANTHROPIC_API_KEY: OptionalSecret,
  OPENROUTER_API_KEY: OptionalSecret,
  OPENAI_API_KEY: OptionalSecret,
});

/** Validated settings, read once at startup. Invalid values stop the app with a clear message. */
export class AppConfig {
  readonly port: number;
  readonly databaseUrl: string;
  /** Default judge; an experiment may override it. */
  readonly judge: { provider: ProviderName; model: string };
  readonly #keys: Record<ProviderName, string | undefined>;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const parsed = EnvSchema.safeParse(env);
    if (!parsed.success) {
      throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
    }
    const e = parsed.data;
    this.port = e.PORT;
    this.databaseUrl = e.DATABASE_URL ?? `file:${path.join(REPO_ROOT, '.data', 'evals.db')}`;
    this.judge = { provider: e.JUDGE_PROVIDER, model: e.JUDGE_MODEL };
    this.#keys = {
      anthropic: e.ANTHROPIC_API_KEY,
      openrouter: e.OPENROUTER_API_KEY,
      openai: e.OPENAI_API_KEY,
    };
  }

  /** API key for a provider, or undefined when it is not configured. */
  apiKey(provider: ProviderName): string | undefined {
    return this.#keys[provider];
  }
}
