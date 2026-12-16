import { Module } from '@nestjs/common';
import { ProvidersModule } from '../providers/providers.module.js';
import { ScoringModule } from '../scoring/scoring.module.js';
import { TaskDraftController } from './task-draft.controller.js';
import { TaskDraftService } from './task-draft.service.js';

/** Help with writing evaluations: AI task drafts. */
@Module({
  imports: [ScoringModule, ProvidersModule],
  controllers: [TaskDraftController],
  providers: [TaskDraftService],
})
export class AuthoringModule {}
