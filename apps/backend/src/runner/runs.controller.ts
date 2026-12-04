import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ReportService } from '../stats/report.service.js';
import { RunsService } from './runs.service.js';

@Controller()
export class RunsController {
  constructor(
    private readonly runs: RunsService,
    private readonly reports: ReportService,
  ) {}

  /** Which config is better, by how much, and how sure we can be (Step 5). */
  @Get('runs/:id/report')
  report(@Param('id') id: string) {
    return this.reports.forRun(id);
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
