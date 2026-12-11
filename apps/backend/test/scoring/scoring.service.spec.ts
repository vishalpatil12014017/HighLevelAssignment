import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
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

describe('ScoringService short-circuit (skipIfRequiredFails)', () => {
  /** A judge that always grades 0.6 and counts its calls. */
  function judged(grade = 0.6) {
    const calls = { n: 0 };
    const factory = {
      create: () => ({
        grade: async () => {
          calls.n++;
          return { score: grade, reason: 'graded', usage: { inputTokens: 10, outputTokens: 5 } };
        },
      }),
    } as unknown as JudgeClientFactory;
    return { calls, service: new ScoringService(new LlmJudgeScorer(factory)) };
  }
  const exact = (required = true) => scorer({ type: 'exact', expected: '391', required });
  const regex = (required = false) => scorer({ type: 'regex', pattern: '\\d', required });
  const judge = (skipIfRequiredFails = true, required = true) =>
    scorer({ type: 'llm_judge', rubric: 'r', skipIfRequiredFails, required });

  it('does not call the judge once a required check failed, and marks it as not run', async () => {
    const { calls, service } = judged();
    const verdict = await service.scoreTrial([exact(), judge()], outcome({ finalText: '1' }), ctx);
    expect(calls.n).toBe(0);
    expect(verdict.passed).toBe(false);
    expect(verdict.results[1]).toMatchObject({
      scorer: 'llm_judge',
      passed: false,
      value: 0,
      details: { skipped: true, skippedAfter: 'exact' },
    });
    expect(verdict.results[1]!.reason).toContain('"exact" already failed');
    expect(verdict.score).toBe(0); // the mean of the one check that ran
  });

  it('runs the judge as usual when the required checks pass', async () => {
    const { calls, service } = judged();
    const verdict = await service.scoreTrial([exact(), judge()], outcome({ finalText: '391' }), ctx);
    expect(calls.n).toBe(1);
    expect(verdict.score).toBeCloseTo((1 + 0.6) / 2);
  });

  it('runs the judge when the flag is off, as before', async () => {
    const { calls, service } = judged();
    const verdict = await service.scoreTrial([exact(), judge(false)], outcome({ finalText: '1' }), ctx);
    expect(calls.n).toBe(1);
    expect(verdict.score).toBeCloseTo(0.3);
  });

  it('leaves a skipped judge out of the score instead of counting it as 0', async () => {
    const { service } = judged();
    const verdict = await service.scoreTrial([exact(), regex(), judge()], outcome({ finalText: '1' }), ctx);
    expect(verdict.score).toBe(0.5); // (0 + 1) / 2, not (0 + 1 + 0) / 3
  });

  it('never changes whether a trial passes', async () => {
    const workspaceDir = mkdtempSync(path.join(tmpdir(), 'evals-gate-'));
    try {
      const tool = (required: boolean) => scorer({ type: 'tool_call', tool: 'write_file', required });
      const command = (required: boolean) => scorer({ type: 'command', run: 'test -f out.txt', required });
      const file = (required: boolean) => scorer({ type: 'file', path: 'marker.txt', required });
      const lists = [
        [exact(), regex(true)],
        [exact(), regex(false)],
        [exact(false), regex(true)],
        [tool(true), exact()],
        [command(true), exact(false)],
        [file(true), command(false), exact()],
      ];
      for (const answer of ['391', '1', 'x']) {
        for (const list of lists) {
          for (const judgeRequired of [true, false]) {
            const run = (flag: boolean) =>
              judged().service.scoreTrial(
                [...list, judge(flag, judgeRequired)],
                outcome({ finalText: answer, workspaceDir }),
                ctx,
              );
            const [on, off] = [await run(true), await run(false)];
            expect(on.passed, `${answer} ${list.map((s) => `${s.type}:${s.required}`).join()} ${judgeRequired}`).toBe(
              off.passed,
            );
          }
        }
      }
    } finally {
      rmSync(workspaceDir, { recursive: true, force: true });
    }
  });

  it('counts a gated trial instead of excluding it when the judge is down (the judge is never called)', async () => {
    const down = new ScoringService(new LlmJudgeScorer(failingFactory));
    const off = await down.scoreTrial([exact(), judge(false)], outcome({ finalText: '1' }), ctx);
    const on = await down.scoreTrial([exact(), judge(true)], outcome({ finalText: '1' }), ctx);
    expect(off.results[1]!.details).toMatchObject({ scorerError: true }); // excluded from the report
    expect(on.results[1]!.details).toEqual({ skipped: true, skippedAfter: 'exact' }); // counted as a failure
    expect([on.passed, off.passed]).toEqual([false, false]);
  });

  it('does not skip when a required command could not even start', async () => {
    const { calls, service } = judged();
    const verdict = await service.scoreTrial(
      [scorer({ type: 'command', run: 'true' }), judge()],
      outcome({ finalText: '391', workspaceDir: '/nonexistent/workspace' }),
      ctx,
    );
    expect(verdict.results[0]!.details).toMatchObject({ startFailed: true });
    expect(calls.n).toBe(1);
  });

  it('keeps the results in task order when the judge is listed first', async () => {
    const { service } = judged();
    const verdict = await service.scoreTrial([judge(), regex(), exact()], outcome({ finalText: '1' }), ctx);
    expect(verdict.results.map((r) => r.scorer)).toEqual(['llm_judge', 'regex', 'exact']);
    expect(verdict.results[0]!.details?.skipped).toBe(true); // the exact check ran first, though listed last
  });

  it('does not skip for a failed optional check or a broken scorer', async () => {
    const optional = judged();
    const never = scorer({ type: 'regex', pattern: '^nope$', required: false });
    const verdict = await optional.service.scoreTrial([exact(), never, judge()], outcome({ finalText: '391' }), ctx);
    expect(optional.calls.n).toBe(1);
    expect(verdict.results[2]!.details?.skipped).toBeUndefined();

    // A required check that throws is a scorer error, not evidence about the agent: no skip.
    const broken = judged();
    type Runner = { run: (def: { type: string }, ...rest: unknown[]) => Promise<unknown> };
    const target = broken.service as unknown as Runner;
    const run = target.run.bind(broken.service);
    vi.spyOn(target, 'run').mockImplementation((def, ...rest) =>
      def.type === 'exact' ? Promise.reject(new Error('boom')) : run(def, ...rest),
    );
    const errored = await broken.service.scoreTrial([exact(), judge()], outcome({ finalText: '391' }), ctx);
    expect(errored.results[0]!.details).toMatchObject({ scorerError: true });
    expect(broken.calls.n).toBe(1);
  });

  it('skips after a failed required command, keeping the command output', async () => {
    const { calls, service } = judged();
    const workspaceDir = mkdtempSync(path.join(tmpdir(), 'evals-gate-'));
    try {
      const verdict = await service.scoreTrial(
        [scorer({ type: 'command', run: 'echo failing tests; exit 1' }), judge()],
        outcome({ finalText: '391', workspaceDir }),
        ctx,
      );
      expect(calls.n).toBe(0);
      expect(JSON.stringify(verdict.results[0]!.details)).toContain('failing tests');
    } finally {
      rmSync(workspaceDir, { recursive: true, force: true });
    }
  });

  it('keeps file and command checks in task order, so a file check before a command sees the workspace as it was', async () => {
    const { service } = judged();
    const workspaceDir = mkdtempSync(path.join(tmpdir(), 'evals-gate-'));
    try {
      const verdict = await service.scoreTrial(
        [
          scorer({ type: 'file', path: 'out.txt', equals: 'hi' }),
          scorer({ type: 'command', run: 'echo hi > out.txt' }),
        ],
        outcome({ workspaceDir }),
        ctx,
      );
      expect(verdict.results.map((r) => r.passed)).toEqual([false, true]);
    } finally {
      rmSync(workspaceDir, { recursive: true, force: true });
    }
  });

  it('still runs file checks after the commands they depend on', async () => {
    const { service } = judged();
    const workspaceDir = mkdtempSync(path.join(tmpdir(), 'evals-gate-'));
    try {
      const verdict = await service.scoreTrial(
        [
          scorer({ type: 'command', run: 'echo hi > out.txt' }),
          scorer({ type: 'file', path: 'out.txt', equals: 'hi' }),
        ],
        outcome({ workspaceDir }),
        ctx,
      );
      expect(verdict.passed).toBe(true);
    } finally {
      rmSync(workspaceDir, { recursive: true, force: true });
    }
  });
});
