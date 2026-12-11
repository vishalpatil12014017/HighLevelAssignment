import { Controller, Get, HttpCode, type MessageEvent, Param, Post, Query, Sse, StreamableFile } from '@nestjs/common';
import { EXPORT_FORMATS, EXPORT_TABLES } from '@evals/shared';
import { defer, interval, map, merge, of, switchMap, takeWhile, type Observable } from 'rxjs';
import { z } from 'zod';
import { parse } from '../common/validate.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ExportService } from '../stats/export.service.js';
import { ReportService } from '../stats/report.service.js';
import { FINISHED_RUN_STATUSES, RunEventsService } from './run-events.service.js';
import { RunsService } from './runs.service.js';

const HEARTBEAT_MS = 15_000;

/**
 * Unknown options are refused (a typo must not silently change the file). `table` only matters
 * for CSV: JSON is the whole export, so a table given with it is ignored.
 */
const ExportQuerySchema = z
  .strictObject({ format: z.enum(EXPORT_FORMATS).default('json'), table: z.unknown().optional() })
  .transform((query, ctx) => {
    if (query.format === 'json') return { format: query.format, table: 'trials' as const };
    const table = z.enum(EXPORT_TABLES).default('trials').safeParse(query.table);
    if (!table.success) {
      ctx.addIssue({ code: 'custom', path: ['table'], message: `table must be one of: ${EXPORT_TABLES.join(', ')}` });
      return z.NEVER;
    }
    return { format: query.format, table: table.data };
  });

@Controller()
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly reports: ReportService,
    private readonly exports: ExportService,
    private readonly events: RunEventsService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Server-sent events: a small notice whenever a trial changes status, a trial records a new
   * Hermes event, or the run changes status. Ends once the run has finished. A heartbeat keeps
   * proxies from closing an idle connection.
   */
  @Sse('runs/:id/stream')
  stream(@Param('id') id: string): Observable<MessageEvent> {
    return defer(() => this.prisma.run.findUnique({ where: { id }, select: { status: true } })).pipe(
      switchMap((run) => {
        if (!run) return of({ data: { type: 'run', runId: id, status: 'not_found' } });
        if (FINISHED_RUN_STATUSES.has(run.status)) return of({ data: { type: 'run', runId: id, status: run.status } });
        return merge(
          this.events.forRun(id).pipe(map((event) => ({ data: event }))),
          interval(HEARTBEAT_MS).pipe(map(() => ({ data: { type: 'ping' } }))),
        ).pipe(
          takeWhile(
            ({ data }) => !(data.type === 'run' && FINISHED_RUN_STATUSES.has((data as { status: string }).status)),
            true,
          ),
        );
      }),
    );
  }

  /** Which config is better, by how much, and how sure we can be (Step 5). */
  @Get('runs/:id/report')
  report(@Param('id') id: string) {
    return this.reports.forRun(id);
  }

  /**
   * Downloads a run: `?format=json` (the report with run and experiment context) or
   * `?format=csv&table=trials|configs|comparisons|tasks`. Options are checked before the run is
   * looked up, so bad options are a 400 even for an unknown run; errors stay JSON.
   */
  @Get('runs/:id/export')
  async export(@Param('id') id: string, @Query() query: unknown): Promise<StreamableFile> {
    const options = parse(ExportQuerySchema, query, 'Invalid export options');
    const file = await this.exports.build(id, options);
    return new StreamableFile(Buffer.from(file.body, 'utf8'), {
      type: file.contentType,
      disposition: `attachment; filename="${file.filename}"`,
    });
  }

  /** Starts a run of an experiment. Returns immediately; poll GET /runs/:id for progress. */
  @Post('experiments/:id/runs')
  @HttpCode(202)
  start(@Param('id') id: string) {
    return this.runs.startRun(id);
  }

  @Get('runs')
  list(@Query('experimentId') experimentId?: string) {
    return this.runs.listRuns(experimentId);
  }

  @Get('runs/:id')
  get(@Param('id') id: string) {
    return this.runs.getRun(id);
  }

  @Post('runs/:id/cancel')
  @HttpCode(202)
  cancel(@Param('id') id: string) {
    return this.runs.cancel(id);
  }

  /** One trial with its full event timeline and scores (the run inspector). */
  @Get('trials/:id')
  trial(@Param('id') id: string) {
    return this.runs.getTrial(id);
  }
}
