import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { RunsService } from './runs.service.js';

@Controller()
export class RunsController {
  constructor(private readonly runs: RunsService) {}

  /** Starts a run of an experiment. Returns immediately; poll GET /runs/:id for progress. */
  @Post('experiments/:id/runs')
  @HttpCode(202)
  start(@Param('id') id: string) {
    return this.runs.startRun(id);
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
