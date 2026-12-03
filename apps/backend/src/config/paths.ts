import { existsSync } from 'node:fs';
import path from 'node:path';

/** Repository root: src/config (or dist/config) -> apps/backend -> repo. */
export const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** Load the repository's .env into process.env, if present. Existing variables win. */
export function loadRootEnv(): void {
  const file = path.join(REPO_ROOT, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}
