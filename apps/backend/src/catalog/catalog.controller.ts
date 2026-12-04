import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { CreateExperimentSchema } from '@evals/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';
import { CatalogService } from './catalog.service.js';
import { ExperimentsService } from './experiments.service.js';

@Controller()
export class CatalogController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly experiments: ExperimentsService,
  ) {}

  /** Re-imports tasks/, configs/ and experiments/ from disk. */
  @Post('catalog/sync')
  sync() {
    return this.catalog.sync();
  }

  @Get('suites')
  async suites() {
    const suites = await this.prisma.taskSuite.findMany({
      where: { archived: false },
      orderBy: { slug: 'asc' },
      include: { _count: { select: { tasks: { where: { archived: false } } } } },
    });
    return suites.map(({ _count, sourceHash: _h, archived: _a, ...s }) => ({ ...s, taskCount: _count.tasks }));
  }

  @Get('suites/:slug')
  async suite(@Param('slug') slug: string) {
    const suite = await this.prisma.taskSuite.findUnique({
      where: { slug },
      include: { tasks: { where: { archived: false }, orderBy: { position: 'asc' } } },
    });
    if (!suite || suite.archived) throw new NotFoundException(`Suite ${slug} not found`);
    return {
      id: suite.id,
      slug: suite.slug,
      name: suite.name,
      description: suite.description,
      tasks: suite.tasks.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        prompt: t.prompt,
        timeoutSec: t.timeoutSec,
        tags: t.tags,
        scorers: t.scorers,
        fixtures: (t.fixtures as Array<{ path: string; content: string }>).map((f) => ({
          path: f.path,
          bytes: Buffer.byteLength(f.content),
        })),
      })),
    };
  }

  @Get('configs')
  async configs() {
    const configs = await this.prisma.agentConfig.findMany({ where: { archived: false }, orderBy: { slug: 'asc' } });
    return configs.map(({ sourceHash: _h, archived: _a, ...c }) => c);
  }

  @Get('experiments')
  listExperiments() {
    return this.experiments.list();
  }

  @Get('experiments/:id')
  experiment(@Param('id') id: string) {
    return this.experiments.get(id);
  }

  @Post('experiments')
  @HttpCode(201)
  createExperiment(@Body() body: unknown) {
    const parsed = CreateExperimentSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid experiment', problems: [z.prettifyError(parsed.error)] });
    }
    return this.experiments.create(parsed.data);
  }
}
