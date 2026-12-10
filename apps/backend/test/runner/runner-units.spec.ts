import type { RunSnapshot, SnapshotConfig } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { AppConfig } from '../../src/config/app-config.js';
import { costUsd, priceOf } from '../../src/providers/pricing.js';
import { preflight } from '../../src/runner/runs.service.js';
import { judgeCost } from '../../src/runner/trial-runner.service.js';
import { parseEventLine } from '../../src/runner/hermes/hermes-events.js';
import { profileConfig } from '../../src/runner/hermes/hermes-profile.js';
import { chatArgs } from '../../src/runner/trial-executor.js';
import { buildLanes, runPool } from '../../src/runner/run-lanes.js';

const config = (id: string, label: string): SnapshotConfig => ({
  id,
  slug: id,
  name: id,
  label,
  provider: 'anthropic',
  model: 'claude-haiku-5-5',
  toolsets: [],
  skills: [],
  memoryEnabled: false,
  settings: {},
});

const snapshot = (profileScope: 'trial' | 'sequence'): RunSnapshot => ({
  experiment: { id: 'e', name: 'e', trialsPerTask: 2, profileScope, judge: { provider: 'anthropic', model: 'j' } },
  tasks: [
    {
      id: 't2',
      slug: 'second',
      name: 'second',
      position: 1,
      prompt: 'p',
      timeoutSec: 10,
      fixtures: [],
      scorers: [] as never,
    },
    {
      id: 't1',
      slug: 'first',
      name: 'first',
      position: 0,
      prompt: 'p',
      timeoutSec: 10,
      fixtures: [],
      scorers: [] as never,
    },
  ],
  configs: [config('cA', 'A'), config('cB', 'B')],
});

const rows = () => {
  const out = [];
  let n = 0;
  for (const repetition of [2, 1]) {
    for (const taskId of ['t2', 't1']) {
      for (const agentConfigId of ['cB', 'cA']) out.push({ id: `r${n++}`, taskId, agentConfigId, repetition });
    }
  }
  return out;
};

describe('pricing', () => {
  it('splits cached tokens out of the input count', () => {
    const price = priceOf('anthropic', 'claude-sonnet-5-5');
    expect(costUsd(price, { input: 1000, output: 100, cacheRead: 600, cacheWrite: 300 })).toBeCloseTo(
      (100 * 2 + 600 * 0.1 + 300 * 2.5 + 100 * 10) / 1e6,
      12,
    );
  });

  it('returns null for an unknown model', () => {
    expect(costUsd(priceOf('openrouter', 'x/y'), { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBeNull();
    expect(costUsd(null, { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 })).toBeNull();
  });

  it('prices the judge from the run snapshot, or the model that actually graded', () => {
    const graded = (servedBy?: string) => ({
      scorer: 'llm_judge' as const,
      name: 'j',
      required: true,
      passed: true,
      value: 1,
      reason: '',
      details: { usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 }, ...(servedBy ? { servedBy } : {}) },
    });
    const openrouter = {
      provider: 'openrouter' as const,
      model: 'openai/gpt-5',
      price: { input: 1, output: 3, cacheRead: 1, cacheWrite: 1 },
    };
    expect(judgeCost([graded()], openrouter)).toBeCloseTo(4, 12);
    const anthropic = { provider: 'anthropic' as const, model: 'claude-sonnet-5-5', price: null };
    expect(judgeCost([graded()], anthropic)).toBeCloseTo(12, 12); // built-in Sonnet price
    expect(judgeCost([graded('claude-haiku-5-5')], anthropic)).toBeCloseTo(0.6, 12); // fallback model's price
    // A fallback with no known price is estimated at the configured judge's price, never $0.
    expect(judgeCost([graded('some-unlisted-model')], anthropic)).toBeCloseTo(12, 12);
    expect(judgeCost([graded('some-unlisted-model')], openrouter)).toBeCloseTo(4, 12);
  });
});

describe('parseEventLine', () => {
  it('parses a known event', () => {
    expect(parseEventLine('{"type":"text","text":"hi","timestamp":1}')).toMatchObject({
      kind: 'event',
      event: { type: 'text' },
    });
  });

  it('keeps non-JSON and unknown event types as unknown', () => {
    expect(parseEventLine('not json')).toEqual({ kind: 'unknown', raw: 'not json' });
    expect(parseEventLine('{"type":"mystery","timestamp":1}')).toMatchObject({ kind: 'unknown' });
  });

  it('ignores blank lines', () => {
    expect(parseEventLine('   ')).toBeNull();
  });
});

describe('profileConfig', () => {
  it('maps memory, time limit and optional settings', () => {
    const c = { ...config('c', 'A'), memoryEnabled: true, settings: { maxTurns: 8, reasoning: 'low' as const } };
    expect(profileConfig(c, 90)).toMatchObject({
      memory: { memory_enabled: true, user_profile_enabled: true },
      agent: { run_budget_seconds: 90, max_turns: 8, reasoning_effort: 'low' },
      auth: { adopt_external_logins: false },
    });
  });

  it('uses Hermes provider names: direct OpenAI is openai-api', () => {
    const c = { ...config('c', 'A'), provider: 'openai', model: 'gpt-x' };
    expect(profileConfig(c, 90)).toMatchObject({ model: { provider: 'openai-api', default: 'gpt-x' } });
    expect(profileConfig(c, 90)).not.toHaveProperty('providers');
    const args = chatArgs(c, '/p.txt');
    expect(args[args.indexOf('--provider') + 1]).toBe('openai-api');
  });

  it('defines the custom endpoint as a named provider whose key is read from the profile .env', () => {
    const c = { ...config('c', 'A'), provider: 'custom', model: 'llama3' };
    expect(profileConfig(c, 90, 'http://127.0.0.1:11434/v1')).toMatchObject({
      model: { provider: 'evals-custom', default: 'llama3' },
      providers: { 'evals-custom': { base_url: 'http://127.0.0.1:11434/v1', key_env: 'CUSTOM_API_KEY' } },
    });
    expect(chatArgs(c, '/p.txt')).not.toContain('--api-key');
  });
});

describe('buildLanes', () => {
  it('trial scope: one lane per trial, ordered by repetition, task position, config', () => {
    const lanes = buildLanes('run', snapshot('trial'), rows());
    expect(lanes).toHaveLength(8);
    expect(lanes.every((l) => l.sharedProfile === null && l.jobs.length === 1 && l.jobs[0]!.ownsProfile)).toBe(true);
    const order = lanes.map((l) => `${l.jobs[0]!.repetition}-${l.jobs[0]!.task.slug}-${l.jobs[0]!.config.label}`);
    expect(order.slice(0, 4)).toEqual(['1-first-A', '1-first-B', '1-second-A', '1-second-B']);
  });

  it('sequence scope: one lane per config × repetition, tasks in suite order, shared profile', () => {
    const lanes = buildLanes('run', snapshot('sequence'), rows());
    expect(lanes).toHaveLength(4);
    for (const lane of lanes) {
      expect(lane.jobs.map((j) => j.task.slug)).toEqual(['first', 'second']);
      expect(new Set(lane.jobs.map((j) => j.profileName))).toEqual(new Set([lane.sharedProfile]));
      expect(lane.jobs.every((j) => !j.ownsProfile)).toBe(true);
    }
  });
});

describe('runPool', () => {
  it('never runs more than `size` items at once and runs them all', async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await runPool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      done.push(n);
      running--;
    });
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('after a failure, starts nothing new and rejects only once the running items finish', async () => {
    const started: number[] = [];
    const finished: number[] = [];
    const pool = runPool([1, 2, 3, 4, 5], 2, async (n) => {
      started.push(n);
      if (n === 1) throw new Error('lane 1 failed');
      await new Promise((r) => setTimeout(r, 20));
      finished.push(n);
    });
    await expect(pool).rejects.toThrow('lane 1 failed');
    expect(started).toEqual([1, 2]);
    expect(finished).toEqual([2]); // item 2 was running when item 1 failed, and was waited for
  });
});

describe('preflight with a cost cap', () => {
  const appConfig = new AppConfig({ ANTHROPIC_API_KEY: 'k', HERMES_BIN: process.execPath });
  const haiku = priceOf('anthropic', 'claude-haiku-5-5')!;
  const judgeRubric = [{ type: 'llm_judge', rubric: 'r', required: true }] as never;
  const capped = (o: { configPrice?: boolean; judgePrice?: boolean; judged?: boolean; cap?: boolean }): RunSnapshot => {
    const base = snapshot('trial');
    return {
      ...base,
      experiment: {
        ...base.experiment,
        judge: { ...base.experiment.judge, ...(o.judgePrice ? { price: haiku } : {}) },
      },
      tasks: base.tasks.map((t, i) => (o.judged && i === 0 ? { ...t, scorers: judgeRubric } : t)),
      configs: base.configs.map((c, i) => (o.configPrice || i === 0 ? { ...c, price: haiku } : c)),
      ...(o.cap ? { budget: { maxCostUsd: 1 } } : {}),
    };
  };
  const priceProblems = (s: RunSnapshot) => preflight(s, appConfig).filter((p) => p.includes('cost cap'));

  it('needs a price for every config and for the judge, but only when a cap is set', () => {
    expect(priceProblems(capped({ cap: true }))).toEqual([
      'Config B (claude-haiku-5-5): no known price, so the cost cap cannot be enforced',
    ]);
    expect(priceProblems(capped({ cap: true, configPrice: true, judged: true }))).toEqual([
      'Judge (j): no known price, so the cost cap cannot be enforced',
    ]);
    expect(priceProblems(capped({ cap: true, configPrice: true, judged: true, judgePrice: true }))).toEqual([]);
    // No judge scorer: the judge is never called, so its price does not matter.
    expect(priceProblems(capped({ cap: true, configPrice: true }))).toEqual([]);
    expect(priceProblems(capped({ judged: true }))).toEqual([]);
  });
});
