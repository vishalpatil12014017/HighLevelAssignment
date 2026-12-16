import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CreateConfigSchema,
  CreateTaskSchema,
  slugify,
  SlugSchema,
  SuiteFileSchema,
  TaskFileSchema,
  type TaskFile,
  type TaskForEditing,
  UpdateTaskSchema,
} from '@evals/shared';
import { isMap, isScalar, isSeq, parse as parseYaml, parseDocument, stringify } from 'yaml';
import type { z } from 'zod';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isProviderName, PROVIDER_NAMES } from '../providers/providers.js';
import { IGNORED_FILES } from './catalog-loader.js';
import { CatalogService } from './catalog.service.js';

const MAX_FIXTURE_BYTES = 1_000_000;
const HEADER = '# Created in the web app. Edit freely; changes are picked up by "Re-sync from YAML".\n';

type CreateConfig = z.output<typeof CreateConfigSchema>;
type CreateTask = z.output<typeof CreateTaskSchema>;
type UpdateTask = z.output<typeof UpdateTaskSchema>;

/** A task's files as they are on disk: task.yaml's text and each fixture's bytes. */
interface TaskOnDisk {
  suite: string;
  slug: string;
  dir: string;
  yaml: string;
  fixtures: Map<string, Buffer>;
  version: string;
}

/**
 * Adds configs and tasks from the web app by writing YAML files into the catalog and syncing (D58).
 * The YAML catalog stays the single source of truth: what the app creates can be read, edited,
 * reviewed and committed like any hand-written file. Writes are serialized, and anything the
 * sync rejects is rolled back, so a failed request leaves no half-written files behind.
 */
@Injectable()
export class CatalogWriter {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly config: AppConfig,
    private readonly catalog: CatalogService,
    private readonly prisma: PrismaService,
  ) {}

  createConfig(input: CreateConfig) {
    return this.serial(async () => {
      const { slug: given, ...data } = input;
      const slug = given ?? slugFrom(data.name, 'config');
      const problems = [
        ...(isProviderName(data.provider)
          ? []
          : [`unknown provider "${data.provider}" (known: ${PROVIDER_NAMES.join(', ')})`]),
        ...data.skills
          .filter((s) => !existsSync(path.join(this.config.runner.skillsDir, s, 'SKILL.md')))
          .map((s) => `skill "${s}" not found (expected skills/${s}/SKILL.md)`),
      ];
      if (problems.length > 0) throw new BadRequestException({ message: 'Invalid configuration', problems });

      const dir = path.join(this.config.catalog.dir, 'configs');
      const file = path.join(dir, `${slug}.yaml`);
      if (existsSync(file) || existsSync(path.join(dir, `${slug}.yml`))) {
        throw new ConflictException(`A configuration named "${slug}" already exists`);
      }
      await mkdir(dir, { recursive: true });
      await writeFile(file, HEADER + stringify(data));
      await this.syncOrRollback([path.relative(this.config.catalog.dir, file)], () => rm(file, { force: true }));

      const created = await this.prisma.agentConfig.findUniqueOrThrow({ where: { slug } });
      const { sourceHash: _h, archived: _a, ...view } = created;
      return view;
    });
  }

  createTask(input: CreateTask) {
    return this.serial(async () => {
      const tasksDir = path.join(this.config.catalog.dir, 'tasks');
      const suiteSlug = input.suite ?? slugFrom(input.newSuite!.name, 'suite', input.newSuite!.slug);
      const suiteDir = path.join(tasksDir, suiteSlug);
      const suiteFile = path.join(suiteDir, 'suite.yaml');
      const taskSlug = input.slug ?? slugFrom(input.task.name, 'task');
      const taskDir = path.join(suiteDir, taskSlug);

      let original: string | null = null;
      if (input.suite) {
        if (!existsSync(suiteFile)) throw new NotFoundException(`Suite "${suiteSlug}" not found`);
        original = await readFile(suiteFile, 'utf8');
      } else if (existsSync(suiteDir)) {
        throw new ConflictException(`A suite named "${suiteSlug}" already exists`);
      }

      const suiteDoc = original === null ? null : parseDocument(original);
      const from = suiteDoc?.get('from');
      if (typeof from === 'string') {
        throw new BadRequestException(
          `Suite "${suiteSlug}" takes its tasks from "${from}": add the task to "${from}", then list it in tasks/${suiteSlug}/suite.yaml`,
        );
      }
      const listed = suiteDoc?.get('tasks');
      if (suiteDoc && !isSeq(listed)) {
        throw new BadRequestException(`tasks/${suiteSlug}/suite.yaml has no task list to add to`);
      }
      if (
        existsSync(taskDir) ||
        (isSeq(listed) && listed.items.some((i) => (isScalar(i) ? String(i.value) : String(i)) === taskSlug))
      ) {
        throw new ConflictException(`Suite "${suiteSlug}" already has a task named "${taskSlug}"`);
      }
      this.checkFixtures(input.task, input.fixtures);

      const rollback = async (): Promise<void> => {
        if (original === null) {
          await rm(suiteDir, { recursive: true, force: true });
        } else {
          await rm(taskDir, { recursive: true, force: true });
          await writeFile(suiteFile, original);
        }
      };
      try {
        await mkdir(taskDir, { recursive: true });
        await writeFile(path.join(taskDir, 'task.yaml'), HEADER + stringify(input.task));
        for (const fixture of input.fixtures) {
          const target = path.resolve(taskDir, 'fixtures', fixture.path);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, fixture.content);
        }
        if (suiteDoc && isSeq(listed)) {
          listed.add(suiteDoc.createNode(taskSlug));
          await writeFile(suiteFile, suiteDoc.toString());
        } else {
          const suite = { name: input.newSuite!.name, description: input.newSuite!.description, tasks: [taskSlug] };
          await writeFile(suiteFile, HEADER + stringify(suite));
        }
      } catch (err) {
        await rollback();
        throw err;
      }

      const rel = (p: string): string => path.relative(this.config.catalog.dir, p);
      await this.syncOrRollback([rel(taskDir), rel(suiteFile)], rollback);
      return { suite: suiteSlug, task: taskSlug };
    });
  }

  /** A task as saved on disk, for the edit form. Files on disk, not the database, are the source of truth. */
  taskForEditing(suiteSlug: string, taskSlug: string): Promise<TaskForEditing> {
    // Queued with the writes, so it never reads a task halfway through a save.
    return this.serial(() => this.readForEditing(suiteSlug, taskSlug));
  }

  /** Re-imports the catalog, queued with the writes so a sync never interleaves with a save. */
  sync() {
    return this.serial(() => this.catalog.sync());
  }

  private async readForEditing(suiteSlug: string, taskSlug: string): Promise<TaskForEditing> {
    const found = await this.readTask(suiteSlug, taskSlug);
    const parsed = TaskFileSchema.safeParse(yamlOf(found.yaml, `${this.rel(found.dir)}/task.yaml`));
    if (!parsed.success) {
      throw new BadRequestException({
        message: `${this.rel(found.dir)}/task.yaml is not a valid task: fix it in the file, then re-sync`,
        problems: parsed.error.issues.map((i) => `${i.path.join('.') || 'task'}: ${i.message}`),
      });
    }
    const fixtures: TaskForEditing['fixtures'] = [];
    for (const [file, bytes] of found.fixtures) {
      const content = bytes.toString('utf8');
      if (!Buffer.from(content, 'utf8').equals(bytes)) {
        throw new BadRequestException(
          `Fixture ${file} is not a text file, so this task can only be edited in ${this.rel(found.dir)}/`,
        );
      }
      fixtures.push({ path: file, content });
    }
    return {
      suite: found.suite,
      slug: found.slug,
      task: parsed.data,
      fixtures,
      version: found.version,
      filesIn: this.rel(found.dir),
    };
  }

  /**
   * Replaces a task's task.yaml and fixtures (D74). Keys of task.yaml whose value did not change
   * keep their comments; a changed key is written anew. A task changed on disk since `version` was read is not
   * overwritten (409), and anything the sync rejects is rolled back.
   */
  updateTask(suiteSlug: string, taskSlug: string, input: UpdateTask) {
    return this.serial(async () => {
      const found = await this.readTask(suiteSlug, taskSlug);
      if (found.version !== input.version) {
        throw new ConflictException(
          'This task was changed after you opened it (in its files or another tab). Reload the page to edit the latest version.',
        );
      }
      this.checkFixtures(input.task, input.fixtures);

      const fixturesDir = path.join(found.dir, 'fixtures');
      const next = new Map<string, string | Buffer>(input.fixtures.map((f) => [f.path, f.content]));
      for (const file of next.keys()) await assertNoLink(fixturesDir, file);

      const before = TaskFileSchema.safeParse(yamlOf(found.yaml));
      const yaml = patchTaskYaml(found.yaml, before.success ? before.data : null, input.task);
      // Only the task's own files are touched: other entries in fixtures/ (such as .DS_Store) stay.
      const apply = async (taskYaml: string, files: Map<string, string | Buffer>, drop: string[]): Promise<void> => {
        await writeFile(path.join(found.dir, 'task.yaml'), taskYaml);
        for (const file of drop) await rm(path.resolve(fixturesDir, file), { force: true });
        await pruneEmptyFolders(fixturesDir);
        for (const [file, content] of files) {
          const target = path.resolve(fixturesDir, file);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, content);
        }
      };
      const removed = [...found.fixtures.keys()].filter((f) => !next.has(f));
      const added = [...next.keys()].filter((f) => !found.fixtures.has(f));
      const rollback = () => apply(found.yaml, found.fixtures, added);
      try {
        await apply(yaml, next, removed);
      } catch (err) {
        await rollback();
        throw err;
      }
      await this.syncOrRollback([path.relative(this.config.catalog.dir, found.dir)], rollback);
      return { suite: found.suite, task: found.slug };
    });
  }

  /** Skills that configurations can enable: folders in skills/ that contain a SKILL.md. */
  async skills(): Promise<string[]> {
    try {
      const entries = await readdir(this.config.runner.skillsDir, { withFileTypes: true });
      return entries
        .filter((e) => e.isDirectory() && existsSync(path.join(this.config.runner.skillsDir, e.name, 'SKILL.md')))
        .map((e) => e.name)
        .sort();
    } catch {
      return [];
    }
  }

  private checkFixtures(task: TaskFile, fixtures: Array<{ path: string; content: string }>): void {
    const problems = [
      ...fixtures
        .filter((f) => Buffer.byteLength(f.content) > MAX_FIXTURE_BYTES)
        .map((f) => `fixture ${f.path} is larger than 1 MB`),
      ...task.scorers
        .flatMap((s) => (s.type === 'llm_judge' ? s.referenceFiles : []))
        .filter((file) => !fixtures.some((f) => f.path === file))
        .map((file) => `reference file ${file} is not one of the task's fixtures`),
    ];
    if (problems.length > 0) throw new BadRequestException({ message: 'Invalid task', problems });
  }

  /** Finds a task listed in a suite (following the suite's `from`) and reads its files. */
  private async readTask(suiteSlug: string, taskSlug: string): Promise<TaskOnDisk> {
    const notFound = new NotFoundException(`Suite "${suiteSlug}" has no task "${taskSlug}"`);
    // Slugs become folder names: anything else (such as "..") never reaches the file system.
    if (!SlugSchema.safeParse(suiteSlug).success || !SlugSchema.safeParse(taskSlug).success) throw notFound;
    const tasksDir = path.join(this.config.catalog.dir, 'tasks');
    const suiteFile = path.join(tasksDir, suiteSlug, 'suite.yaml');
    if (!existsSync(suiteFile)) throw new NotFoundException(`Suite "${suiteSlug}" not found`);
    const suite = SuiteFileSchema.safeParse(yamlOf(await readFile(suiteFile, 'utf8'), `tasks/${suiteSlug}/suite.yaml`));
    if (!suite.success) {
      throw new BadRequestException(`tasks/${suiteSlug}/suite.yaml is not valid: fix it in the file, then re-sync`);
    }
    if (!suite.data.tasks.includes(taskSlug)) throw notFound;
    const dir = path.join(tasksDir, suite.data.from ?? suiteSlug, taskSlug);
    const taskFile = path.join(dir, 'task.yaml');
    if (!existsSync(taskFile)) throw notFound;

    const yaml = await readFile(taskFile, 'utf8');
    const fixtures = await readFixtureBytes(path.join(dir, 'fixtures'));
    const hash = createHash('sha256').update(yaml);
    for (const [file, bytes] of fixtures) hash.update(`\0${file}\0${bytes.length}\0`).update(bytes);
    return { suite: suiteSlug, slug: taskSlug, dir, yaml, fixtures, version: hash.digest('hex').slice(0, 16) };
  }

  private rel(p: string): string {
    return path.relative(this.config.catalog.dir, p).split(path.sep).join('/');
  }

  /** Syncs the catalog; if it reports a problem in the files just written, undoes them. */
  private async syncOrRollback(paths: string[], rollback: () => Promise<unknown>): Promise<void> {
    let result;
    try {
      result = await this.catalog.sync();
    } catch (err) {
      // The sync itself failed (e.g. the database was busy): keep the files and the database alike.
      await rollback();
      await this.catalog.sync().catch(() => undefined);
      throw err;
    }
    const mine = result.errors.filter((e) => paths.some((p) => e.file === p || e.file.startsWith(p + path.sep)));
    if (mine.length === 0) return;
    await rollback();
    await this.catalog.sync();
    throw new BadRequestException({
      message: 'The catalog rejected the new files',
      problems: mine.map((e) => `${e.file}: ${e.message}`),
    });
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

/**
 * task.yaml with the changed keys replaced. Keys whose value is the same as before keep their
 * comments; a key the new task no longer has is removed. The file is re-serialized as a whole.
 */
function patchTaskYaml(original: string, before: TaskFile | null, after: TaskFile): string {
  const doc = parseDocument(original);
  if (!before || !isMap(doc.contents)) return HEADER + stringify(after);
  // Compared as values, not text: key order differs between the file and the request.
  const same = (key: string) =>
    isDeepStrictEqual((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key]);
  for (const key of Object.keys(before)) if (!(key in after)) doc.delete(key);
  for (const [key, value] of Object.entries(after)) {
    if (value === undefined || same(key)) continue;
    doc.set(key, doc.createNode(value));
  }
  // `[a, b]`, as the catalog writes flow lists, so untouched lists keep their look.
  return doc.toString({ flowCollectionPadding: false });
}

/**
 * Parsed YAML. With `file`, a syntax error is a 400 naming the file; without, it reads as null
 * (an unreadable task.yaml is then rewritten whole).
 */
function yamlOf(text: string, file?: string): unknown {
  try {
    return parseYaml(text);
  } catch (err) {
    if (!file) return null;
    throw new BadRequestException(
      `${file} is not valid YAML (${err instanceof Error ? err.message.split('\n')[0] : String(err)}): fix it in the file, then re-sync`,
    );
  }
}

/** Refuses a fixture path that would be written through a symbolic link (possibly out of the task). */
async function assertNoLink(root: string, file: string): Promise<void> {
  let current = root;
  for (const segment of file.split('/')) {
    current = path.join(current, segment);
    const info = await lstat(current).catch(() => null);
    if (!info) return; // the rest does not exist yet
    if (info.isSymbolicLink()) {
      throw new BadRequestException(`fixtures/${file} is a link on disk: change it in the task's files instead`);
    }
  }
}

/** Removes folders left empty under `dir` (not `dir` itself). */
async function pruneEmptyFolders(dir: string, root = true): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) if (e.isDirectory()) await pruneEmptyFolders(path.join(dir, e.name), false);
  if (!root && (await readdir(dir)).length === 0) await rmdir(dir);
}

/** The files under a task's fixtures/ folder, by workspace path, sorted. */
async function readFixtureBytes(dir: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  async function walk(current: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return; // no fixtures folder
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (IGNORED_FILES.has(e.name)) continue;
      const full = path.join(current, e.name);
      if (e.isDirectory()) await walk(full, `${prefix}${e.name}/`);
      else if (e.isFile()) files.set(`${prefix}${e.name}`, await readFile(full));
    }
  }
  await walk(dir, '');
  return files;
}

function slugFrom(name: string, what: string, given?: string): string {
  const slug = given ?? slugify(name);
  if (!slug) {
    throw new BadRequestException(`Cannot make a ${what} name from "${name}": use letters or digits`);
  }
  return slug;
}
