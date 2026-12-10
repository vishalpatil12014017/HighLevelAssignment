import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { RunScheduler } from '../../src/runner/run-scheduler.service.js';
import { waitForRun, type RunView } from '../helpers/runs.js';
import { seedExperiment, type SeedOptions } from '../helpers/seed.js';
import { createTestDatabase } from '../helpers/test-db.js';

const FAKE_HERMES = path.resolve(import.meta.dirname, 'fake-hermes.mjs');
const exact391 = [{ type: 'exact', expected: '391' }];

describe('runner automatic retries (fake Hermes)', { timeout: 60_000 }, () => {
  let dir: string;
  let app: INestApplication;
  let prisma: PrismaService;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-retry-'));
    chmodSync(FAKE_HERMES, 0o755);
    const config = new AppConfig({
      DATABASE_URL: createTestDatabase(dir),
      ANTHROPIC_API_KEY: 'test-anthropic-key',
      HERMES_BIN: FAKE_HERMES,
      HERMES_ROOT: path.join(dir, 'hermes-root'),
      TRIAL_FILES_DIR: path.join(dir, 'trials'),
      SKILLS_DIR: path.join(dir, 'skills'),
      RUNNER_CONCURRENCY: '2',
      TRIAL_KILL_GRACE_SEC: '0',
      TRIAL_MAX_RETRIES: '2',
      TRIAL_RETRY_BASE_MS: '0',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfig)
      .useValue(config)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterEach(async () => {
    const scheduler = app.get(RunScheduler);
    const active = scheduler.activeRunId;
    if (active) {
      scheduler.cancel(active);
      for (let i = 0; i < 200 && scheduler.activeRunId; i++) await sleep(50);
    }
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  const api = () => request(app.getHttpServer());
  const startRun = async (options: SeedOptions): Promise<string> => {
    const experimentId = await seedExperiment(prisma, options);
    const res = await api().post(`/api/experiments/${experimentId}/runs`).expect(202);
    return res.body.id as string;
  };
  const trialOf = (run: RunView, task: string) => {
    const trial = run.trials.find((t) => t.task === task);
    if (!trial) throw new Error(`no trial for ${task}`);
    return trial;
  };
  const trialDetail = async (id: string) => (await api().get(`/api/trials/${id}`).expect(200)).body;

  it('retries only transient failures, keeps only the final attempt, and records the attempt count', async () => {
    const run = await waitForRun(
      app,
      await startRun({
        tasks: [
          { slug: 'flaky', prompt: 'SCENARIO:flaky', scorers: exact391 },
          { slug: 'crash', prompt: 'SCENARIO:crash', scorers: exact391 },
          { slug: 'billing', prompt: 'SCENARIO:failed', scorers: exact391 },
          { slug: 'wrong', prompt: 'SCENARIO:ok', scorers: [{ type: 'exact', expected: '392' }] },
          { slug: 'hang', prompt: 'SCENARIO:hang', timeoutSec: 1, scorers: exact391 },
        ],
        configs: [{ slug: 'haiku' }],
      }),
    );
    expect(run.status).toBe('completed');

    // Crashed once, then passed: the timeline holds only the clean attempt, numbered from 0.
    const flaky = await trialDetail(trialOf(run, 'flaky').id);
    expect(flaky).toMatchObject({ status: 'passed', attempts: 2, error: null });
    expect(flaky.events.map((e: { type: string; seq: number }) => [e.seq, e.type])).toEqual([
      [0, 'system'],
      [1, 'text'],
      [2, 'result'],
    ]);
    expect(JSON.stringify(flaky.events)).not.toContain('partial output from the crashed attempt');
    const counter = path.join(dir, 'hermes-root', `flaky-t-${flaky.id}.count`);
    expect(readFileSync(counter, 'utf8')).toBe('2');

    // Crashes every time: 1 + TRIAL_MAX_RETRIES attempts, then error.
    const crash = await trialDetail(trialOf(run, 'crash').id);
    expect(crash).toMatchObject({ status: 'error', attempts: 3 });
    expect(crash.error).toContain('boom: model unavailable');

    // Permanent error, wrong answer, timeout: one attempt each.
    expect(await trialDetail(trialOf(run, 'billing').id)).toMatchObject({ status: 'error', attempts: 1 });
    expect(await trialDetail(trialOf(run, 'wrong').id)).toMatchObject({ status: 'failed', attempts: 1 });
    expect(await trialDetail(trialOf(run, 'hang').id)).toMatchObject({ status: 'timeout', attempts: 1 });
  });
});
