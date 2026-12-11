import type { RunSnapshot, SnapshotConfig } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import type { ReportTrial } from '../../src/stats/report.js';
import { canonical, compareRuns, gateVerdict, underpowered, type LoadedRun } from '../../src/stats/run-comparison.js';

interface RunSpec {
  id?: string;
  /** Prefix for task and config ids, so two runs can use different ids for the same slugs. */
  idPrefix?: string;
  taskSlugs?: string[];
  configs?: Array<Partial<SnapshotConfig> & { slug: string }>;
  /** Status of every repetition of (config slug, task index); default passed. */
  result?: (configSlug: string, task: number) => string;
  status?: string;
  hermesVersion?: string | null;
  createdAt?: Date;
  prompt?: (slug: string) => string;
  judgeModel?: string;
  judged?: boolean;
}

const slugs = (n: number) => Array.from({ length: n }, (_, i) => `task-${i}`);

function run(spec: RunSpec = {}): LoadedRun {
  const p = spec.idPrefix ?? 'r1';
  const taskSlugs = spec.taskSlugs ?? slugs(10);
  const configs = (spec.configs ?? [{ slug: 'haiku' }]).map((c, i): SnapshotConfig => ({
    id: `${p}-c-${c.slug}`,
    name: c.slug,
    label: String.fromCharCode(65 + i),
    provider: 'anthropic',
    model: 'claude-haiku-5-5',
    toolsets: [],
    skills: [],
    memoryEnabled: false,
    settings: {},
    ...c,
  }));
  const snapshot: RunSnapshot = {
    experiment: {
      id: 'e',
      name: 'e',
      trialsPerTask: 3,
      profileScope: 'trial',
      judge: { provider: 'anthropic', model: spec.judgeModel ?? 'j' },
    },
    tasks: taskSlugs.map((slug, i) => ({
      id: `${p}-t-${slug}`,
      slug,
      name: slug,
      position: i,
      prompt: spec.prompt?.(slug) ?? 'p',
      timeoutSec: 10,
      fixtures: [],
      scorers: (spec.judged
        ? [
            {
              type: 'llm_judge',
              rubric: 'r',
              required: true,
              passThreshold: 0.7,
              includeToolCalls: false,
              referenceFiles: [],
            },
          ]
        : []) as never,
    })),
    configs,
  };
  const trials: ReportTrial[] = [];
  for (const c of configs) {
    taskSlugs.forEach((slug, i) => {
      const status = spec.result?.(c.slug, i) ?? 'passed';
      for (let r = 0; r < 3; r++) {
        trials.push({
          taskId: `${p}-t-${slug}`,
          agentConfigId: c.id,
          status,
          score: status === 'passed' ? 1 : 0,
          costUsd: 0,
          judgeCostUsd: 0,
          durationMs: 1,
          scorerError: false,
        });
      }
    });
  }
  return {
    id: spec.id ?? p,
    status: spec.status ?? 'completed',
    experimentId: 'e',
    hermesVersion: spec.hermesVersion === undefined ? 'Hermes Agent v0.23.6' : spec.hermesVersion,
    createdAt: spec.createdAt ?? new Date(p === 'r1' ? 1000 : 2000),
    snapshot,
    trials,
  };
}

const gate = (base: LoadedRun, cand: LoadedRun, minDrop = 0) => compareRuns(base, cand, { minDrop });
/** Candidate fails the first `n` tasks the baseline passes. */
const failsFirst = (n: number) => (_c: string, i: number) => (i < n ? 'failed' : 'passed');

describe('compareRuns', () => {
  it('finds no change between identical runs', () => {
    const report = gate(run(), run({ idPrefix: 'r2' }));
    expect(report.verdict).toBe('no_significant_change');
    expect(report.configs).toHaveLength(1);
    expect(report.configs[0]).toMatchObject({
      configSlug: 'haiku',
      verdict: 'no_significant_change',
      changedFields: [],
    });
    expect(report.configs[0]!.comparison.pairedTasks).toBe(10);
    expect(report.changedTasks).toEqual([]);
    expect(report.partial).toBe(false);
  });

  it('flags a regression when the candidate run fails tasks the baseline passed', () => {
    const report = gate(run(), run({ idPrefix: 'r2', result: failsFirst(10) }));
    const c = report.configs[0]!;
    expect(c.comparison.passRateDiff).toBe(-1);
    expect(c.comparison.pValue).toBeCloseTo(2 / 1024, 10); // exact test, 10 differing tasks
    expect(c.pValueAdjusted).toBe(c.comparison.pValue); // one config: nothing to correct
    expect(c.verdict).toBe('regressed');
    expect(report.verdict).toBe('regressed');
    // The uncorrected verdict of the per-config statistics is not exposed.
    expect(c.comparison).not.toHaveProperty('verdict');
  });

  it('holds back a significant drop smaller than minDrop', () => {
    const base = run();
    const cand = run({ idPrefix: 'r2', result: failsFirst(8) }); // drop 0.8
    expect(gate(base, cand, 0.8).verdict).toBe('regressed');
    expect(gate(base, cand, 0.81).verdict).toBe('no_significant_change');
  });

  it('reports an improvement the same way', () => {
    const report = gate(run({ result: failsFirst(10) }), run({ idPrefix: 'r2' }));
    expect(report.configs[0]!.verdict).toBe('improved');
    expect(report.verdict).toBe('improved');
  });

  it('pairs tasks and configs by slug, not by id or label', () => {
    // Different ids in the two runs, and the configs listed in the opposite order (labels swapped).
    const base = run({ configs: [{ slug: 'haiku' }, { slug: 'sonnet' }] });
    const cand = run({
      idPrefix: 'r2',
      configs: [{ slug: 'sonnet' }, { slug: 'haiku' }],
      result: (c, i) => (c === 'sonnet' && i < 10 ? 'failed' : 'passed'),
    });
    const report = gate(base, cand);
    const bySlug = Object.fromEntries(report.configs.map((c) => [c.configSlug, c]));
    expect(bySlug.sonnet).toMatchObject({ baselineLabel: 'B', candidateLabel: 'A', verdict: 'regressed' });
    expect(bySlug.haiku).toMatchObject({ baselineLabel: 'A', candidateLabel: 'B', verdict: 'no_significant_change' });
    expect(bySlug.sonnet!.comparison.pairedTasks).toBe(10);
  });

  it('leaves out tasks and configs that are in only one run, and lists them', () => {
    const base = run({ taskSlugs: [...slugs(10), 'old-task'], configs: [{ slug: 'haiku' }, { slug: 'gone' }] });
    const cand = run({
      idPrefix: 'r2',
      taskSlugs: [...slugs(10), 'new-task'],
      configs: [{ slug: 'haiku' }, { slug: 'new' }],
    });
    const report = gate(base, cand);
    expect(report.configs.map((c) => c.configSlug)).toEqual(['haiku']);
    expect(report.configs[0]!.comparison.pairedTasks).toBe(10);
    expect(report.unmatched).toEqual({
      tasks: { baseline: ['old-task'], candidate: ['new-task'] },
      configs: { baseline: ['gone'], candidate: ['new'] },
    });
    expect(report.notes.join(' ')).toContain('baseline only: old-task; candidate only: new-task');
    expect(report.notes.join(' ')).toContain('baseline only: gone; candidate only: new');
  });

  it('warns about a task whose content changed, and still compares it', () => {
    const report = gate(run(), run({ idPrefix: 'r2', prompt: (s) => (s === 'task-3' ? 'reworded' : 'p') }));
    expect(report.changedTasks).toEqual(['task-3']);
    expect(report.configs[0]!.comparison.pairedTasks).toBe(10);
    expect(report.notes.join(' ')).toContain('1 task(s) changed between the runs (task-3)');
  });

  it('lists the config fields that changed, ignoring key order', () => {
    const base = run({ configs: [{ slug: 'haiku', settings: { reasoningEffort: 'low', maxTurns: 5 } as never }] });
    const cand = run({
      idPrefix: 'r2',
      configs: [
        { slug: 'haiku', model: 'claude-sonnet-5-5', settings: { maxTurns: 5, reasoningEffort: 'low' } as never },
      ],
    });
    expect(gate(base, cand).configs[0]!.changedFields).toEqual(['model']);
  });

  it('gives insufficient data with fewer than 2 paired tasks', () => {
    const report = gate(run({ taskSlugs: ['only'] }), run({ idPrefix: 'r2', taskSlugs: ['only'] }));
    expect(report.configs[0]!.verdict).toBe('insufficient_data');
    expect(report.configs[0]!.pValueAdjusted).toBeNull();
    expect(report.verdict).toBe('insufficient_data');
  });

  it('does not pass when every task dropped but there are too few to show it', () => {
    const report = gate(
      run({ taskSlugs: slugs(5) }),
      run({ idPrefix: 'r2', taskSlugs: slugs(5), result: () => 'failed' }),
    );
    expect(report.configs[0]!.comparison.passRateDiff).toBe(-1);
    expect(report.configs[0]!.comparison.pValue).toBeCloseTo(2 / 32, 10);
    expect(report.verdict).toBe('insufficient_data');
  });

  it('does not pass when shared tasks have no counted trial in one run, and lists them', () => {
    // The candidate's trials on 8 of 10 tasks were invalid; the other 2 dropped.
    const report = gate(run(), run({ idPrefix: 'r2', result: (_c, i) => (i < 8 ? 'invalid' : 'failed') }));
    const c = report.configs[0]!;
    expect(c.comparison.pairedTasks).toBe(2);
    expect(c.unpairedTasks).toEqual(slugs(8));
    expect(c.verdict).toBe('insufficient_data');
    expect(report.notes.join(' ')).toContain('haiku: 8 shared task(s) have no counted trial in one of the runs');
  });

  it('reports error and timeout trials, which count as failures', () => {
    const report = gate(
      run({ result: (_c, i) => (i < 2 ? 'error' : 'passed') }),
      run({ idPrefix: 'r2', result: (_c, i) => (i === 0 ? 'timeout' : 'passed') }),
    );
    expect(report.configs[0]!.errorTrials).toEqual({ baseline: 6, candidate: 3 });
    expect(report.notes.join(' ')).toContain('haiku: 6 error or timeout trial(s) in the baseline, 3 in the candidate.');
  });

  it('a regression in one config outranks insufficient data in another', () => {
    // haiku has every task in both runs; sonnet's tasks were all cancelled in the candidate run.
    const base = run({ configs: [{ slug: 'haiku' }, { slug: 'sonnet' }] });
    const cand = run({
      idPrefix: 'r2',
      configs: [{ slug: 'haiku' }, { slug: 'sonnet' }],
      result: (c) => (c === 'haiku' ? 'failed' : 'cancelled'),
    });
    const report = gate(base, cand);
    expect(report.configs.map((c) => c.verdict)).toEqual(['regressed', 'insufficient_data']);
    expect(report.verdict).toBe('regressed');
  });

  it('corrects the p-values for the number of configs (Holm)', () => {
    // Six differing tasks: p = 2/64 = 0.031 alone, which is a regression for one config...
    const three = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }];
    const base = run({ taskSlugs: slugs(6), configs: three });
    const cand = run({
      idPrefix: 'r2',
      taskSlugs: slugs(6),
      configs: three,
      result: (c) => (c === 'a' ? 'failed' : 'passed'),
    });
    const report = gate(base, cand);
    const a = report.configs[0]!;
    expect(a.comparison.pValue).toBeCloseTo(2 / 64, 10);
    // ...but corrected for 3 configs it is 0.094, so not a regression.
    expect(a.pValueAdjusted).toBeCloseTo((3 * 2) / 64, 10);
    // Six tasks cannot show a drop at the corrected level even if every task dropped: not a pass.
    expect(a.verdict).toBe('insufficient_data');
    expect(report.verdict).toBe('insufficient_data');
    expect(report.notes).toContain('p-values are corrected for 3 configs (Holm).');
    expect(report.notes).toContain(
      'a: with 6 paired tasks and 3 configs corrected for, even a drop on every task could not reach p < 0.05, so the gate cannot pass it.',
    );
    // With 8 tasks the same single drop is corrected to 3 × 2/256 and is a regression.
    const eight = gate(
      run({ taskSlugs: slugs(8), configs: three }),
      run({ idPrefix: 'r2', taskSlugs: slugs(8), configs: three, result: (c) => (c === 'a' ? 'failed' : 'passed') }),
    );
    expect(eight.configs.map((c) => c.verdict)).toEqual([
      'regressed',
      'no_significant_change',
      'no_significant_change',
    ]);
    // With one config the same data is a regression.
    const one = gate(
      run({ taskSlugs: slugs(6) }),
      run({ idPrefix: 'r2', taskSlugs: slugs(6), result: () => 'failed' }),
    );
    expect(one.verdict).toBe('regressed');
  });

  it('never passes a run that did not complete, overall or per config, but still reports a regression', () => {
    const cancelled = run({ idPrefix: 'r2', status: 'cancelled' });
    const pass = gate(run(), cancelled);
    expect(pass.partial).toBe(true);
    expect(pass.configs[0]!.verdict).toBe('insufficient_data');
    expect(pass.verdict).toBe('insufficient_data');
    expect(pass.notes[0]).toContain('baseline completed, candidate cancelled');
    const regressed = gate(run(), run({ idPrefix: 'r2', status: 'cancelled', result: failsFirst(10) }));
    expect(regressed.verdict).toBe('regressed');
  });

  it('notes context that can explain a change: Hermes version, trials per task, judge, order', () => {
    const base = run({ hermesVersion: null, judged: true, createdAt: new Date(5000) });
    const cand = run({ idPrefix: 'r2', judged: true, judgeModel: 'other', createdAt: new Date(4000) });
    const report = gate(base, cand);
    expect(report.context.hermesVersion).toEqual({ baseline: null, candidate: 'Hermes Agent v0.23.6' });
    expect(report.context.judge).toEqual({ baseline: 'anthropic/j', candidate: 'anthropic/other' });
    const notes = report.notes.join(' ');
    expect(notes).toContain('Hermes version differs: unknown → Hermes Agent v0.23.6');
    expect(notes).toContain('The judge differs (anthropic/j → anthropic/other)');
    expect(notes).toContain('The baseline run is newer than the candidate run.');
    // A judge change does not matter when no task is judged.
    expect(gate(run(), run({ idPrefix: 'r2', judgeModel: 'other' })).notes.join(' ')).not.toContain('judge');
  });
});

describe('gateVerdict', () => {
  const stats = (diff: number, low: number, high: number, pairedTasks = 10) => ({
    pairedTasks,
    passRateDiff: diff,
    passRateDiffCi: { low, high },
    pValue: 0.01,
    scoreDiff: diff,
    scoreDiffCi: null,
    tasksBetter: 0,
    tasksWorse: 0,
    tasksTied: 0,
    minimumDetectableDiff: null,
    notes: [],
  });

  const ok = { tested: 1, unpairedTasks: 0, partial: false };

  it('needs both the adjusted p and the CI', () => {
    expect(gateVerdict(stats(-0.3, -0.5, -0.1), 0.01, 0, ok)).toBe('regressed');
    expect(gateVerdict(stats(-0.3, -0.5, -0.1), 0.05, 0, ok)).toBe('no_significant_change'); // p not below 0.05
    expect(gateVerdict(stats(-0.3, -0.5, 0.1), 0.01, 0, ok)).toBe('no_significant_change'); // CI crosses 0
    expect(gateVerdict(stats(0.3, 0.1, 0.5), 0.01, 0, ok)).toBe('improved');
    expect(gateVerdict(stats(0.3, 0.1, 0.5), 0.01, 0.31, ok)).toBe('no_significant_change');
    expect(gateVerdict(stats(-0.3, -0.5, -0.1, 1), 0.01, 0, ok)).toBe('insufficient_data');
    expect(gateVerdict(stats(-0.3, -0.5, -0.1), null, 0, ok)).toBe('insufficient_data');
  });

  it('never passes on partial, missing or underpowered data, but always reports a regression', () => {
    for (const guard of [
      { ...ok, partial: true },
      { ...ok, unpairedTasks: 1 },
      { ...ok, tested: 64 }, // 2/2^10 × 64 ≥ 0.05
    ]) {
      expect(gateVerdict(stats(0, -0.1, 0.1), 0.9, 0, guard)).toBe('insufficient_data');
      expect(gateVerdict(stats(0.3, 0.1, 0.5), 0.01, 0, guard)).toBe('insufficient_data');
      expect(gateVerdict(stats(-0.3, -0.5, -0.1), 0.01, 0, guard)).toBe('regressed');
    }
    expect(gateVerdict(stats(0, -0.1, 0.1, 5), 0.9, 0, ok)).toBe('insufficient_data'); // 2/32 ≥ 0.05
  });
});

describe('underpowered', () => {
  it('is true when a drop on every task could not reach p < 0.05 after the correction', () => {
    expect(underpowered(5, 1)).toBe(true); // best p 0.0625
    expect(underpowered(6, 1)).toBe(false); // 0.031
    expect(underpowered(6, 2)).toBe(true); // 0.0625 corrected
    expect(underpowered(7, 2)).toBe(false); // 0.031 corrected
  });
});

describe('canonical', () => {
  it('sorts object keys at every depth and keeps array order', () => {
    expect(canonical({ b: 1, a: { d: 2, c: [3, 1] } })).toBe('{"a":{"c":[3,1],"d":2},"b":1}');
    expect(canonical(['b', 'a'])).not.toBe(canonical(['a', 'b']));
  });
});
