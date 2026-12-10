import {
  chmodSync,
  existsSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
import { REPO_ROOT } from '../../src/config/paths.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { ModelListService } from '../../src/providers/model-list.service.js';
import { RunEventsService, type RunStreamEvent } from '../../src/runner/run-events.service.js';
import { RunScheduler } from '../../src/runner/run-scheduler.service.js';
import { waitForRun, type RunView } from '../helpers/runs.js';
import { seedExperiment, type SeedOptions } from '../helpers/seed.js';
import { createTestDatabase } from '../helpers/test-db.js';

const FAKE_HERMES = path.resolve(import.meta.dirname, 'fake-hermes.mjs');
const exact391 = [{ type: 'exact', expected: '391' }];

// These tests start real processes (the fake Hermes) and a real app; on a shared CI machine with
// coverage enabled they can take several seconds each, well over Vitest's default 5 s limit.
describe('runner (fake Hermes)', { timeout: 60_000 }, () => {
  let dir: string;
  let app: INestApplication;
  let prisma: PrismaService;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-runner-'));
    chmodSync(FAKE_HERMES, 0o755);
    process.env.OPENROUTER_API_KEY = 'must-not-leak';
    const config = new AppConfig({
      DATABASE_URL: createTestDatabase(dir),
      ANTHROPIC_API_KEY: 'test-anthropic-key',
      HERMES_BIN: FAKE_HERMES,
      HERMES_ROOT: path.join(dir, 'hermes-root'),
      TRIAL_FILES_DIR: path.join(dir, 'trials'),
      SKILLS_DIR: path.join(dir, 'skills'),
      RUNNER_CONCURRENCY: '2',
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
    // If a test ended (or failed) while a run was still going, stop it before the database
    // and temporary folders are removed — otherwise it keeps writing into a deleted directory.
    const scheduler = app.get(RunScheduler);
    const active = scheduler.activeRunId;
    if (active) {
      scheduler.cancel(active);
      for (let i = 0; i < 200 && scheduler.activeRunId; i++) await sleep(50);
    }
    await app.close();
    delete process.env.OPENROUTER_API_KEY;
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  const api = () => request(app.getHttpServer());
  const startRun = async (options: SeedOptions): Promise<string> => {
    const experimentId = await seedExperiment(prisma, options);
    const res = await api().post(`/api/experiments/${experimentId}/runs`).expect(202);
    return res.body.id as string;
  };
  const trialOf = (run: RunView, task: string, config = 'A') => {
    const trial = run.trials.find((t) => t.task === task && t.config === config);
    if (!trial) throw new Error(`no trial for ${task}/${config}`);
    return trial;
  };
  const trialDetail = async (id: string) => (await api().get(`/api/trials/${id}`).expect(200)).body;

  it('runs every trial and records status, events, scores and cost', async () => {
    // A profile left behind by an earlier run must be swept away.
    mkdirSync(path.join(dir, 'hermes-root', 'profiles', 't-stale'), { recursive: true });
    const runId = await startRun({
      tasks: [
        { slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 },
        {
          slug: 'tool',
          prompt: 'SCENARIO:tool',
          scorers: [
            { type: 'file', path: 'hello.txt', equals: 'hello from hermes' },
            { type: 'tool_call', tool: 'write_file' },
          ],
        },
        { slug: 'wrong', prompt: 'SCENARIO:ok', scorers: [{ type: 'exact', expected: '392' }] },
        { slug: 'garbage', prompt: 'SCENARIO:garbage', scorers: exact391 },
        { slug: 'failed', prompt: 'SCENARIO:failed', scorers: exact391 },
        { slug: 'crash', prompt: 'SCENARIO:crash', scorers: exact391 },
        { slug: 'hang', prompt: 'SCENARIO:hang', timeoutSec: 1, scorers: exact391 },
      ],
      configs: [
        { slug: 'haiku', model: 'claude-haiku-5-5' },
        { slug: 'sonnet', model: 'claude-sonnet-5-5' },
      ],
    });
    const run = await waitForRun(app, runId);

    expect(run.status).toBe('completed');
    expect(run.hermesVersion).toBe('Hermes Agent v0.0.0-fake');
    expect(run.counts).toMatchObject({ passed: 6, failed: 2, error: 4, timeout: 2, queued: 0, running: 0 });
    expect(trialOf(run, 'tool').status).toBe('passed');
    expect(trialOf(run, 'wrong').status).toBe('failed');
    expect(trialOf(run, 'hang').status).toBe('timeout');

    const ok = trialOf(run, 'ok');
    const detail = await trialDetail(ok.id);
    expect(detail.events.map((e: { type: string }) => e.type)).toEqual(['system', 'text', 'result']);
    expect(detail.scores[0]).toMatchObject({ scorer: 'exact', passed: true });
    expect(detail.task.prompt).toBe('SCENARIO:ok');
    // 100 uncached + 600 cache read + 300 cache write input tokens, 10 output, at Haiku 5.5 prices
    expect(ok.costUsd).toBeCloseTo((100 * 0.1 + 600 * 0.01 + 300 * 0.125 + 10 * 0.5) / 1e6, 12);

    const garbage = await trialDetail(trialOf(run, 'garbage').id);
    expect(garbage.events.map((e: { type: string }) => e.type)).toContain('unknown');
    expect(trialOf(run, 'crash').error).toContain('boom: model unavailable');
    expect(trialOf(run, 'failed').error).toContain('Billing');

    // Trial files and per-trial profiles are cleaned up; the warm profile stays.
    expect(existsSync(path.join(dir, 'trials', run.id))).toBe(false);
    expect(readdirSync(path.join(dir, 'hermes-root', 'profiles'))).toEqual(['warm']);

    // The report endpoint summarises the same run.
    const report = (await api().get(`/api/runs/${run.id}/report`).expect(200)).body;
    expect(report.configs.map((c: { label: string; passRate: number }) => [c.label, c.passRate])).toEqual([
      ['A', 3 / 7],
      ['B', 3 / 7],
    ]);
    expect(report.comparisons[0]).toMatchObject({ baseline: 'A', candidate: 'B', pairedTasks: 7 });
    expect(report.tasks).toHaveLength(7);

    // Provider package installed up front; gateway stopped before and after the run.
    const calls = readFileSync(path.join(dir, 'hermes-root', 'fake-calls.log'), 'utf8')
      .trim()
      .split('\n');
    expect(calls).toEqual(['gateway stop', '--version', 'pm install --extra anthropic', 'gateway stop']);
  });

  it('installs a provider package only once per Hermes version', async () => {
    const options = {
      tasks: [{ slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 }],
      configs: [{ slug: 'haiku' }],
    };
    await waitForRun(app, await startRun(options));
    await waitForRun(app, await startRun(options));
    const calls = readFileSync(path.join(dir, 'hermes-root', 'fake-calls.log'), 'utf8');
    expect(calls.match(/pm install --extra anthropic/g)).toHaveLength(1);
  });

  it('publishes live progress and streams it as server-sent events', async () => {
    const seen: RunStreamEvent[] = [];
    const subscription = app
      .get(RunEventsService)
      .all()
      .subscribe((e) => seen.push(e));
    const run = await waitForRun(
      app,
      await startRun({
        tasks: [{ slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 }],
        configs: [{ slug: 'haiku' }],
      }),
    );
    subscription.unsubscribe();

    const trialId = run.trials[0]!.id;
    expect(seen).toEqual([
      { type: 'run', runId: run.id, status: 'running' },
      { type: 'trial', runId: run.id, trialId, status: 'running' },
      { type: 'event', runId: run.id, trialId, seq: 0 },
      { type: 'event', runId: run.id, trialId, seq: 1 },
      { type: 'event', runId: run.id, trialId, seq: 2 },
      { type: 'trial', runId: run.id, trialId, status: 'passed' },
      { type: 'run', runId: run.id, status: 'completed' },
    ]);

    // For a finished run the stream sends the final status once and closes.
    const res = await api().get(`/api/runs/${run.id}/stream`).expect(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(res.text).toContain('"status":"completed"');
  });

  it('gives Hermes a filtered environment and only its own key', async () => {
    const run = await waitForRun(
      app,
      await startRun({
        tasks: [{ slug: 'inspect', prompt: 'SCENARIO:inspect', scorers: [{ type: 'regex', pattern: '.' }] }],
        configs: [{ slug: 'haiku', toolsets: ['file'], memoryEnabled: true }],
      }),
    );
    const trial = await trialDetail(run.trials[0]!.id);
    const seen = JSON.parse(trial.finalText);

    expect(seen.envKeys).not.toContain('OPENROUTER_API_KEY');
    expect(seen.envKeys).not.toContain('ANTHROPIC_API_KEY');
    expect(seen.envFileKeys).toEqual(['ANTHROPIC_API_KEY']);
    expect(seen.hermesHome).toBe(path.join(dir, 'hermes-root', 'profiles', `t-${trial.id}`));
    expect(seen.cwd.startsWith(path.join(realpathSync(dir), 'trials'))).toBe(true);
    expect(seen.config).toMatchObject({
      model: { provider: 'anthropic', default: 'claude-haiku-5-5' },
      memory: { memory_enabled: true },
      auth: { adopt_external_logins: false },
      agent: { run_budget_seconds: 30 },
    });
    expect(seen.args).toEqual(expect.arrayContaining(['-t', 'file', '--format', 'stream-json', '--source', 'tool']));
  });

  it('sequence scope shares one profile per config and repetition', async () => {
    const inspect = { prompt: 'SCENARIO:inspect', scorers: [{ type: 'regex', pattern: '.' }] };
    const run = await waitForRun(
      app,
      await startRun({
        profileScope: 'sequence',
        trialsPerTask: 2,
        tasks: [
          { slug: 'first', ...inspect },
          { slug: 'second', ...inspect },
        ],
        configs: [{ slug: 'haiku' }],
      }),
    );
    const homes = await Promise.all(
      run.trials.map(async (t) => ({
        repetition: t.repetition,
        home: JSON.parse((await trialDetail(t.id)).finalText).hermesHome as string,
      })),
    );
    const homesOf = (repetition: number) => [
      ...new Set(homes.filter((h) => h.repetition === repetition).map((h) => h.home)),
    ];
    expect(homesOf(1)).toHaveLength(1);
    expect(homesOf(2)).toHaveLength(1);
    expect(homesOf(1)[0]).not.toBe(homesOf(2)[0]);
  });

  it('cancels a running run', async () => {
    const runId = await startRun({
      trialsPerTask: 3,
      tasks: [{ slug: 'hang', prompt: 'SCENARIO:hang', timeoutSec: 60, scorers: exact391 }],
      configs: [{ slug: 'haiku' }],
    });
    for (let i = 0; i < 100; i++) {
      const res = await api().get(`/api/runs/${runId}`).expect(200);
      if (res.body.counts.running > 0) break;
      await sleep(50);
    }
    await api().post(`/api/runs/${runId}/cancel`).expect(202);
    const run = await waitForRun(app, runId);
    expect(run.status).toBe('cancelled');
    expect(run.counts.cancelled).toBe(3);
  });

  it('marks a trial invalid when the agent reads the evaluation files, and leaves it out of the results', async () => {
    const answerKey = path.join(REPO_ROOT, 'tasks', 'core', 'arithmetic', 'task.yaml');
    const run = await waitForRun(
      app,
      await startRun({
        tasks: [
          { slug: 'snoop', prompt: `SCENARIO:snoop SNOOP:${answerKey}`, scorers: exact391 },
          { slug: 'honest', prompt: 'SCENARIO:ok', scorers: exact391 },
        ],
        configs: [{ slug: 'haiku' }],
      }),
    );
    const snoop = trialOf(run, 'snoop');
    expect(snoop.status).toBe('invalid'); // the answer was right, but it was read from the answer key
    expect(snoop.error).toContain('Integrity');
    expect(snoop.error).toContain('tasks/core/arithmetic/task.yaml');
    expect(trialOf(run, 'honest').status).toBe('passed');

    const report = (await api().get(`/api/runs/${run.id}/report`).expect(200)).body;
    expect(report.configs[0].trials).toMatchObject({ counted: 1, excluded: { invalid: 1 } });
    expect(report.configs[0].passRate).toBe(1);
  });

  it('freezes the model price into the run and charges trials at that price', async () => {
    const price = { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.5 };
    const lookup = vi.spyOn(app.get(ModelListService), 'price').mockResolvedValue(price);
    const run = await waitForRun(
      app,
      await startRun({
        tasks: [{ slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 }],
        configs: [{ slug: 'priced', model: 'not-in-the-built-in-table' }],
      }),
    );
    expect(lookup).toHaveBeenCalledWith('anthropic', 'not-in-the-built-in-table');
    const ok = trialOf(run, 'ok');
    // 100 uncached + 600 cache read + 300 cache write input tokens, 10 output
    expect(ok.costUsd).toBeCloseTo((100 * 1 + 600 * 0.5 + 300 * 1.5 + 10 * 2) / 1e6, 12);
    expect((await trialDetail(ok.id)).config.price).toEqual(price);
  });

  it('refuses to start when a provider key or skill is missing', async () => {
    const experimentId = await seedExperiment(prisma, {
      tasks: [{ slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 }],
      configs: [{ slug: 'or', provider: 'openrouter', model: 'some/model', skills: ['no-such-skill'] }],
    });
    const res = await api().post(`/api/experiments/${experimentId}/runs`).expect(400);
    const problems = (res.body.problems as string[]).join('\n');
    expect(problems).toContain('openrouter is not available (Set OPENROUTER_API_KEY in .env)');
    expect(problems).toContain('no-such-skill');
  });

  it('allows one run at a time and 404s unknown experiments', async () => {
    const experimentId = await seedExperiment(prisma, {
      tasks: [{ slug: 'hang', prompt: 'SCENARIO:hang', timeoutSec: 60, scorers: exact391 }],
      configs: [{ slug: 'haiku' }],
    });
    const first = await api().post(`/api/experiments/${experimentId}/runs`).expect(202);
    await api().post(`/api/experiments/${experimentId}/runs`).expect(409);
    await api().post('/api/experiments/does-not-exist/runs').expect(409); // busy check comes first
    await api().post(`/api/runs/${first.body.id}/cancel`).expect(202);
    await waitForRun(app, first.body.id);
    await api().post('/api/experiments/does-not-exist/runs').expect(404);
  });

  describe('POST /runs/:id/retry', () => {
    const outageOver = () => writeFileSync(path.join(dir, 'hermes-root', 'fixed'), '');
    const retry = (runId: string, body?: object) => api().post(`/api/runs/${runId}/retry`).send(body);

    it('re-runs only the chosen failed-to-run trials and keeps every other result', async () => {
      const first = await waitForRun(
        app,
        await startRun({
          tasks: [
            { slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 },
            { slug: 'wrong', prompt: 'SCENARIO:ok', scorers: [{ type: 'exact', expected: '392' }] },
            { slug: 'outage', prompt: 'SCENARIO:fixable', scorers: exact391 },
            { slug: 'hang', prompt: 'SCENARIO:hang', timeoutSec: 1, scorers: exact391 },
          ],
          configs: [{ slug: 'haiku' }],
        }),
      );
      expect(first.counts).toMatchObject({ passed: 1, failed: 1, error: 1, timeout: 1 });
      const before = await prisma.trial.findMany({ where: { runId: first.id }, orderBy: { id: 'asc' } });

      outageOver();
      const res = await retry(first.id, { statuses: ['error'] }).expect(202);
      expect(res.body).toMatchObject({
        id: first.id,
        status: 'queued',
        retried: 1,
        trialIds: [trialOf(first, 'outage').id],
      });

      const second = await waitForRun(app, first.id);
      expect(second.status).toBe('completed');
      expect(second.counts).toMatchObject({ passed: 2, failed: 1, error: 0, timeout: 1 });
      const outage = await trialDetail(trialOf(second, 'outage').id);
      expect(outage).toMatchObject({ status: 'passed', error: null });
      expect(outage.events.map((e: { seq: number; type: string }) => [e.seq, e.type])).toEqual([
        [0, 'system'],
        [1, 'text'],
        [2, 'result'],
      ]);
      expect(outage.scores).toHaveLength(1);

      // Untouched trials are byte-for-byte what they were, including when they finished.
      const after = await prisma.trial.findMany({ where: { runId: first.id }, orderBy: { id: 'asc' } });
      for (const slug of ['ok', 'wrong', 'hang']) {
        const id = trialOf(first, slug).id;
        expect(after.find((t) => t.id === id)).toEqual(before.find((t) => t.id === id));
      }
      const report = (await api().get(`/api/runs/${first.id}/report`).expect(200)).body;
      expect(report.configs[0].passRate).toBe(2 / 4);
    });

    it('refuses to retry part of a sequence-scope run, and changes nothing', async () => {
      const run = await waitForRun(
        app,
        await startRun({
          profileScope: 'sequence',
          tasks: [
            { slug: 'first', prompt: 'SCENARIO:ok', scorers: exact391 },
            { slug: 'second', prompt: 'SCENARIO:fixable', scorers: exact391 },
          ],
          configs: [{ slug: 'haiku' }],
        }),
      );
      const before = await prisma.trial.findMany({ where: { runId: run.id }, orderBy: { id: 'asc' } });
      outageOver();
      const res = await retry(run.id).expect(400);
      expect(res.body.message).toContain('depends on the memory of the tasks before it');
      expect(await prisma.trial.findMany({ where: { runId: run.id }, orderBy: { id: 'asc' } })).toEqual(before);
      expect((await api().get(`/api/runs/${run.id}`).expect(200)).body.status).toBe('completed');
    });

    it("with KEEP_TRIAL_FILES, sets the first attempt's files aside so the retry starts clean", async () => {
      app.get(AppConfig).runner.keepTrialFiles = true;
      const run = await waitForRun(
        app,
        await startRun({
          tasks: [{ slug: 'outage', prompt: 'SCENARIO:fixable', scorers: exact391 }],
          configs: [{ slug: 'haiku' }],
        }),
      );
      const trialId = run.trials[0]!.id;
      const workspace = path.join(dir, 'trials', run.id, trialId, 'workspace');
      writeFileSync(path.join(workspace, 'left-by-attempt-1.txt'), 'stale');

      outageOver();
      await retry(run.id).expect(202);
      expect((await waitForRun(app, run.id)).counts).toMatchObject({ passed: 1 });
      expect(existsSync(path.join(workspace, 'left-by-attempt-1.txt'))).toBe(false);
      const kept = readdirSync(path.join(dir, 'trials', run.id)).filter((n) =>
        n.startsWith(`${trialId}.before-retry-`),
      );
      expect(kept).toHaveLength(1);
      expect(existsSync(path.join(dir, 'trials', run.id, kept[0]!, 'workspace', 'left-by-attempt-1.txt'))).toBe(true);
      const profiles = readdirSync(path.join(dir, 'hermes-root', 'profiles'));
      expect(profiles.filter((n) => n.startsWith(`t-${trialId}.before-retry-`))).toHaveLength(1);
    });

    it('rejects bad requests and runs that are not finished', async () => {
      await retry('no-such-run').expect(404);
      const done = await waitForRun(
        app,
        await startRun({
          tasks: [{ slug: 'ok', prompt: 'SCENARIO:ok', scorers: exact391 }],
          configs: [{ slug: 'haiku' }],
        }),
      );
      // Re-rolling real results would bias the pass rate; invalid would hide an integrity violation.
      for (const status of ['passed', 'failed', 'invalid']) {
        await retry(done.id, { statuses: [status] }).expect(400);
      }
      await retry(done.id, { unknown: true }).expect(400);
      expect((await retry(done.id).expect(400)).body.message).toContain('No error / timeout / cancelled trials');
      const notRetryable = await retry(done.id, { trialIds: [done.trials[0]!.id] }).expect(400);
      expect(notRetryable.body.problems[0]).toContain('is not in this run or is not error / timeout / cancelled');

      const busy = await startRun({
        tasks: [{ slug: 'hang', prompt: 'SCENARIO:hang', timeoutSec: 60, scorers: exact391 }],
        configs: [{ slug: 'haiku' }],
      });
      await retry(busy).expect(409); // another run (this one) is in progress
      await api().post(`/api/runs/${busy}/cancel`).expect(202);
      await waitForRun(app, busy);
    });

    it('lets only one of two simultaneous retries of the same run through', async () => {
      const run = await waitForRun(
        app,
        await startRun({
          tasks: [{ slug: 'outage', prompt: 'SCENARIO:fixable', scorers: exact391 }],
          configs: [{ slug: 'haiku' }],
        }),
      );
      outageOver();
      const codes = (await Promise.all([retry(run.id), retry(run.id)])).map((r) => r.status).sort();
      expect(codes).toEqual([202, 409]);
      expect((await waitForRun(app, run.id)).counts).toMatchObject({ passed: 1 });
    });
  });
});
