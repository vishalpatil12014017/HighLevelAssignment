import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { RunScheduler } from '../../src/runner/run-scheduler.service.js';
import { TrialRunner } from '../../src/runner/trial-runner.service.js';
import { waitForRun } from '../helpers/runs.js';
import { seedExperiment, type SeedOptions } from '../helpers/seed.js';
import { createTestDatabase } from '../helpers/test-db.js';

const FAKE_HERMES = path.resolve(import.meta.dirname, 'fake-hermes.mjs');
const exact391 = [{ type: 'exact', expected: '391' }];
const hang = (n: number, timeoutSec = 60) =>
  Array.from({ length: n }, (_, i) => ({ slug: `hang${i}`, prompt: 'SCENARIO:hang', timeoutSec, scorers: exact391 }));

describe('concurrent runs (fake Hermes)', { timeout: 60_000 }, () => {
  let dir: string;
  let app: INestApplication;
  let prisma: PrismaService;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-concurrent-'));
    chmodSync(FAKE_HERMES, 0o755);
    const config = new AppConfig({
      DATABASE_URL: createTestDatabase(dir),
      ANTHROPIC_API_KEY: 'test-anthropic-key',
      OPENROUTER_API_KEY: 'test-openrouter-key',
      HERMES_BIN: FAKE_HERMES,
      HERMES_ROOT: path.join(dir, 'hermes-root'),
      TRIAL_FILES_DIR: path.join(dir, 'trials'),
      SKILLS_DIR: path.join(dir, 'skills'),
      RUNNER_CONCURRENCY: '2',
      MAX_CONCURRENT_RUNS: '2',
      TRIAL_KILL_GRACE_SEC: '0',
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
    for (const id of scheduler.activeRunIds) scheduler.cancel(id);
    for (let i = 0; i < 200 && scheduler.activeRunIds.length > 0; i++) await sleep(50);
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  const api = () => request(app.getHttpServer());
  const start = async (options: SeedOptions): Promise<string> => {
    const experimentId = await seedExperiment(prisma, options);
    return (await api().post(`/api/experiments/${experimentId}/runs`).expect(202)).body.id as string;
  };
  const running = async (runId: string) =>
    (await api().get(`/api/runs/${runId}`).expect(200)).body.counts.running as number;
  const until = async (check: () => Promise<boolean>, what: string) => {
    for (let i = 0; i < 200; i++) {
      if (await check()) return;
      await sleep(25);
    }
    throw new Error(`timed out waiting for ${what}`);
  };
  const hermesCalls = () =>
    readFileSync(path.join(dir, 'hermes-root', 'fake-calls.log'), 'utf8')
      .trim()
      .split('\n');

  it('runs a second experiment while the first is still going, without touching its gateway or profiles', async () => {
    const slow = await start({ tasks: hang(1), configs: [{ slug: 'haiku' }] });
    await until(async () => (await running(slow)) === 1, 'the slow run to start its trial');
    const slowTrial = (await prisma.trial.findFirstOrThrow({ where: { runId: slow } })).id;
    const slowProfile = path.join(dir, 'hermes-root', 'profiles', `t-${slowTrial}`);
    // A trial is marked running just before its profile is written: wait for the profile itself.
    await until(async () => existsSync(slowProfile), 'the slow trial profile to be written');

    const quick = await start({
      tasks: [{ slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 }],
      configs: [{ slug: 'sonnet', model: 'claude-sonnet-5-5' }],
    });
    const done = await waitForRun(app, quick);
    expect(done).toMatchObject({ status: 'completed', counts: expect.objectContaining({ passed: 1 }) });

    // The quick run came and went; the slow one is untouched: still running, profile still there,
    // and the gateway was stopped only when the first run started (none while another was active).
    expect(await running(slow)).toBe(1);
    expect(existsSync(slowProfile)).toBe(true);
    expect(hermesCalls().filter((c) => c === 'gateway stop')).toHaveLength(1);

    await api().post(`/api/runs/${slow}/cancel`).expect(202);
    expect((await waitForRun(app, slow)).status).toBe('cancelled');
    // Last run out stops the gateway and sweeps every trial profile.
    expect(hermesCalls().filter((c) => c === 'gateway stop')).toHaveLength(2);
    expect(existsSync(slowProfile)).toBe(false);
  });

  it('refuses a run beyond MAX_CONCURRENT_RUNS', async () => {
    await start({ tasks: hang(1), configs: [{ slug: 'haiku' }] });
    await start({ tasks: hang(1), configs: [{ slug: 'sonnet', model: 'claude-sonnet-5-5' }] });
    const experimentId = await seedExperiment(prisma, {
      tasks: hang(1),
      configs: [{ slug: 'opus', model: 'claude-opus-5-5' }],
    });
    const res = await api().post(`/api/experiments/${experimentId}/runs`).expect(409);
    expect(res.body.message).toContain('MAX_CONCURRENT_RUNS');
    expect(await prisma.run.count({ where: { experimentId } })).toBe(0);
  });

  it('keeps all runs together within RUNNER_CONCURRENCY trials, and gives a later run its fair share', async () => {
    // 2 slots in total. The first run alone could use both for all 4 of its trials.
    const first = await start({ tasks: hang(4, 1), configs: [{ slug: 'haiku' }] });
    await until(async () => (await running(first)) === 2, 'the first run to take both slots');
    const second = await start({ tasks: hang(2, 1), configs: [{ slug: 'sonnet', model: 'claude-sonnet-5-5' }] });

    let peak = 0;
    let firstStillWaitingWhenSecondStarted: number | null = null;
    while (true) {
      const [a, b] = await Promise.all(
        [first, second].map(async (id) => (await api().get(`/api/runs/${id}`).expect(200)).body),
      );
      peak = Math.max(peak, a.counts.running + b.counts.running);
      if (b.counts.running > 0 && firstStillWaitingWhenSecondStarted === null) {
        firstStillWaitingWhenSecondStarted = a.counts.queued;
      }
      if ([a, b].every((r) => ['completed', 'cancelled', 'failed'].includes(r.status))) break;
      await sleep(10);
    }
    expect(peak).toBeLessThanOrEqual(2);
    // The first freed slot went to the second run (holding none) although the first run still had
    // trials waiting for one. Plain first-come-first-served would have started all of those first.
    expect(firstStillWaitingWhenSecondStarted).toBeGreaterThan(0);
    for (const id of [first, second]) {
      expect((await waitForRun(app, id)).counts).toMatchObject({ timeout: id === first ? 4 : 2, running: 0 });
    }
  });

  it('never installs a Hermes package while another run is in progress', async () => {
    // OpenRouter needs no extra package; Anthropic needs one that is not installed yet.
    const busy = await start({ tasks: hang(1), configs: [{ slug: 'or', provider: 'openrouter', model: 'x/y' }] });
    await until(async () => (await running(busy)) === 1, 'the first run to start its trial');

    const needsInstall = await waitForRun(
      app,
      await start({ tasks: [{ slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 }], configs: [{ slug: 'haiku' }] }),
    );
    expect(needsInstall.status).toBe('failed');
    expect(needsInstall.error).toContain('can only be installed while no other run is in progress');
    expect(hermesCalls()).not.toContain('pm install --extra anthropic');
    expect(await running(busy)).toBe(1); // untouched

    await api().post(`/api/runs/${busy}/cancel`).expect(202);
    await waitForRun(app, busy);
    // The failed setup counted itself out again: the last run out stopped the gateway ...
    expect(hermesCalls().filter((c) => c === 'gateway stop')).toHaveLength(2);
    // ... and alone, the same run installs the package and passes.
    const alone = await waitForRun(
      app,
      await start({
        tasks: [{ slug: 'ok2', prompt: 'SCENARIO:ok', scorers: exact391 }],
        configs: [{ slug: 'haiku2' }],
      }),
    );
    expect(alone.status).toBe('completed');
    expect(hermesCalls()).toContain('pm install --extra anthropic');
  });

  it("when a lane fails, waits for the run's other lanes before tearing down", async () => {
    const trials = app.get(TrialRunner);
    const real = trials.run.bind(trials);
    vi.spyOn(trials, 'run').mockImplementation(async (job, judge, signal) => {
      if (job.task.slug === 'boom') throw new Error('lane exploded');
      await sleep(300); // still working when the failing lane has already given up
      return real(job, judge, signal);
    });
    const runId = await start({
      tasks: ['boom', 'a', 'b'].map((slug) => ({ slug, prompt: 'SCENARIO:ok', scorers: exact391 })),
      configs: [{ slug: 'haiku' }],
    });
    const run = await waitForRun(app, runId);
    expect(run).toMatchObject({ status: 'failed', error: 'lane exploded' });
    const rows = await prisma.trial.findMany({ where: { runId } });
    const finished = await prisma.run.findUniqueOrThrow({ where: { id: runId } });
    // The other lanes ran to the end, and the run was closed only after them.
    expect(rows.filter((t) => t.status === 'passed')).toHaveLength(2);
    for (const t of rows.filter((r) => r.finishedAt)) {
      expect(finished.finishedAt!.getTime()).toBeGreaterThanOrEqual(t.finishedAt!.getTime());
    }
  });
});
