import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { ScorerOf } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../../src/catalog/catalog-loader.js';
import { AppConfig } from '../../src/config/app-config.js';
import { loadRootEnv, REPO_ROOT } from '../../src/config/paths.js';
import { JudgeClientFactory } from '../../src/scoring/judge/judge-client.factory.js';
import { LlmJudgeScorer } from '../../src/scoring/scorers/llm-judge.scorer.js';
import { outcome, scorer } from './helpers.js';

/** Calls the real judge API (two small requests). Runs only with RUN_LIVE_TESTS=1. */
describe.skipIf(process.env.RUN_LIVE_TESTS !== '1')('LLM judge (live API)', () => {
  it('passes a clearly correct answer and fails a clearly wrong one', async () => {
    loadRootEnv();
    const config = new AppConfig();
    const judge = new LlmJudgeScorer(new JudgeClientFactory(config));
    const def = scorer({ type: 'llm_judge', rubric: 'The answer states that the capital of France is Paris.' });
    const prompt = 'What is the capital of France?';

    const good = await judge.score(def, outcome({ prompt, finalText: 'Paris.' }), { judge: config.judge });
    const bad = await judge.score(def, outcome({ prompt, finalText: 'Lyon.' }), { judge: config.judge });

    console.info('live judge:', {
      good: [good.value, good.reason],
      bad: [bad.value, bad.reason],
      usage: [good.details?.usage, bad.details?.usage],
    });
    expect(good.passed).toBe(true);
    expect(bad.passed).toBe(false);
  }, 120_000);

  /**
   * The graded suite's writing tasks: the real judge must pass each reference answer, and fail
   * an incident report that gets the numbers wrong and blames the wrong service.
   */
  it("passes the writing tasks' reference answers and fails a wrong incident report", async () => {
    loadRootEnv();
    const config = new AppConfig();
    const judge = new LlmJudgeScorer(new JudgeClientFactory(config));
    const graded = (await loadCatalog(REPO_ROOT)).suites.find((s) => s.slug === 'graded')!;
    const writing = graded.tasks.filter((t) => t.slug.endsWith('-writing'));
    expect(writing.map((t) => t.slug)).toEqual(['easy-writing', 'medium-writing', 'hard-writing']);

    const grade = (task: (typeof writing)[number], finalText: string) =>
      judge.score(
        task.scorers.find((s) => s.type === 'llm_judge') as ScorerOf<'llm_judge'>,
        outcome({ prompt: task.prompt, finalText, fixtures: task.fixtures }),
        {
          judge: config.judge,
        },
      );
    for (const task of writing) {
      const reference = readFileSync(
        path.join(REPO_ROOT, 'tasks', 'graded', task.slug, 'reference', 'answer.txt'),
        'utf8',
      );
      const result = await grade(task, reference);
      console.info(`live judge ${task.slug} reference:`, result.value, result.reason);
      expect(result.passed, task.slug).toBe(true);
    }
    const hard = writing.find((t) => t.slug === 'hard-writing')!;
    const wrong = await grade(
      hard,
      'On 12 May the email service failed between 13:00 and 16:00 UTC, so about half of all customers could not ' +
        'check out. Engineers restarted the email servers and everything went back to normal.',
    );
    console.info('live judge hard-writing wrong report:', wrong.value, wrong.reason);
    expect(wrong.passed).toBe(false);
  }, 300_000);
});
