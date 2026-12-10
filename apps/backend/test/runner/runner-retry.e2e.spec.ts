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
// One fake attempt: 100 uncached + 600 cache read + 300 cache write input tokens, 10 output, at Haiku 5.5 prices.
const ONE_ATTEMPT_USD = (100 * 0.1 + 600 * 0.01 + 300 * 0.125 + 10 * 0.5) / 1e6;

describe('runner automatic retries (fake Hermes)', { timeout: 60_000 }, () => {
  let dir: string;
  let app: INestApplication | undefined;
  let prisma: PrismaService;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-retry-'));
    chmodSync(FAKE_HERMES, 0o755);
  });

  /** Starts the app with retries on; `env` overrides the defaults (e.g. a long backoff). */
  const boot = async (env: Record<string, string> = {}): Promise<INestApplication> => {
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
      ...env,
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfig)
      .useValue(config)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    prisma = app.get(PrismaService);
    return app;
  };

  afterEach(async () => {
    if (!app) return rmSync(dir, { recursive: true, force: true });
    const scheduler = app.get(RunScheduler);
    const active = scheduler.activeRunId;
    if (active) {
      scheduler.cancel(active);
      for (let i = 0; i < 200 && scheduler.activeRunId; i++) await sleep(50);
    }
    await app.close();
    app = undefined;
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  const api = () => request(app!.getHttpServer());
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
    await boot();
    const run = await waitForRun(
      app!,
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

  it('charges the discarded attempt too', async () => {
    await boot();
    const run = await waitForRun(
      app!,
      await startRun({
        tasks: [{ slug: 'billed', prompt: 'SCENARIO:flaky_billed', scorers: exact391 }],
        configs: [{ slug: 'haiku' }],
      }),
    );
    const trial = await trialDetail(trialOf(run, 'billed').id);
    expect(trial).toMatchObject({ status: 'passed', attempts: 2 });
    expect(trial.costUsd).toBeCloseTo(2 * ONE_ATTEMPT_USD, 12);
  });

  it('stops waiting at once on cancel, and keeps the cost of the attempt already made', async () => {
    await boot({ TRIAL_RETRY_BASE_MS: '20000' }); // a backoff of 10-20 s that the cancel must cut short
    const runId = await startRun({
      tasks: [{ slug: 'billed', prompt: 'SCENARIO:flaky_billed', scorers: exact391 }],
      configs: [{ slug: 'haiku' }],
    });
    // attempts becomes 2 just before the backoff starts.
    for (let i = 0; i < 100 && (await prisma.trial.findFirst({ where: { runId } }))?.attempts !== 2; i++) {
      await sleep(50);
    }
    const cancelledAt = Date.now();
    await api().post(`/api/runs/${runId}/cancel`).expect(202);
    const run = await waitForRun(app!, runId);
    expect(Date.now() - cancelledAt).toBeLessThan(5000);
    expect(run.status).toBe('cancelled');
    const trial = await trialDetail(run.trials[0]!.id);
    expect(trial).toMatchObject({ status: 'cancelled', attempts: 2 });
    expect(trial.costUsd).toBeCloseTo(ONE_ATTEMPT_USD, 12);
  });
});
