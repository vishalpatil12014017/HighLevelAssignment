import { describe, expect, it } from 'vitest';
import type { JudgeClientFactory } from '../../src/scoring/judge/judge-client.factory.js';
import { LlmJudgeScorer } from '../../src/scoring/scorers/llm-judge.scorer.js';
import { combineResults, ScoringService } from '../../src/scoring/scoring.service.js';
import { outcome, scorer } from './helpers.js';

const ctx = { judge: { provider: 'anthropic' as const, model: 'judge-model' } };
const failingFactory = {
  create: () => {
    throw new Error('ANTHROPIC_API_KEY is not set');
  },
} as unknown as JudgeClientFactory;
const service = new ScoringService(new LlmJudgeScorer(failingFactory));

describe('ScoringService', () => {
  it('passes when all required scorers pass, even if an optional one fails', async () => {
    const verdict = await service.scoreTrial(
      [scorer({ type: 'exact', expected: '391' }), scorer({ type: 'regex', pattern: 'nope', required: false })],
      outcome({ finalText: '391' }),
      ctx,
    );
    expect(verdict.passed).toBe(true);
    expect(verdict.score).toBe(0.5);
  });

  it('dispatches the budget scorer with the usage the runner measured', async () => {
    const verdict = await service.scoreTrial(
      [scorer({ type: 'exact', expected: '391' }), scorer({ type: 'budget', maxTokens: 500, required: false })],
      outcome({ finalText: '391', usage: { tokens: { input: 450, output: 100 }, durationMs: 1 } }),
      ctx,
    );
    expect(verdict.results[1]).toMatchObject({ scorer: 'budget', passed: false, value: 0 });
    // An optional budget is a quality signal: it lowers the score, not the pass.
    expect(verdict).toMatchObject({ passed: true, score: 0.5 });
  });

  it('fails when a required scorer fails', async () => {
    const verdict = await service.scoreTrial(
      [scorer({ type: 'exact', expected: '391' })],
      outcome({ finalText: '1' }),
      ctx,
    );
    expect(verdict.passed).toBe(false);
  });

  it('records a scorer error instead of throwing', async () => {
    const verdict = await service.scoreTrial([scorer({ type: 'llm_judge', rubric: 'r' })], outcome(), ctx);
    expect(verdict.passed).toBe(false);
    expect(verdict.results[0]).toMatchObject({
      passed: false,
      reason: 'Scorer error: ANTHROPIC_API_KEY is not set',
      details: { scorerError: true },
    });
  });
});

describe('combineResults', () => {
  it('never passes a trial with no required scorers', () => {
    expect(combineResults([]).passed).toBe(false);
  });
});
