import type { RunSnapshot, SnapshotConfig } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { costUsd, priceOf } from '../../src/providers/pricing.js';
import { parseEventLine } from '../../src/runner/hermes/hermes-events.js';
import { profileConfig } from '../../src/runner/hermes/hermes-profile.js';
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
});
