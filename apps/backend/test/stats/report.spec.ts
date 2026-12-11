import type { RunSnapshot, SnapshotConfig } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { buildReport, type ReportTrial } from '../../src/stats/report.js';

const config = (id: string, label: string, model = 'claude-haiku-5-5'): SnapshotConfig => ({
  id,
  slug: id,
  name: id,
  label,
  provider: 'anthropic',
  model,
  toolsets: [],
  skills: [],
  memoryEnabled: false,
  settings: {},
});

function snapshot(taskCount: number): RunSnapshot {
  return {
    experiment: {
      id: 'e',
      name: 'e',
      trialsPerTask: 3,
      profileScope: 'trial',
      judge: { provider: 'anthropic', model: 'j' },
    },
    tasks: Array.from({ length: taskCount }, (_, i) => ({
      id: `t${i}`,
      slug: `task-${i}`,
      name: `Task ${i}`,
      position: i,
      prompt: 'p',
      timeoutSec: 10,
      fixtures: [],
      scorers: [] as never,
    })),
    configs: [config('a', 'A'), config('b', 'B', 'claude-sonnet-5-5')],
  };
}

/** 3 repetitions of one task × config, all with the same status. */
function trials(
  taskId: string,
  agentConfigId: string,
  status: string,
  extra: Partial<ReportTrial> = {},
): ReportTrial[] {
  return Array.from({ length: 3 }, () => ({
    taskId,
    agentConfigId,
    status,
    score: status === 'passed' ? 1 : 0,
    costUsd: 0.001,
    judgeCostUsd: 0,
    durationMs: 1000,
    scorerError: false,
    ...extra,
  }));
}

describe('buildReport', () => {
  it('calls B better when it wins on most tasks and never loses', () => {
    const data: ReportTrial[] = [];
    for (let i = 0; i < 10; i++) {
      data.push(...trials(`t${i}`, 'a', i < 3 ? 'passed' : 'failed'));
      data.push(...trials(`t${i}`, 'b', 'passed'));
    }
    const report = buildReport('run', 'completed', snapshot(10), data);
    const [comparison] = report.comparisons;

    expect(report.configs.map((c) => c.passRate)).toEqual([0.3, 1]);
    expect(comparison).toMatchObject({
      baseline: 'A',
      candidate: 'B',
      pairedTasks: 10,
      tasksBetter: 7,
      tasksWorse: 0,
      tasksTied: 3,
      verdict: 'better',
    });
    expect(comparison!.passRateDiff).toBeCloseTo(0.7, 12);
    expect(comparison!.passRateDiffCi!.low).toBeGreaterThan(0);
    expect(comparison!.pValue).toBeCloseTo(2 / 128, 12);
    expect(report.tasks.filter((t) => t.differs)).toHaveLength(7);
    expect(report.partial).toBe(false);
  });

  it('reports no significant difference when the configs behave the same', () => {
    const data: ReportTrial[] = [];
    for (let i = 0; i < 8; i++) {
      const status = i % 2 ? 'passed' : 'failed';
      data.push(...trials(`t${i}`, 'a', status), ...trials(`t${i}`, 'b', status));
    }
    const [comparison] = buildReport('run', 'completed', snapshot(8), data).comparisons;
    expect(comparison!.verdict).toBe('no_significant_difference');
    expect(comparison!.pValue).toBe(1);
    expect(comparison!.notes.join(' ')).toContain('cannot be estimated');
  });

  it('does not call a difference significant when too few tasks differ (the Step 10 memory case)', () => {
    // 6 tasks, 2 tied (both pass) and 4 where B wins: the CI is above 0, but p can be no lower than 2/2^4.
    const data: ReportTrial[] = [];
    for (let i = 0; i < 6; i++) {
      data.push(...trials(`t${i}`, 'a', i < 2 ? 'passed' : 'failed'), ...trials(`t${i}`, 'b', 'passed'));
    }
    const [comparison] = buildReport('run', 'completed', snapshot(6), data).comparisons;
    expect(comparison!.passRateDiffCi!.low).toBeGreaterThan(0);
    expect(comparison!.pValue).toBeCloseTo(2 / 16, 12);
    expect(comparison!.verdict).toBe('no_significant_difference');
    expect(comparison!.notes.join(' ')).toContain('Only 4 of 6 tasks differ');
  });

  it('counts error and timeout as failures, and excludes cancelled, scorer-error and invalid trials', () => {
    const data = [
      ...trials('t0', 'a', 'passed'),
      ...trials('t0', 'b', 'error'),
      ...trials('t1', 'a', 'passed'),
      ...trials('t1', 'b', 'timeout'),
      ...trials('t2', 'a', 'cancelled'),
      ...trials('t2', 'b', 'passed', { scorerError: true }),
      ...trials('t3', 'a', 'invalid'),
    ];
    const report = buildReport('run', 'cancelled', snapshot(4), data);
    const [a, b] = report.configs;

    expect(b!.passRate).toBe(0);
    expect(b!.trials).toMatchObject({ total: 9, counted: 6, excluded: { scorerError: 3, cancelled: 0, invalid: 0 } });
    expect(a!.trials).toMatchObject({ counted: 6, excluded: { cancelled: 3, invalid: 3 } });
    expect(report.comparisons[0]!.pairedTasks).toBe(2); // t2 has no counted trials for either config
    expect(report.comparisons[0]!.notes.join(' ')).toContain('cannot reach p < 0.05');
    expect(report.partial).toBe(true);
  });

  it('sums cost, flags unpriced trials, and gives a median latency', () => {
    const data = [
      ...trials('t0', 'a', 'passed', { costUsd: 0.002, judgeCostUsd: 0.001, durationMs: 2000 }),
      ...trials('t0', 'b', 'passed', { costUsd: null }),
    ];
    const [a, b] = buildReport('run', 'completed', snapshot(1), data).configs;
    expect(a!.cost.agentUsd).toBeCloseTo(0.006, 12);
    expect(a!.cost.judgeUsd).toBeCloseTo(0.003, 12);
    expect(a!.cost.perTrialUsd).toBeCloseTo(0.003, 12);
    expect(a!.medianDurationMs).toBe(2000);
    expect(b!.cost.unpricedTrials).toBe(3);
  });

  it('returns insufficient data with fewer than two paired tasks', () => {
    const data = [...trials('t0', 'a', 'passed'), ...trials('t0', 'b', 'failed')];
    expect(buildReport('run', 'completed', snapshot(1), data).comparisons[0]!.verdict).toBe('insufficient_data');
  });

  it('breaks pass rates down by difficulty, in suite order, and leaves it empty without labels', () => {
    const snap = snapshot(4);
    const labels = ['Level 1', 'Level 1', 'Level 5', 'Level 5'];
    snap.tasks.forEach((t, i) => (t.difficulty = labels[i]));
    const data = [
      ...trials('t0', 'a', 'passed'),
      ...trials('t0', 'b', 'passed'),
      ...trials('t1', 'a', 'passed'),
      ...trials('t1', 'b', 'passed'),
      ...trials('t2', 'a', 'failed'),
      ...trials('t2', 'b', 'passed'),
      ...trials('t3', 'a', 'failed'),
      ...trials('t3', 'b', 'cancelled'), // excluded, not counted
    ];
    const report = buildReport('run', 'completed', snap, data);
    expect(report.byDifficulty).toEqual([
      { difficulty: 'Level 1', tasks: 2, byConfig: { A: { passRate: 1, counted: 6 }, B: { passRate: 1, counted: 6 } } },
      { difficulty: 'Level 5', tasks: 2, byConfig: { A: { passRate: 0, counted: 6 }, B: { passRate: 1, counted: 3 } } },
    ]);
    expect(report.tasks.map((t) => t.difficulty)).toEqual(labels);
    expect(buildReport('run', 'completed', snapshot(2), []).byDifficulty).toEqual([]);
  });

  it('counts skipped judges per config without changing pass rates', () => {
    const data: ReportTrial[] = [
      ...trials('t0', 'a', 'failed', { judgeSkipped: true }),
      ...trials('t0', 'b', 'passed'),
      ...trials('t1', 'a', 'cancelled', { judgeSkipped: true }), // not finished: not counted
      ...trials('t1', 'b', 'passed'),
    ];
    const gated = buildReport('run', 'completed', snapshot(2), data);
    const plain = buildReport(
      'run',
      'completed',
      snapshot(2),
      data.map(({ judgeSkipped: _, ...t }) => t),
    );
    expect(gated.configs.map((c) => c.judgesSkipped)).toEqual([3, 0]);
    expect(plain.configs.map((c) => c.judgesSkipped)).toEqual([0, 0]);
    expect(gated.configs.map((c) => c.passRate)).toEqual(plain.configs.map((c) => c.passRate));
    expect(gated.comparisons).toEqual(plain.comparisons);
  });
});
