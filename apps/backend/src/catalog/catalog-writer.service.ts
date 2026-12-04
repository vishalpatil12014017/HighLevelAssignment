import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { CreateConfigSchema, CreateTaskSchema, slugify } from '@evals/shared';
import { isScalar, isSeq, parseDocument, stringify } from 'yaml';
import type { z } from 'zod';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isProviderName, PROVIDER_NAMES } from '../providers/providers.js';
import { CatalogService } from './catalog.service.js';

const MAX_FIXTURE_BYTES = 1_000_000;
const HEADER = '# Created in the web app. Edit freely; changes are picked up by "Re-sync from YAML".\n';

type CreateConfig = z.output<typeof CreateConfigSchema>;
type CreateTask = z.output<typeof CreateTaskSchema>;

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
      this.checkFixtures(input);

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

  private checkFixtures(input: CreateTask): void {
    const problems = [
      ...input.fixtures
        .filter((f) => Buffer.byteLength(f.content) > MAX_FIXTURE_BYTES)
        .map((f) => `fixture ${f.path} is larger than 1 MB`),
      ...input.task.scorers
        .flatMap((s) => (s.type === 'llm_judge' ? s.referenceFiles : []))
        .filter((file) => !input.fixtures.some((f) => f.path === file))
        .map((file) => `reference file ${file} is not one of the task's fixtures`),
    ];
    if (problems.length > 0) throw new BadRequestException({ message: 'Invalid task', problems });
  }

  /** Syncs the catalog; if it reports a problem in the files just written, undoes them. */
  private async syncOrRollback(paths: string[], rollback: () => Promise<unknown>): Promise<void> {
    const result = await this.catalog.sync();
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

function slugFrom(name: string, what: string, given?: string): string {
  const slug = given ?? slugify(name);
  if (!slug) {
    throw new BadRequestException(`Cannot make a ${what} name from "${name}": use letters or digits`);
  }
  return slug;
}
