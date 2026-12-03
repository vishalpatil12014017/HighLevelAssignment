import { Injectable } from '@nestjs/common';
import type { ScorerOf } from '@evals/shared';
import { JudgeClientFactory } from '../judge/judge-client.factory.js';
import { buildJudgePrompt, JUDGE_SYSTEM_PROMPT } from '../judge/judge-prompt.js';
import type { ScoreCheck, ScoringContext, TrialOutcome } from '../types.js';

@Injectable()
export class LlmJudgeScorer {
  constructor(private readonly clients: JudgeClientFactory) {}

  async score(def: ScorerOf<'llm_judge'>, outcome: TrialOutcome, ctx: ScoringContext): Promise<ScoreCheck> {
    const client = this.clients.create(ctx.judge.provider);
    const grade = await client.grade({
      model: ctx.judge.model,
      system: JUDGE_SYSTEM_PROMPT,
      prompt: buildJudgePrompt(def, outcome),
    });
    return {
      passed: grade.score >= def.passThreshold,
      value: grade.score,
      reason: grade.reason,
      details: {
        judge: `${ctx.judge.provider}/${ctx.judge.model}`,
        servedBy: grade.servedBy ?? ctx.judge.model,
        passThreshold: def.passThreshold,
        usage: grade.usage,
      },
    };
  }
}
