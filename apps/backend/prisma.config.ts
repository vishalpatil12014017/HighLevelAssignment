import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

const defaultDb = path.resolve(import.meta.dirname, '../../.data/evals.db');
mkdirSync(path.dirname(defaultDb), { recursive: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? `file:${defaultDb}` },
});
