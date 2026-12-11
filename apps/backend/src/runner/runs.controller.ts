import { Controller, Get, HttpCode, type MessageEvent, Param, Post, Query, Sse } from '@nestjs/common';
import { defer, interval, map, merge, of, switchMap, takeWhile, type Observable } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service.js';
import { ReportService } from '../stats/report.service.js';
import { FINISHED_RUN_STATUSES, RunEventsService } from './run-events.service.js';
import { RunsService } from './runs.service.js';

const HEARTBEAT_MS = 15_000;

@Controller()
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly reports: ReportService,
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
   * Regression gate: is run :id worse than the earlier run :baselineRunId, config by config?
   * Query: minDrop (0-1, default 0), allowPartial (true to compare an unfinished run).
   */
  @Get('runs/:id/compare/:baselineRunId')
  compare(
    @Param('id') id: string,
    @Param('baselineRunId') baselineRunId: string,
    @Query('minDrop') minDrop?: string,
    @Query('allowPartial') allowPartial?: string,
  ) {
    return this.reports.forComparison(id, baselineRunId, { minDrop, allowPartial });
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
