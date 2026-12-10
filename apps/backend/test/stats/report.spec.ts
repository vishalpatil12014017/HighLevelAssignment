import type { RunSnapshot, SnapshotConfig } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { pairStatsCache, STATS_CACHE_SIZE, warmPairStats } from '../../src/stats/pair-stats.js';
import { buildReport, pairInputs, type ReportTrial } from '../../src/stats/report.js';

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
    // One comparison: Holm's correction changes nothing.
    expect(report.testedComparisons).toBe(1);
    expect(comparison!.pValueAdjusted).toBe(comparison!.pValue);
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

  describe('three or more configs', () => {
    const three = (taskCount: number): RunSnapshot => ({
      ...snapshot(taskCount),
      configs: [config('a', 'A'), config('b', 'B'), config('c', 'C')],
    });
    /** B passes every task, A and C fail every task. */
    const bWins = (taskCount: number): ReportTrial[] =>
      Array.from({ length: taskCount }, (_, i) => [
        ...trials(`t${i}`, 'a', 'failed'),
        ...trials(`t${i}`, 'b', 'passed'),
        ...trials(`t${i}`, 'c', 'failed'),
      ]).flat();

    it('compares every pair, baseline pairs first, each as later config minus earlier', () => {
      const report = buildReport('run', 'completed', three(8), bWins(8));
      expect(report.comparisons.map((c) => `${c.candidate}-${c.baseline}`)).toEqual(['B-A', 'C-A', 'C-B']);
      expect(report.comparisons.map((c) => c.passRateDiff)).toEqual([1, 0, -1]);
      expect(report.testedComparisons).toBe(3);
    });

    it('applies Holm across the pairs, so a win that is significant alone can stop being significant', () => {
      // 6 differing tasks: p = 2/64 = 0.031 for B-A and C-B, 1 for C-A. Holm: 0.031 × 3 = 0.094.
      const alone = buildReport('run', 'completed', snapshot(6), bWins(6)).comparisons[0]!;
      expect(alone.pValue).toBeCloseTo(2 / 64, 12);
      expect(alone.verdict).toBe('better');

      const [ba, ca, cb] = buildReport('run', 'completed', three(6), bWins(6)).comparisons;
      expect(ba!.pValue).toBeCloseTo(2 / 64, 12);
      expect(ba!.pValueAdjusted).toBeCloseTo((3 * 2) / 64, 12);
      expect(cb!.pValueAdjusted).toBeCloseTo((3 * 2) / 64, 12); // running maximum: 2 × 2/64 raised to 3 × 2/64
      expect(ca!.pValueAdjusted).toBe(1);
      expect(ba!.verdict).toBe('no_significant_difference');
      expect(cb!.verdict).toBe('no_significant_difference');
      expect(ba!.notes.join(' ')).toContain('Without the correction for 3 comparisons this would be "better"');
      expect(cb!.notes.join(' ')).toContain('would be "worse"');
      expect(ba!.notes.join(' ')).toContain('p = 0.031 for this pair alone, adjusted p = 0.094');
      // 6 differing tasks is not "too few": only the raw-p floor of 6 is a hard limit.
      expect(ba!.notes.join(' ')).not.toContain('cannot reach');
    });

    it("can call a 6-task difference significant after the correction, when it is Holm's last step", () => {
      // 13 tasks: A fails all, B passes all, C passes t0-t6. B-A and C-A are strongly significant,
      // so C-B (6 differing tasks, p = 2/64) is Holm's last step, multiplied by 1.
      const data = Array.from({ length: 13 }, (_, i) => [
        ...trials(`t${i}`, 'a', 'failed'),
        ...trials(`t${i}`, 'b', 'passed'),
        ...trials(`t${i}`, 'c', i < 7 ? 'passed' : 'failed'),
      ]).flat();
      const [ba, ca, cb] = buildReport('run', 'completed', three(13), data).comparisons;
      expect([ba!.verdict, ca!.verdict]).toEqual(['better', 'better']);
      expect(cb!.tasksWorse).toBe(6);
      expect(cb!.pValueAdjusted).toBeCloseTo(2 / 64, 12);
      expect(cb!.verdict).toBe('worse');
      // The notes must not contradict the verdict.
      expect(cb!.notes.join(' ')).not.toContain('cannot reach');
      expect(cb!.notes.join(' ')).not.toContain('Without the correction');
      // The power note is computed at the uncorrected level, and says so.
      expect(cb!.notes.join(' ')).toContain('(before the correction for 3 comparisons, which raises this)');
    });

    it('keeps a clear difference significant after the correction', () => {
      // 8 differing tasks: p = 2/256, × 3 = 0.023.
      const [ba, ca, cb] = buildReport('run', 'completed', three(8), bWins(8)).comparisons;
      expect(ba!.pValueAdjusted).toBeCloseTo((3 * 2) / 256, 12);
      expect([ba!.verdict, ca!.verdict, cb!.verdict]).toEqual(['better', 'no_significant_difference', 'worse']);
      expect(ba!.notes.join(' ')).not.toContain('Without the correction');
    });

    it('leaves untested pairs out of the correction when several others are tested', () => {
      // D ran only t0: A-D, B-D and C-D have 1 paired task. The family is A-B, A-C, B-C (m = 3).
      const four: RunSnapshot = { ...three(8), configs: [...three(8).configs, config('d', 'D')] };
      const data = [...bWins(8), ...trials('t0', 'd', 'passed')];
      const report = buildReport('run', 'completed', four, data);
      expect(report.comparisons).toHaveLength(6);
      expect(report.testedComparisons).toBe(3);
      const untested = report.comparisons.filter((c) => c.candidate === 'D');
      expect(untested.map((c) => [c.pairedTasks, c.pValueAdjusted, c.verdict])).toEqual([
        [1, null, 'insufficient_data'],
        [1, null, 'insufficient_data'],
        [1, null, 'insufficient_data'],
      ]);
      expect(report.comparisons[0]!.pValueAdjusted).toBeCloseTo((3 * 2) / 256, 12);
    });

    it('leaves pairs without enough paired tasks out of the correction', () => {
      // C ran only task t0: its pairs have 1 paired task, a p-value (1) but no verdict, so they are
      // not in Holm's family and A-B is corrected for 1 comparison, not 3.
      const data = bWins(6).filter((t) => t.agentConfigId !== 'c' || t.taskId === 't0');
      const report = buildReport('run', 'completed', three(6), data);
      const [ba, ca, cb] = report.comparisons;
      expect(report.testedComparisons).toBe(1);
      expect([ca!.pairedTasks, ca!.pValue, cb!.pValue]).toEqual([1, 1, expect.any(Number)]);
      expect(ba!.pValueAdjusted).toBe(ba!.pValue);
      expect(ba!.verdict).toBe('better');
      expect([ca!.pValueAdjusted, cb!.pValueAdjusted]).toEqual([null, null]);
      expect([ca!.verdict, cb!.verdict]).toEqual(['insufficient_data', 'insufficient_data']);
    });

    it('handles the largest experiment, 26 configs (325 pairs)', () => {
      const labels = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
      const many: RunSnapshot = { ...snapshot(4), configs: labels.map((l) => config(l.toLowerCase(), l)) };
      const data = Array.from({ length: 4 }, (_, t) =>
        labels.flatMap((l, c) => trials(`t${t}`, l.toLowerCase(), (t + c) % 3 ? 'passed' : 'failed')),
      ).flat();
      const report = buildReport('run', 'completed', many, data);
      expect(report.comparisons).toHaveLength(325);
      expect(report.comparisons.at(-1)).toMatchObject({ baseline: 'Y', candidate: 'Z' });
    });
  });

  describe('cached pair statistics', () => {
    const three = (): RunSnapshot => ({
      ...snapshot(6),
      configs: [config('a', 'A'), config('b', 'B'), config('c', 'C')],
    });
    // B and C beat A on the same tasks (equal pass-rate differences) but with different scores.
    const data = Array.from({ length: 6 }, (_, i) => [
      ...trials(`t${i}`, 'a', i < 2 ? 'passed' : 'failed', { score: 0 }),
      ...trials(`t${i}`, 'b', 'passed', { score: 1 }),
      ...trials(`t${i}`, 'c', 'passed', { score: i % 2 ? 0.5 : 0.9 }),
    ]).flat();

    it('gives the same report from the cache as computed fresh, without recomputing', () => {
      pairStatsCache.clear();
      const fresh = buildReport('run', 'completed', three(), data);
      // A-B and A-C have the same pass-rate differences, so they share one pass entry.
      expect(pairStatsCache.computed()).toEqual({ pass: 2, score: 3 });
      const cached = buildReport('run', 'completed', three(), data);
      expect(pairStatsCache.computed()).toEqual({ pass: 2, score: 3 });
      expect(cached).toEqual(fresh);
    });

    it('keys on the score differences too, not only the pass-rate differences', () => {
      pairStatsCache.clear();
      const [ba, ca] = buildReport('run', 'completed', three(), data).comparisons;
      expect(ba!.passRateDiffCi).toEqual(ca!.passRateDiffCi);
      expect(ba!.scoreDiffCi).not.toEqual(ca!.scoreDiffCi);
    });

    it('recomputes only what changed: a score-only change leaves the p-values cached', () => {
      pairStatsCache.clear();
      buildReport('run', 'completed', three(), data);
      const changed = data.map((t, i) => (i === data.length - 1 ? { ...t, score: 0.1 } : t)); // one trial of C
      buildReport('run', 'completed', three(), changed);
      expect(pairStatsCache.computed()).toEqual({ pass: 2, score: 5 }); // + A-C and B-C score intervals
    });

    it('hands each report its own interval objects', () => {
      const r1 = buildReport('run', 'completed', three(), data);
      const r2 = buildReport('run', 'completed', three(), data);
      expect(r1.comparisons[0]!.passRateDiffCi).not.toBe(r2.comparisons[0]!.passRateDiffCi);
      expect(r1.comparisons[0]!.scoreDiffCi).not.toBe(r2.comparisons[0]!.scoreDiffCi);
      expect(r1.comparisons[0]).toEqual(r2.comparisons[0]);
    });

    it('warms the statistics a pair at a time, yielding to the event loop, so buildReport finds them cached', async () => {
      pairStatsCache.clear();
      let turns = 0;
      const ticker = setInterval(() => turns++, 0);
      await warmPairStats(pairInputs(three(), data));
      clearInterval(ticker);
      expect(pairStatsCache.computed()).toEqual({ pass: 2, score: 3 });
      expect(turns).toBeGreaterThan(0); // other work ran while warming
      const report = buildReport('run', 'completed', three(), data);
      expect(pairStatsCache.computed()).toEqual({ pass: 2, score: 3 }); // all cache hits
      pairStatsCache.clear();
      expect(buildReport('run', 'completed', three(), data)).toEqual(report);
    });

    it('keeps at most STATS_CACHE_SIZE entries of each kind', () => {
      pairStatsCache.clear();
      const two = snapshot(2);
      for (let i = 0; i < STATS_CACHE_SIZE + 5; i++) {
        // Distinct score differences each time; the pass-rate differences repeat.
        buildReport('run', 'completed', two, [
          ...trials('t0', 'a', 'passed', { score: 0 }),
          ...trials('t0', 'b', 'passed', { score: i / 10_000 }),
          ...trials('t1', 'a', 'failed'),
          ...trials('t1', 'b', 'failed'),
        ]);
      }
      expect(pairStatsCache.entries()).toEqual({ pass: 1, score: STATS_CACHE_SIZE });
    }, 60_000);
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
});
