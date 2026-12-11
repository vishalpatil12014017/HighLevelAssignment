import { Injectable } from '@nestjs/common';
import type { ScoreResult, ScorerDefinition, TrialVerdict } from '@evals/shared';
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
   * Runs a task's scorers and combines them into one verdict. Cheap checks run first, the judge
   * last (see `tier`), so a judge marked `skipIfRequiredFails` can be skipped once a required
   * check has failed. Results keep the task's order. A scorer that throws is recorded as a failed
   * score with the error; it never aborts the trial, and it does not skip a judge.
   */
  async scoreTrial(scorers: ScorerDefinition[], outcome: TrialOutcome, ctx: ScoringContext): Promise<TrialVerdict> {
    const results = new Array<ScoreResult>(scorers.length);
    const order = scorers
      .map((def, index) => ({ def, index }))
      .sort((a, b) => tier(a.def) - tier(b.def) || a.index - b.index);
    /** The first required check (not a judge) to fail, in the order they run: the trial cannot pass any more. */
    let failedRequired: string | undefined;
    for (const { def, index } of order) {
      const name = def.name ?? def.type;
      if (def.type === 'llm_judge' && def.skipIfRequiredFails && failedRequired) {
        results[index] = {
          scorer: def.type,
          name,
          required: def.required,
          passed: false,
          value: 0,
          reason: `Not run: the required check "${failedRequired}" already failed, so the trial cannot pass.`,
          details: { skipped: true, skippedAfter: failedRequired },
        };
        continue;
      }
      let result: ScoreCheck;
      try {
        result = await this.run(def, outcome, ctx);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        result = { passed: false, value: 0, reason: `Scorer error: ${message}`, details: { scorerError: true } };
      }
      results[index] = { scorer: def.type, name, required: def.required, ...result };
      if (def.required && def.type !== 'llm_judge' && !result.passed && !brokeDown(result)) {
        failedRequired ??= name;
      }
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

/** The scorer could not check anything (it threw, or its command did not start): no evidence about the agent. */
function brokeDown(result: ScoreCheck): boolean {
  return result.details?.scorerError === true || result.details?.startFailed === true;
}

/**
 * When a scorer runs: checks that read only the answer and the events first, then file and
 * command checks (in task order: a command may write a file a later check reads), the judge last.
 */
function tier(def: ScorerDefinition): number {
  if (def.type === 'llm_judge') return 2;
  return def.type === 'file' || def.type === 'command' ? 1 : 0;
}

/**
 * A trial passes when every required scorer passes; its score is the mean of the values of the
 * scorers that ran. A skipped judge is left out rather than counted as 0: it gave no grade.
 */
export function combineResults(results: ScoreResult[]): TrialVerdict {
  const required = results.filter((r) => r.required);
  const passed = required.length > 0 && required.every((r) => r.passed);
  const ran = results.filter((r) => r.details?.skipped !== true);
  const score = ran.length ? ran.reduce((sum, r) => sum + r.value, 0) / ran.length : 0;
  return { passed, score, results };
}
