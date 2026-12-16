import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  ConfigFileSchema,
  ExperimentFileSchema,
  SlugSchema,
  SuiteFileSchema,
  TaskFileSchema,
  type ConfigFile,
  type ExperimentFile,
  type FixtureFile,
  type TaskFile,
} from '@evals/shared';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

const MAX_FIXTURE_BYTES = 1_000_000;
/** Files in fixtures/ that are never part of a task (left by the OS). */
export const IGNORED_FILES = new Set(['.DS_Store']);

export interface CatalogError {
  file: string;
  message: string;
}
export interface CatalogConfig extends ConfigFile {
  slug: string;
  sourceHash: string;
}
export interface CatalogTask extends TaskFile {
  slug: string;
  position: number;
  fixtures: FixtureFile[];
  sourceHash: string;
}
export interface CatalogSuite {
  slug: string;
  name: string;
  description: string;
  tasks: CatalogTask[];
  sourceHash: string;
}
export interface CatalogExperiment extends ExperimentFile {
  slug: string;
  sourceHash: string;
}
export interface Catalog {
  configs: CatalogConfig[];
  suites: CatalogSuite[];
  experiments: CatalogExperiment[];
  errors: CatalogError[];
}

/**
 * Reads the YAML catalog under `root`:
 *   configs/<slug>.yaml
 *   tasks/<suite>/suite.yaml, tasks/<suite>/<task>/task.yaml, tasks/<suite>/<task>/fixtures/**
 *   experiments/<slug>.yaml
 * Invalid files are reported in `errors` and skipped; everything valid is returned.
 */
export async function loadCatalog(root: string): Promise<Catalog> {
  const errors: CatalogError[] = [];
  const rel = (p: string): string => path.relative(root, p) || '.';

  async function readYaml<S extends z.ZodType>(file: string, schema: S): Promise<z.output<S> | null> {
    let raw: unknown;
    try {
      raw = parseYaml(await readFile(file, 'utf8'));
    } catch (err) {
      errors.push({ file: rel(file), message: describe(err) });
      return null;
    }
    const parsed = schema.safeParse(raw ?? {});
    if (!parsed.success) {
      errors.push({ file: rel(file), message: z.prettifyError(parsed.error) });
      return null;
    }
    return parsed.data;
  }

  function slugOf(location: string, name: string): string | null {
    const parsed = SlugSchema.safeParse(name);
    if (parsed.success) return parsed.data;
    errors.push({
      file: rel(location),
      message: `"${name}" is not a valid name (lowercase letters, digits and - only)`,
    });
    return null;
  }

  const configs: CatalogConfig[] = [];
  for (const file of await yamlFiles(path.join(root, 'configs'))) {
    const slug = slugOf(file, path.basename(file).replace(/\.ya?ml$/, ''));
    const data = await readYaml(file, ConfigFileSchema);
    if (slug && data) configs.push({ ...data, slug, sourceHash: hash(data) });
  }

  const suites: CatalogSuite[] = [];
  for (const suiteDir of await subdirectories(path.join(root, 'tasks'))) {
    const slug = slugOf(suiteDir, path.basename(suiteDir));
    const suite = await readYaml(path.join(suiteDir, 'suite.yaml'), SuiteFileSchema);
    if (!slug || !suite) continue;
    // `from`: the task folders live in another suite's folder.
    const tasksDir = suite.from ? path.join(root, 'tasks', suite.from) : suiteDir;
    if (suite.from && !(await isDirectory(tasksDir))) {
      errors.push({
        file: rel(path.join(suiteDir, 'suite.yaml')),
        message: `from: no suite folder tasks/${suite.from}`,
      });
      continue;
    }
    const tasks: CatalogTask[] = [];
    for (const [position, taskSlug] of suite.tasks.entries()) {
      const taskDir = path.join(tasksDir, taskSlug);
      const data = await readYaml(path.join(taskDir, 'task.yaml'), TaskFileSchema);
      if (!data) continue;
      const fixtures = await readFixtures(path.join(taskDir, 'fixtures'), errors, rel);
      const missing = data.scorers
        .flatMap((s) => (s.type === 'llm_judge' ? s.referenceFiles : []))
        .filter((file) => !fixtures.some((f) => f.path === file));
      if (missing.length > 0) {
        errors.push({
          file: rel(path.join(taskDir, 'task.yaml')),
          message: `referenceFiles not found in fixtures/: ${missing.join(', ')}`,
        });
        continue;
      }
      tasks.push({ ...data, slug: taskSlug, position, fixtures, sourceHash: hash({ data, fixtures, position }) });
    }
    suites.push({
      slug,
      name: suite.name,
      description: suite.description,
      tasks,
      sourceHash: hash({ name: suite.name, description: suite.description, tasks: tasks.map((t) => t.sourceHash) }),
    });
  }

  const suiteSlugs = new Set(suites.map((s) => s.slug));
  const configSlugs = new Set(configs.map((c) => c.slug));
  const experiments: CatalogExperiment[] = [];
  for (const file of await yamlFiles(path.join(root, 'experiments'))) {
    const slug = slugOf(file, path.basename(file).replace(/\.ya?ml$/, ''));
    const data = await readYaml(file, ExperimentFileSchema);
    if (!slug || !data) continue;
    const missing = [
      ...(suiteSlugs.has(data.suite) ? [] : [`suite "${data.suite}"`]),
      ...data.configs.filter((c) => !configSlugs.has(c)).map((c) => `config "${c}"`),
    ];
    if (missing.length > 0) {
      errors.push({ file: rel(file), message: `refers to unknown ${missing.join(', ')}` });
      continue;
    }
    experiments.push({ ...data, slug, sourceHash: hash(data) });
  }

  return { configs, suites, experiments, errors };
}

async function readFixtures(dir: string, errors: CatalogError[], rel: (p: string) => string): Promise<FixtureFile[]> {
  const fixtures: FixtureFile[] = [];
  async function walk(current: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return; // no fixtures folder
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (IGNORED_FILES.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        if ((await stat(full)).size > MAX_FIXTURE_BYTES) {
          errors.push({ file: rel(full), message: 'fixture files must be at most 1 MB' });
          continue;
        }
        fixtures.push({
          path: path.relative(dir, full).split(path.sep).join('/'),
          content: await readFile(full, 'utf8'),
        });
      }
    }
  }
  await walk(dir);
  return fixtures;
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

async function yamlFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir))
      .filter((n) => /\.ya?ml$/.test(n))
      .sort()
      .map((n) => path.join(dir, n));
  } catch {
    return [];
  }
}

async function subdirectories(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => path.join(dir, e.name))
      .sort();
  } catch {
    return [];
  }
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
}

function describe(err: unknown): string {
  if ((err as NodeJS.ErrnoException).code === 'ENOENT') return 'file not found';
  return err instanceof Error ? err.message : String(err);
}
