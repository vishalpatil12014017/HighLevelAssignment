import { Injectable } from '@nestjs/common';
import type { ScoreResult, ScorerDefinition, TrialVerdict } from '@evals/shared';
import { JudgeCallError } from './judge/judge-client.js';
import { scoreCommand } from './scorers/command.js';
import { scoreExact } from './scorers/exact.js';
import { scoreFile } from './scorers/file.js';
import { LlmJudgeScorer } from './scorers/llm-judge.scorer.js';
import { scoreRegex } from './scorers/regex.js';
import { scoreToolCall } from './scorers/tool-call.js';
import type { ScoreCheck, ScoringContext, TrialOutcome } from './types.js';

@Injectable()
export class ScoringService {
  constructor(private readonly llmJudge: LlmJudgeScorer) {}

  /**
   * Runs a task's scorers in order and combines them into one verdict.
   * A scorer that throws is recorded as a failed score with the error; it never aborts the trial.
   */
  async scoreTrial(scorers: ScorerDefinition[], outcome: TrialOutcome, ctx: ScoringContext): Promise<TrialVerdict> {
    const results: ScoreResult[] = [];
    for (const def of scorers) {
      let result: ScoreCheck;
      try {
        result = await this.run(def, outcome, ctx);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // A judge that answered unusably was still billed: keep its usage so the cost is charged.
        const billed =
          err instanceof JudgeCallError && err.info.usage
            ? { usage: err.info.usage, ...(err.info.servedBy ? { servedBy: err.info.servedBy } : {}) }
            : {};
        result = {
          passed: false,
          value: 0,
          reason: `Scorer error: ${message}`,
          details: { scorerError: true, ...billed },
        };
      }
      results.push({ scorer: def.type, name: def.name ?? def.type, required: def.required, ...result });
    }
    return combineResults(results);
  }

  private async run(def: ScorerDefinition, outcome: TrialOutcome, ctx: ScoringContext): Promise<ScoreCheck> {
    switch (def.type) {
      case 'exact':
        return scoreExact(def, outcome);
      case 'regex':
        return scoreRegex(def, outcome);
      case 'tool_call':
        return scoreToolCall(def, outcome);
      case 'file':
        return scoreFile(def, outcome);
      case 'command':
        return scoreCommand(def, outcome);
      case 'llm_judge':
        return this.llmJudge.score(def, outcome, ctx);
    }
  }
}

/** A trial passes when every required scorer passes; its score is the mean of all scorer values. */
export function combineResults(results: ScoreResult[]): TrialVerdict {
  const required = results.filter((r) => r.required);
  const passed = required.length > 0 && required.every((r) => r.passed);
  const score = results.length ? results.reduce((sum, r) => sum + r.value, 0) / results.length : 0;
  return { passed, score, results };
}
