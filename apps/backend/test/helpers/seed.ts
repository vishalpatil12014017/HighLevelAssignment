import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../src/generated/prisma/client.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

export interface SeedOptions {
  tasks: Array<{
    slug: string;
    prompt: string;
    scorers: unknown[];
    timeoutSec?: number;
    fixtures?: Array<{ path: string; content: string }>;
  }>;
  configs: Array<{
    slug: string;
    provider?: string;
    model?: string;
    toolsets?: string[];
    skills?: string[];
    memoryEnabled?: boolean;
    settings?: Record<string, unknown>;
  }>;
  trialsPerTask?: number;
  profileScope?: 'trial' | 'sequence';
}

/** Inserts a suite, its tasks, configs labelled A, B, ... and an experiment; returns the experiment id. */
export async function seedExperiment(prisma: PrismaService, o: SeedOptions): Promise<string> {
  const suite = await prisma.taskSuite.create({
    data: {
      slug: `suite-${randomUUID()}`,
      name: 'Test suite',
      sourceHash: 'test',
      tasks: {
        create: o.tasks.map((t, i) => ({
          slug: t.slug,
          name: t.slug,
          prompt: t.prompt,
          position: i,
          timeoutSec: t.timeoutSec ?? 30,
          fixtures: t.fixtures ?? [],
          scorers: t.scorers as Prisma.InputJsonValue,
          tags: [],
          sourceHash: 'test',
        })),
      },
    },
  });
  const configs = [];
  for (const c of o.configs) {
    configs.push(
      await prisma.agentConfig.create({
        data: {
          slug: `${c.slug}-${randomUUID()}`,
          name: c.slug,
          provider: c.provider ?? 'anthropic',
          model: c.model ?? 'claude-haiku-5-5',
          toolsets: c.toolsets ?? [],
          skills: c.skills ?? [],
          memoryEnabled: c.memoryEnabled ?? false,
          settings: (c.settings ?? {}) as Prisma.InputJsonValue,
          sourceHash: 'test',
        },
      }),
    );
  }
  const experiment = await prisma.experiment.create({
    data: {
      name: 'Test experiment',
      suiteId: suite.id,
      trialsPerTask: o.trialsPerTask ?? 1,
      profileScope: o.profileScope ?? 'trial',
      configs: {
        create: configs.map((c, i) => ({ agentConfigId: c.id, label: String.fromCharCode(65 + i), position: i })),
      },
    },
  });
  return experiment.id;
}
