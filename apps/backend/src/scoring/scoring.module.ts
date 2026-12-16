import { Module } from '@nestjs/common';
import { JudgeClientFactory } from './judge/judge-client.factory.js';
import { LlmJudgeScorer } from './scorers/llm-judge.scorer.js';
import { ScoringService } from './scoring.service.js';

@Module({
  providers: [ScoringService, LlmJudgeScorer, JudgeClientFactory],
  // The task drafter reuses the judge's provider clients.
  exports: [ScoringService, JudgeClientFactory],
})
export class ScoringModule {}
