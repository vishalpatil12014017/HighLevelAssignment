import { describe, expect, it } from 'vitest';
import { AppConfig } from '../../src/config/app-config.js';
import { loadRootEnv } from '../../src/config/paths.js';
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
});
