import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  type MessageEvent,
  Param,
  Post,
  Query,
  Sse,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { StartRunSchema } from '@evals/shared';
import { z } from 'zod';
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
   * Starts a run of an experiment. Returns immediately; poll GET /runs/:id for progress.
   * Body (optional): { maxCostUsd?: number }, a cost cap for this run (D71).
   */
  @Post('experiments/:id/runs')
  @HttpCode(202)
  start(@Param('id') id: string, @Body() body: unknown, @Headers() headers: Record<string, string | undefined>) {
    // Only JSON bodies are parsed; any other body would be dropped, and the run start without its cap.
    const hasBody = headers['transfer-encoding'] !== undefined || Number(headers['content-length'] ?? 0) > 0;
    if (hasBody && !/^application\/(?:[\w.+-]+\+)?json\b/i.test(headers['content-type'] ?? '')) {
      throw new UnsupportedMediaTypeException('Send run options as JSON (Content-Type: application/json).');
    }
    const parsed = StartRunSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({ message: 'Invalid run options', problems: [z.prettifyError(parsed.error)] });
    }
    return this.runs.startRun(id, parsed.data);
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
