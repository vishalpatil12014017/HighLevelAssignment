import { Module } from '@nestjs/common';
import { ProvidersModule } from '../providers/providers.module.js';
import { ScoringModule } from '../scoring/scoring.module.js';
import { ExportService } from '../stats/export.service.js';
import { ReportService } from '../stats/report.service.js';
import { HermesCli } from './hermes/hermes-cli.js';
import { HermesRootService } from './hermes/hermes-root.service.js';
import { RunEventsService } from './run-events.service.js';
import { RunScheduler } from './run-scheduler.service.js';
import { RunsController } from './runs.controller.js';
import { RunsService } from './runs.service.js';
import { TrialExecutor } from './trial-executor.js';
import { TrialRunner } from './trial-runner.service.js';

@Module({
  imports: [ScoringModule, ProvidersModule],
  controllers: [RunsController],
  providers: [
    HermesCli,
    HermesRootService,
    TrialExecutor,
    TrialRunner,
    RunScheduler,
    RunsService,
    ReportService,
    ExportService,
    RunEventsService,
  ],
})
export class RunnerModule {}
