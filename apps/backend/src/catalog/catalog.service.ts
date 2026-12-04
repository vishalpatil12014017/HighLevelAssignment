import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { AppConfig } from '../config/app-config.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { loadCatalog, type CatalogError } from './catalog-loader.js';

export interface SyncCounts {
  created: number;
  updated: number;
  unchanged: number;
  archived: number;
}

export interface SyncResult {
  configs: SyncCounts;
  suites: SyncCounts;
  tasks: SyncCounts;
  experiments: SyncCounts;
  errors: CatalogError[];
}

const counts = (): SyncCounts => ({ created: 0, updated: 0, unchanged: 0, archived: 0 });
const json = (value: unknown) => value as Prisma.InputJsonValue;

/**
 * Imports the YAML catalog into the database (D16). Items are matched by slug; a changed file
 * updates its row; an item removed from YAML is archived, never deleted (D17).
 */
@Injectable()
export class CatalogService implements OnApplicationBootstrap {
  private readonly logger = new Logger(CatalogService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.catalog.syncOnStart) return;
    const result = await this.sync();
    const line = (name: string, c: SyncCounts) => `${name} +${c.created} ~${c.updated} =${c.unchanged} -${c.archived}`;
    this.logger.log(
      `Catalog synced: ${line('configs', result.configs)}, ${line('suites', result.suites)}, ` +
        `${line('tasks', result.tasks)}, ${line('experiments', result.experiments)}`,
    );
    for (const e of result.errors) this.logger.warn(`${e.file}: ${e.message}`);
  }

  async sync(): Promise<SyncResult> {
    const catalog = await loadCatalog(this.config.catalog.dir);
    return this.prisma.$transaction(
      async (tx) => {
        const result: SyncResult = {
          configs: counts(),
          suites: counts(),
          tasks: counts(),
          experiments: counts(),
          errors: catalog.errors,
        };

        // Configs
        const configIds = new Map<string, string>();
        for (const c of catalog.configs) {
          const data = {
            name: c.name,
            description: c.description,
            provider: c.provider,
            model: c.model,
            toolsets: json(c.toolsets),
            skills: json(c.skills),
            memoryEnabled: c.memory,
            settings: json(c.settings),
            sourceHash: c.sourceHash,
            archived: false,
          };
          const existing = await tx.agentConfig.findUnique({ where: { slug: c.slug } });
          if (!existing) {
            configIds.set(c.slug, (await tx.agentConfig.create({ data: { slug: c.slug, ...data } })).id);
            result.configs.created++;
          } else {
            configIds.set(c.slug, existing.id);
            if (existing.sourceHash === c.sourceHash && !existing.archived) {
              result.configs.unchanged++;
            } else {
              await tx.agentConfig.update({ where: { id: existing.id }, data });
              result.configs.updated++;
            }
          }
        }
        result.configs.archived = (
          await tx.agentConfig.updateMany({
            where: { slug: { notIn: [...configIds.keys()] }, archived: false },
            data: { archived: true },
          })
        ).count;

        // Suites and their tasks
        const suiteIds = new Map<string, string>();
        for (const s of catalog.suites) {
          const data = { name: s.name, description: s.description, sourceHash: s.sourceHash, archived: false };
          const existing = await tx.taskSuite.findUnique({ where: { slug: s.slug } });
          let suiteId: string;
          if (!existing) {
            suiteId = (await tx.taskSuite.create({ data: { slug: s.slug, ...data } })).id;
            result.suites.created++;
          } else {
            suiteId = existing.id;
            if (existing.sourceHash === s.sourceHash && !existing.archived) result.suites.unchanged++;
            else {
              await tx.taskSuite.update({ where: { id: suiteId }, data });
              result.suites.updated++;
            }
          }
          suiteIds.set(s.slug, suiteId);

          for (const t of s.tasks) {
            const taskData = {
              name: t.name,
              prompt: t.prompt,
              fixtures: json(t.fixtures),
              scorers: json(t.scorers),
              tags: json(t.tags),
              timeoutSec: t.timeoutSec,
              difficulty: t.difficulty ?? null,
              source: t.source ? json(t.source) : Prisma.DbNull,
              position: t.position,
              sourceHash: t.sourceHash,
              archived: false,
            };
            const task = await tx.task.findUnique({ where: { suiteId_slug: { suiteId, slug: t.slug } } });
            if (!task) {
              await tx.task.create({ data: { suiteId, slug: t.slug, ...taskData } });
              result.tasks.created++;
            } else if (task.sourceHash === t.sourceHash && !task.archived) {
              result.tasks.unchanged++;
            } else {
              await tx.task.update({ where: { id: task.id }, data: taskData });
              result.tasks.updated++;
            }
          }
          result.tasks.archived += (
            await tx.task.updateMany({
              where: { suiteId, slug: { notIn: s.tasks.map((t) => t.slug) }, archived: false },
              data: { archived: true },
            })
          ).count;
        }
        const goneSuites = await tx.taskSuite.findMany({
          where: { slug: { notIn: [...suiteIds.keys()] }, archived: false },
          select: { id: true },
        });
        if (goneSuites.length > 0) {
          const ids = goneSuites.map((s) => s.id);
          result.suites.archived = (
            await tx.taskSuite.updateMany({ where: { id: { in: ids } }, data: { archived: true } })
          ).count;
          result.tasks.archived += (
            await tx.task.updateMany({ where: { suiteId: { in: ids }, archived: false }, data: { archived: true } })
          ).count;
        }

        // Experiments from YAML (experiments created in the app have no slug and are left alone)
        const experimentSlugs: string[] = [];
        for (const e of catalog.experiments) {
          experimentSlugs.push(e.slug);
          const suiteId = suiteIds.get(e.suite);
          if (!suiteId) continue; // the loader already reported unknown references
          const data = {
            name: e.name,
            description: e.description,
            suiteId,
            trialsPerTask: e.trialsPerTask,
            profileScope: e.profileScope,
            judgeProvider: e.judge?.provider ?? null,
            judgeModel: e.judge?.model ?? null,
            sourceHash: e.sourceHash,
            archived: false,
          };
          const existing = await tx.experiment.findUnique({ where: { slug: e.slug } });
          if (existing && existing.sourceHash === e.sourceHash && !existing.archived) {
            result.experiments.unchanged++;
            continue;
          }
          const experimentId = existing
            ? (await tx.experiment.update({ where: { id: existing.id }, data })).id
            : (await tx.experiment.create({ data: { slug: e.slug, ...data } })).id;
          await tx.experimentConfig.deleteMany({ where: { experimentId } });
          await tx.experimentConfig.createMany({
            data: e.configs.map((slug, i) => ({
              experimentId,
              agentConfigId: configIds.get(slug) as string,
              label: String.fromCharCode(65 + i),
              position: i,
            })),
          });
          if (existing) result.experiments.updated++;
          else result.experiments.created++;
        }
        result.experiments.archived = (
          await tx.experiment.updateMany({
            where: { slug: { not: null, notIn: experimentSlugs }, archived: false },
            data: { archived: true },
          })
        ).count;

        return result;
      },
      { timeout: 30_000 },
    );
  }
}
