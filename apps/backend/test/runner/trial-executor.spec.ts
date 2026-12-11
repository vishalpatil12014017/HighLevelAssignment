import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SnapshotConfig, SnapshotTask } from '@evals/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfig } from '../../src/config/app-config.js';
import { HermesCli } from '../../src/runner/hermes/hermes-cli.js';
import { HermesRootService } from '../../src/runner/hermes/hermes-root.service.js';
import { TrialExecutor, type OutputLine, type TrialJob } from '../../src/runner/trial-executor.js';

const FAKE_HERMES = path.resolve(import.meta.dirname, 'fake-hermes.mjs');

/** A cancel must stop a trial no matter when it arrives (found by CI on a slower machine). */
describe('TrialExecutor cancellation', { timeout: 30_000 }, () => {
  let dir: string;
  let cli: HermesCli;
  let executor: TrialExecutor;

  const task: SnapshotTask = {
    id: 't',
    slug: 'hang',
    name: 'hang',
    position: 0,
    prompt: 'SCENARIO:hang',
    timeoutSec: 60,
    fixtures: [],
    scorers: [] as never,
  };
  const config: SnapshotConfig = {
    id: 'c',
    slug: 'c',
    name: 'c',
    label: 'A',
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    toolsets: [],
    skills: [],
    memoryEnabled: false,
    settings: {},
  };
  const job = (): TrialJob => ({
    runId: 'run',
    trialId: `trial-${Math.random().toString(36).slice(2)}`,
    task,
    config,
    repetition: 1,
    profileName: 't-test',
    ownsProfile: true,
  });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-exec-'));
    chmodSync(FAKE_HERMES, 0o755);
    const appConfig = new AppConfig({
      ANTHROPIC_API_KEY: 'test-key',
      HERMES_BIN: FAKE_HERMES,
      HERMES_ROOT: path.join(dir, 'root'),
      TRIAL_FILES_DIR: path.join(dir, 'trials'),
      SKILLS_DIR: path.join(dir, 'skills'),
      TRIAL_KILL_GRACE_SEC: '0',
    });
    cli = new HermesCli(appConfig);
    executor = new TrialExecutor(appConfig, new HermesRootService(appConfig, cli), cli);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  it('does not start Hermes when the trial was cancelled during preparation', async () => {
    const chat = vi.spyOn(cli, 'chat');
    const controller = new AbortController();
    controller.abort();
    const execution = await executor.execute(job(), async () => {}, controller.signal);
    expect(execution.endedBy).toBe('cancel');
    expect(chat).not.toHaveBeenCalled();
  });

  it('stops Hermes when the cancel arrives just as it starts', async () => {
    const controller = new AbortController();
    const realChat = cli.chat.bind(cli);
    // Cancel at the exact moment Hermes is started, before the abort listener exists.
    vi.spyOn(cli, 'chat').mockImplementation((...args) => {
      controller.abort();
      return realChat(...args);
    });
    const started = Date.now();
    const execution = await executor.execute(job(), async () => {}, controller.signal);
    expect(execution.endedBy).toBe('cancel');
    expect(Date.now() - started).toBeLessThan(10_000); // not the 60 s task timeout
  });
});

describe('TrialExecutor stderr', { timeout: 30_000 }, () => {
  let dir: string;
  let executor: TrialExecutor;
  const KEY = 'test-key-for-stderr-0123';

  const run = async (scenario: string) => {
    const lines: OutputLine[] = [];
    const job: TrialJob = {
      runId: 'run',
      trialId: `trial-${Math.random().toString(36).slice(2)}`,
      task: {
        id: 't',
        slug: scenario,
        name: scenario,
        position: 0,
        prompt: `SCENARIO:${scenario}`,
        timeoutSec: 30,
        fixtures: [],
        scorers: [] as never,
      },
      config: {
        id: 'c',
        slug: 'c',
        name: 'c',
        label: 'A',
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        toolsets: [],
        skills: [],
        memoryEnabled: false,
        settings: {},
      },
      repetition: 1,
      profileName: 't-test',
      ownsProfile: true,
    };
    const execution = await executor.execute(job, async (line) => void lines.push(line), new AbortController().signal);
    return { execution, lines, stderr: lines.filter((l) => l.kind === 'stderr').map((l) => l.text) };
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-exec-'));
    chmodSync(FAKE_HERMES, 0o755);
    const appConfig = new AppConfig({
      ANTHROPIC_API_KEY: KEY,
      HERMES_BIN: FAKE_HERMES,
      HERMES_ROOT: path.join(dir, 'root'),
      TRIAL_FILES_DIR: path.join(dir, 'trials'),
      SKILLS_DIR: path.join(dir, 'skills'),
      TRIAL_KILL_GRACE_SEC: '0',
    });
    const cli = new HermesCli(appConfig);
    executor = new TrialExecutor(appConfig, new HermesRootService(appConfig, cli), cli);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('passes stderr lines on as they arrive, cleaned, and keeps them out of the parsed events', async () => {
    const { execution, stderr } = await run('progress');
    expect(stderr).toEqual(['done', 'last words']);
    expect(execution.events.some((e) => (e.type as string) === 'stderr')).toBe(false);
    expect(execution.stderrTail).toContain('last words'); // the error message still uses the raw tail
  });

  it('redacts the provider key before a stderr line leaves the executor', async () => {
    const { stderr } = await run('leak');
    expect(stderr.join('\n')).not.toContain(KEY);
    expect(stderr).toEqual(['request failed: Authorization: Bearer [redacted]', 'retrying with api_key=[redacted]']);
  });

  it('caps the stderr of a noisy process, says how much was dropped, and keeps its stdout events intact', async () => {
    const { execution, lines } = await run('noisy');
    const stderr = lines.filter((l) => l.kind === 'stderr');
    const stored = stderr.filter((l) => !l.dropped);
    expect(stored.length).toBeLessThanOrEqual(200);
    expect(stored.reduce((n, l) => n + l.text.length, 0)).toBeLessThanOrEqual(32 * 1024);
    expect(stderr.at(-1)).toMatchObject({ dropped: 5000 - stored.length });
    expect(execution.result?.text).toBe('391');
    expect(lines.filter((l) => l.kind === 'event').map((l) => l.kind === 'event' && l.event.type)).toEqual([
      'system',
      'text',
      'result',
    ]);
  });

  it('masks a key cut at the start of the error tail, so no part of it reaches the error', async () => {
    const { execution } = await run('tail_leak');
    expect(execution.result).toBeUndefined();
    expect(execution.stderrTail).not.toContain('0123');
    expect(execution.stderrTail).not.toContain('stderr');
    expect(execution.stderrTail).toContain('zzzz');
  });

  it('stops Hermes and fails the trial when an event cannot be stored, without an unhandled rejection', async () => {
    const lines: OutputLine[] = [];
    const started = Date.now();
    const job: TrialJob = {
      runId: 'run',
      trialId: `trial-${Math.random().toString(36).slice(2)}`,
      task: {
        id: 't',
        slug: 'hang',
        name: 'hang',
        position: 0,
        prompt: 'SCENARIO:hang',
        timeoutSec: 30,
        fixtures: [],
        scorers: [] as never,
      },
      config: {
        id: 'c',
        slug: 'c',
        name: 'c',
        label: 'A',
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        toolsets: [],
        skills: [],
        memoryEnabled: false,
        settings: {},
      },
      repetition: 1,
      profileName: 't-test',
      ownsProfile: true,
    };
    const store = async (line: OutputLine) => {
      lines.push(line);
      throw new Error('disk full');
    };
    await expect(executor.execute(job, store, new AbortController().signal)).rejects.toThrow('disk full');
    expect(Date.now() - started).toBeLessThan(10_000); // Hermes was stopped, not left to the 30 s timeout
    expect(lines).toHaveLength(1); // nothing else is stored after the first failure
  });

  it('stores nothing more after the first failed store, however much Hermes still prints', async () => {
    let calls = 0;
    const job: TrialJob = {
      runId: 'run',
      trialId: `trial-${Math.random().toString(36).slice(2)}`,
      task: {
        id: 't',
        slug: 'noisy',
        name: 'noisy',
        position: 0,
        prompt: 'SCENARIO:noisy',
        timeoutSec: 30,
        fixtures: [],
        scorers: [] as never,
      },
      config: {
        id: 'c',
        slug: 'c',
        name: 'c',
        label: 'A',
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        toolsets: [],
        skills: [],
        memoryEnabled: false,
        settings: {},
      },
      repetition: 1,
      profileName: 't-test',
      ownsProfile: true,
    };
    const store = async () => {
      calls++;
      throw new Error('disk full');
    };
    await expect(executor.execute(job, store, new AbortController().signal)).rejects.toThrow('disk full');
    expect(calls).toBe(1);
  });
});
