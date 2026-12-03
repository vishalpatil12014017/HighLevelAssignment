import path from 'node:path';
import { z } from 'zod';
import { REPO_ROOT } from './paths.js';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().startsWith('file:').optional(),
});

/** Validated settings, read once at startup. Invalid values stop the app with a clear message. */
export class AppConfig {
  readonly port: number;
  readonly databaseUrl: string;

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const parsed = EnvSchema.safeParse(env);
    if (!parsed.success) {
      throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
    }
    this.port = parsed.data.PORT;
    this.databaseUrl =
      parsed.data.DATABASE_URL ?? `file:${path.join(REPO_ROOT, '.data', 'evals.db')}`;
  }
}
