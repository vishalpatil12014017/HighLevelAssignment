import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { SnapshotConfig, SnapshotTask } from '@evals/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfig } from '../../src/config/app-config.js';
import { HermesCli } from '../../src/runner/hermes/hermes-cli.js';
import { HermesRootService } from '../../src/runner/hermes/hermes-root.service.js';
import { TrialExecutor, type TrialJob } from '../../src/runner/trial-executor.js';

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
