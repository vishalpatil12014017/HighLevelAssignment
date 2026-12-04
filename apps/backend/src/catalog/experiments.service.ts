import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { ExperimentFile } from '@evals/shared';
import { AppConfig } from '../config/app-config.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isProviderName, PROVIDER_NAMES } from '../providers/providers.js';

const INCLUDE = {
  suite: { select: { slug: true, name: true } },
  configs: {
    orderBy: { position: 'asc' as const },
    include: { agentConfig: { select: { id: true, slug: true, name: true, provider: true, model: true } } },
  },
  runs: {
    orderBy: { createdAt: 'desc' as const },
    select: { id: true, status: true, createdAt: true, startedAt: true, finishedAt: true },
  },
};

@Injectable()
export class ExperimentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
  ) {}

  async list() {
    const experiments = await this.prisma.experiment.findMany({
      where: { archived: false },
      orderBy: { createdAt: 'asc' },
      include: INCLUDE,
    });
    return experiments.map(({ runs, ...e }) => ({ ...this.view(e), runCount: runs.length, lastRun: runs[0] ?? null }));
  }

  async get(id: string) {
    const experiment = await this.prisma.experiment.findUnique({ where: { id }, include: INCLUDE });
    if (!experiment) throw new NotFoundException(`Experiment ${id} not found`);
    const { runs, ...e } = experiment;
    return { ...this.view(e), runs };
  }

  /** Creates an experiment in the app (no YAML file, so no slug). The first config is the baseline. */
  async create(input: ExperimentFile) {
    const suite = await this.prisma.taskSuite.findFirst({ where: { slug: input.suite, archived: false } });
    const configs = await this.prisma.agentConfig.findMany({ where: { slug: { in: input.configs }, archived: false } });
    const problems = [
      ...(suite ? [] : [`unknown suite "${input.suite}"`]),
      ...input.configs
        .filter((slug) => !configs.some((c) => c.slug === slug))
        .map((slug) => `unknown config "${slug}"`),
      ...this.judgeProblems(input.judge),
    ];
    if (!suite || problems.length > 0) throw new BadRequestException({ message: 'Invalid experiment', problems });

    const created = await this.prisma.experiment.create({
      data: {
        name: input.name,
        description: input.description,
        suiteId: suite.id,
        trialsPerTask: input.trialsPerTask,
        profileScope: input.profileScope,
        judgeProvider: input.judge?.provider ?? null,
        judgeModel: input.judge?.model ?? null,
        configs: {
          create: input.configs.map((slug, i) => ({
            agentConfigId: configs.find((c) => c.slug === slug)!.id,
            label: String.fromCharCode(65 + i),
            position: i,
          })),
        },
      },
    });
    return this.get(created.id);
  }

  /** A judge chosen in the UI must be a known provider that can be used now. */
  private judgeProblems(judge: ExperimentFile['judge']): string[] {
    if (!judge) return [];
    if (!isProviderName(judge.provider)) {
      return [`unknown judge provider "${judge.provider}" (known: ${PROVIDER_NAMES.join(', ')})`];
    }
    const status = this.config.providerStatus(judge.provider);
    return status.available ? [] : [`judge provider ${judge.provider} is not available (${status.reason})`];
  }

  private view(e: {
    id: string;
    slug: string | null;
    name: string;
    description: string;
    trialsPerTask: number;
    profileScope: string;
    judgeProvider: string | null;
    judgeModel: string | null;
    createdAt: Date;
    suite: { slug: string; name: string };
    configs: Array<{
      label: string;
      agentConfig: { id: string; slug: string; name: string; provider: string; model: string };
    }>;
  }) {
    return {
      id: e.id,
      slug: e.slug,
      source: e.slug ? 'yaml' : 'app',
      name: e.name,
      description: e.description,
      suite: e.suite,
      configs: e.configs.map((c) => ({ label: c.label, ...c.agentConfig })),
      trialsPerTask: e.trialsPerTask,
      profileScope: e.profileScope,
      judge: e.judgeProvider && e.judgeModel ? { provider: e.judgeProvider, model: e.judgeModel } : null,
      createdAt: e.createdAt,
    };
  }
}
