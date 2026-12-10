import {
  TRIAL_STATUSES,
  type Comparison,
  type ConfigSummary,
  type ReportMethod,
  type RunReport,
  type RunSnapshot,
  type DifficultyRow,
  type Interval,
  type TaskRow,
  type TrialStatus,
} from '@evals/shared';
import {
  bootstrapMeanCi,
  holmAdjust,
  mean,
  median,
  minimumDetectableDiff,
  pairedPermutationTest,
  wilsonInterval,
} from './stats.js';

export const CONFIDENCE = 0.95;
export const BOOTSTRAP_RESAMPLES = 10_000;
export const SEED = 42;
export const ALPHA = 0.05;

/**
 * Fewest *differing* tasks with which the exact test can give p < 0.05 even when multiplied by
 * `m` (Holm's first, strictest step). Tied tasks carry no information, and d differing tasks give
 * at best p = 2/2^d: 6 tasks for one comparison (2/64), 7 for three (3 × 2/128).
 */
export function minTasksForSignificance(m: number): number {
  let d = 1;
  while ((Math.max(m, 1) * 2) / 2 ** d >= ALPHA) d++;
  return d;
}

export const METHOD: ReportMethod = {
  unit: 'task',
  confidence: CONFIDENCE,
  bootstrapResamples: BOOTSTRAP_RESAMPLES,
  seed: SEED,
  test: 'paired sign-flip permutation test on per-task pass-rate differences',
  verdictRule:
    'better if the 95% CI of the pass-rate difference is entirely above 0 and the Holm-adjusted p < 0.05; worse if the CI is entirely below 0 and the adjusted p < 0.05; otherwise no significant difference',
  multipleComparisons:
    'every pair of configs is compared; p-values are Holm-Bonferroni adjusted over all tested pairs, so the chance of any false "better" or "worse" in the run stays at 5%. With two configs nothing changes. Confidence intervals are per comparison, not adjusted',
  failures:
    'error and timeout trials count as failures; cancelled, unfinished, scorer-error and invalid (integrity) trials are excluded',
};

export interface ReportTrial {
  taskId: string;
  agentConfigId: string;
  status: string;
  score: number | null;
  costUsd: number | null;
  judgeCostUsd: number;
  durationMs: number | null;
  /** A scorer itself broke (e.g. judge API down) — not the agent's fault, so excluded. */
  scorerError: boolean;
}

const COUNTED: ReadonlySet<string> = new Set(['passed', 'failed', 'error', 'timeout']);

function counts(trial: ReportTrial): boolean {
  return COUNTED.has(trial.status) && !trial.scorerError;
}

/** Builds the comparison report for one run. Pure: same input, same numbers. */
export function buildReport(runId: string, runStatus: string, snapshot: RunSnapshot, trials: ReportTrial[]): RunReport {
  const configs = snapshot.configs.map((c) =>
    summarizeConfig(
      c,
      trials.filter((t) => t.agentConfigId === c.id),
    ),
  );

  // Per task × config: pass rate and mean score over counted repetitions.
  const cell = (taskId: string, configId: string) => {
    const counted = trials.filter((t) => t.taskId === taskId && t.agentConfigId === configId && counts(t));
    return {
      counted: counted.length,
      passRate: mean(counted.map((t) => (t.status === 'passed' ? 1 : 0))),
      score: mean(counted.map((t) => t.score ?? 0)),
    };
  };

  const tasks: TaskRow[] = snapshot.tasks.map((task) => {
    const byConfig: TaskRow['byConfig'] = {};
    for (const c of snapshot.configs) {
      const { passRate, counted } = cell(task.id, c.id);
      byConfig[c.label] = { passRate, counted };
    }
    const rates = Object.values(byConfig)
      .map((v) => v.passRate)
      .filter((r): r is number => r !== null);
    return {
      taskId: task.id,
      slug: task.slug,
      name: task.name,
      byConfig,
      differs: new Set(rates).size > 1,
      difficulty: task.difficulty ?? null,
      judgedBy: [...new Set(task.scorers.filter((sc) => sc.required).map((sc) => sc.type))],
    };
  });

  // Per difficulty label, in the order labels first appear in the suite (benchmarks list them easy to hard).
  const byDifficulty: DifficultyRow[] = [];
  for (const label of new Set(snapshot.tasks.flatMap((t) => (t.difficulty ? [t.difficulty] : [])))) {
    const ids = new Set(snapshot.tasks.filter((t) => t.difficulty === label).map((t) => t.id));
    const byConfig: DifficultyRow['byConfig'] = {};
    for (const c of snapshot.configs) {
      const counted = trials.filter((t) => ids.has(t.taskId) && t.agentConfigId === c.id && counts(t));
      byConfig[c.label] = {
        counted: counted.length,
        passRate: mean(counted.map((t) => (t.status === 'passed' ? 1 : 0))),
      };
    }
    byDifficulty.push({ difficulty: label, tasks: ids.size, byConfig });
  }

  // Every pair, baseline pairs first (A-B, A-C, ..., then B-C, ...). Measured first, then Holm's
  // correction over the ones that were tested, then verdicts from the adjusted p-values.
  const cells = new Map(
    snapshot.tasks.flatMap((task) => snapshot.configs.map((c) => [`${task.id}|${c.id}`, cell(task.id, c.id)] as const)),
  );
  const measured = snapshot.configs.flatMap((baseline, i) =>
    snapshot.configs.slice(i + 1).map((candidate) => {
      const pairs = snapshot.tasks
        .map((task) => ({ a: cells.get(`${task.id}|${baseline.id}`)!, b: cells.get(`${task.id}|${candidate.id}`)! }))
        .filter(({ a, b }) => a.passRate !== null && b.passRate !== null);
      const diffs = pairs.map(({ a, b }) => (b.passRate as number) - (a.passRate as number));
      const scoreDiffs = pairs.map(({ a, b }) => (b.score as number) - (a.score as number));
      return measure(baseline.label, candidate.label, diffs, scoreDiffs);
    }),
  );
  const adjusted = holmAdjust(measured.map((m) => (m.tested ? m.pValue : null)));
  const testedComparisons = measured.filter((m) => m.tested).length;
  const comparisons = measured.map((m, i) => decide(m, adjusted[i] ?? null, testedComparisons));

  return {
    runId,
    runStatus,
    partial: runStatus !== 'completed',
    method: METHOD,
    configs,
    comparisons,
    testedComparisons,
    tasks,
    byDifficulty,
  };
}

function summarizeConfig(config: RunSnapshot['configs'][number], trials: ReportTrial[]): ConfigSummary {
  const statusCounts = Object.fromEntries(TRIAL_STATUSES.map((s) => [s, 0])) as Record<TrialStatus, number>;
  for (const t of trials) {
    if (t.status in statusCounts) statusCounts[t.status as TrialStatus] += 1;
  }
  const counted = trials.filter(counts);
  const passed = counted.filter((t) => t.status === 'passed').length;
  const finished = trials.filter((t) => COUNTED.has(t.status));
  const agentUsd = finished.reduce((s, t) => s + (t.costUsd ?? 0), 0);
  const judgeUsd = finished.reduce((s, t) => s + t.judgeCostUsd, 0);
  return {
    configId: config.id,
    label: config.label,
    name: config.name,
    provider: config.provider,
    model: config.model,
    trials: {
      total: trials.length,
      counted: counted.length,
      excluded: {
        cancelled: statusCounts.cancelled,
        scorerError: trials.filter((t) => COUNTED.has(t.status) && t.scorerError).length,
        invalid: statusCounts.invalid,
        unfinished: statusCounts.queued + statusCounts.running,
      },
    },
    statusCounts,
    passRate: counted.length ? passed / counted.length : null,
    passRateCi: wilsonInterval(passed, counted.length),
    meanScore: mean(counted.map((t) => t.score ?? 0)),
    cost: {
      agentUsd,
      judgeUsd,
      perTrialUsd: finished.length ? (agentUsd + judgeUsd) / finished.length : null,
      unpricedTrials: finished.filter((t) => t.costUsd === null).length,
    },
    medianDurationMs: median(finished.map((t) => t.durationMs).filter((d): d is number => d !== null)),
  };
}

interface Measured {
  baseline: string;
  candidate: string;
  diffs: number[];
  scoreDiffs: number[];
  ci: Interval | null;
  scoreCi: Interval | null;
  pValue: number | null;
  /** Gets a p-value in Holm's family and a verdict: at least 2 paired tasks. */
  tested: boolean;
}

type PairStats = Pick<Measured, 'ci' | 'scoreCi' | 'pValue'>;

const BOOTSTRAP = { resamples: BOOTSTRAP_RESAMPLES, confidence: CONFIDENCE, seed: SEED };

/**
 * The resampling is the slow part (about 15 ms a pair with 30 tasks, and n configs make
 * n(n-1)/2 pairs). Its results depend only on the differences, with a fixed seed, so they are
 * kept by value: a finished run's report is computed once, and while a run is going only the
 * pairs whose tasks changed are recomputed. Same input, same numbers, cached or not.
 */
const STATS_CACHE_SIZE = 2_000;
const statsCache = new Map<string, PairStats>();
let computedPairs = 0;

function pairStats(diffs: number[], scoreDiffs: number[]): PairStats {
  const key = `${diffs.join(',')}|${scoreDiffs.join(',')}`;
  const hit = statsCache.get(key);
  if (hit) {
    statsCache.delete(key); // re-inserted below as the most recently used
    statsCache.set(key, hit);
    return hit;
  }
  computedPairs++;
  const stats = {
    ci: bootstrapMeanCi(diffs, BOOTSTRAP),
    scoreCi: bootstrapMeanCi(scoreDiffs, BOOTSTRAP),
    pValue: pairedPermutationTest(diffs, { seed: SEED }),
  };
  statsCache.set(key, stats);
  if (statsCache.size > STATS_CACHE_SIZE) statsCache.delete(statsCache.keys().next().value!);
  return stats;
}

/** For tests: how many pairs were computed (not taken from the cache) since the last clear. */
export const pairStatsCache = {
  computed: () => computedPairs,
  clear: () => {
    statsCache.clear();
    computedPairs = 0;
  },
};

function measure(baseline: string, candidate: string, diffs: number[], scoreDiffs: number[]): Measured {
  const { ci, scoreCi, pValue } = pairStats(diffs, scoreDiffs);
  return {
    baseline,
    candidate,
    diffs,
    scoreDiffs,
    ci,
    scoreCi,
    pValue,
    tested: diffs.length >= 2 && ci !== null && pValue !== null,
  };
}

function verdictOf(ci: Interval, p: number): Comparison['verdict'] {
  // Both must agree: with few tasks the bootstrap CI alone is too optimistic.
  const significant = p < ALPHA;
  return significant && ci.low > 0 ? 'better' : significant && ci.high < 0 ? 'worse' : 'no_significant_difference';
}

function decide(m: Measured, pValueAdjusted: number | null, tested: number): Comparison {
  const { diffs, ci, pValue } = m;
  const notes: string[] = [];
  const mde = minimumDetectableDiff(diffs);

  const differing = diffs.filter((d) => d !== 0).length;
  const needed = minTasksForSignificance(tested);
  if (diffs.length > 0 && differing < needed) {
    notes.push(
      tested > 1
        ? `Only ${differing} of ${diffs.length} tasks differ between the configs: corrected for ${tested} comparisons, the test needs at least ${needed} differing tasks to reach p < 0.05.`
        : `Only ${differing} of ${diffs.length} tasks differ between the configs: the test cannot reach p < 0.05 with fewer than ${needed} differing tasks.`,
    );
  }
  if (diffs.length >= 2 && mde === null) {
    notes.push('Every task changed by the same amount, so the detectable difference cannot be estimated.');
  }
  if (mde !== null) {
    notes.push(
      `With ${diffs.length} tasks, differences smaller than about ${Math.round(mde * 100)} percentage points are unlikely to be detected.`,
    );
  }

  let verdict: Comparison['verdict'] = 'insufficient_data';
  if (m.tested && ci && pValue !== null && pValueAdjusted !== null) {
    verdict = verdictOf(ci, pValueAdjusted);
    const uncorrected = verdictOf(ci, pValue);
    if (uncorrected !== verdict) {
      notes.push(
        `Without the correction for ${tested} comparisons this would be "${uncorrected.replaceAll('_', ' ')}" (p = ${pValue.toFixed(3)}, ${pValueAdjusted.toFixed(3)} after Holm's correction).`,
      );
    }
  }

  return {
    baseline: m.baseline,
    candidate: m.candidate,
    pairedTasks: diffs.length,
    passRateDiff: mean(diffs),
    passRateDiffCi: ci,
    pValue,
    pValueAdjusted: m.tested ? pValueAdjusted : null,
    scoreDiff: mean(m.scoreDiffs),
    scoreDiffCi: m.scoreCi,
    tasksBetter: diffs.filter((d) => d > 0).length,
    tasksWorse: diffs.filter((d) => d < 0).length,
    tasksTied: diffs.filter((d) => d === 0).length,
    verdict,
    minimumDetectableDiff: mde,
    notes,
  };
}
