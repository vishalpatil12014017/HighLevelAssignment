import { CreateTaskSchema } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { TaskDraftService } from '../../src/authoring/task-draft.service.js';
import { AppConfig } from '../../src/config/app-config.js';
import { loadRootEnv } from '../../src/config/paths.js';
import { ModelListService } from '../../src/providers/model-list.service.js';
import { JudgeClientFactory } from '../../src/scoring/judge/judge-client.factory.js';

/**
 * Drafts one task with the real default judge model (JUDGE_PROVIDER / JUDGE_MODEL), which also
 * proves the provider accepts the draft schema. About one to two cents. Runs only with RUN_LIVE_TESTS=1.
 */
describe.skipIf(process.env.RUN_LIVE_TESTS !== '1')('Task drafts (live API)', () => {
  it('drafts a valid task with a starting file from a plain message', async () => {
    loadRootEnv();
    const config = new AppConfig();
    const drafts = new TaskDraftService(config, new JudgeClientFactory(config), new ModelListService(config));
    const res = await drafts.draft({
      ...config.judge,
      message:
        'Give the agent a small CSV of five orders (id, customer, amount) and ask for the total amount. ' +
        'Also check that the answer explains how it was computed.',
    });

    console.info(
      'live draft:',
      JSON.stringify({ ...res, draft: { ...res.draft, fixtures: res.draft.fixtures.map((f) => f.path) } }),
    );
    expect(res.problems).toEqual([]);
    expect(res.draft.fixtures.length).toBeGreaterThan(0);
    expect(res.draft.task.scorers.some((s) => s.required)).toBe(true);
    expect(CreateTaskSchema.safeParse({ suite: 'core', ...res.draft }).success).toBe(true);
  }, 300_000);
});
