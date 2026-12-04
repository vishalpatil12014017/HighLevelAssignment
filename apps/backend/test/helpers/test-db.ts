import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const MIGRATIONS = path.resolve(import.meta.dirname, '../../prisma/migrations');

/** Creates a SQLite file in `dir` with every migration applied; returns its DATABASE_URL. */
export function createTestDatabase(dir: string): string {
  const file = path.join(dir, 'test.db');
  const db = new Database(file);
  for (const name of readdirSync(MIGRATIONS)
    .filter((n) => /^\d+_/.test(n))
    .sort()) {
    db.exec(readFileSync(path.join(MIGRATIONS, name, 'migration.sql'), 'utf8'));
  }
  db.close();
  return `file:${file}`;
}
