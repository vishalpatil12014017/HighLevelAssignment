import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { CreateConfigSchema, CreateExperimentSchema, CreateTaskSchema, UpdateTaskSchema } from '@evals/shared';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';
import { CatalogWriter } from './catalog-writer.service.js';
import { ExperimentsService } from './experiments.service.js';

@Controller()
export class CatalogController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly experiments: ExperimentsService,
    private readonly writer: CatalogWriter,
  ) {}

  /** Re-imports tasks/, configs/ and experiments/ from disk. */
  @Post('catalog/sync')
  sync() {
    return this.writer.sync();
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
        difficulty: t.difficulty,
        source: t.source,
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

  /** Writes configs/<slug>.yaml and syncs it. */
  @Post('configs')
  @HttpCode(201)
  createConfig(@Body() body: unknown) {
    return this.writer.createConfig(parse(CreateConfigSchema, body, 'Invalid configuration'));
  }

  /** Writes tasks/<suite>/<task>/ (task.yaml + fixtures/), adds it to the suite, and syncs. */
  @Post('tasks')
  @HttpCode(201)
  createTask(@Body() body: unknown) {
    return this.writer.createTask(parse(CreateTaskSchema, body, 'Invalid task'));
  }

  /** A task as saved on disk (task.yaml and fixtures), for the edit form. */
  @Get('suites/:suite/tasks/:task')
  taskForEditing(@Param('suite') suite: string, @Param('task') task: string) {
    return this.writer.taskForEditing(suite, task);
  }

  /** Rewrites tasks/<suite>/<task>/ (task.yaml + fixtures/) and syncs. */
  @Put('suites/:suite/tasks/:task')
  updateTask(@Param('suite') suite: string, @Param('task') task: string, @Body() body: unknown) {
    return this.writer.updateTask(suite, task, parse(UpdateTaskSchema, body, 'Invalid task'));
  }

  @Get('skills')
  skills() {
    return this.writer.skills();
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
    return this.experiments.create(parse(CreateExperimentSchema, body, 'Invalid experiment'));
  }
}

function parse<S extends z.ZodType>(schema: S, body: unknown, message: string): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new BadRequestException({ message, problems: [z.prettifyError(parsed.error)] });
  return parsed.data;
}
