import {
  TRIAL_STATUSES,
  type Comparison,
  type ConfigSummary,
  type ReportMethod,
  type RunReport,
  type RunSnapshot,
  type DifficultyRow,
  type TaskRow,
  type TrialStatus,
} from '@evals/shared';
import {
  bootstrapMeanCi,
  mean,
  median,
  minimumDetectableDiff,
  pairedPermutationTest,
  wilsonInterval,
} from './stats.js';

export const CONFIDENCE = 0.95;
export const BOOTSTRAP_RESAMPLES = 10_000;
export const SEED = 42;
/**
 * With fewer *differing* tasks than this, the exact test can never reach p < 0.05
 * (tied tasks carry no information; 5 differing tasks give at best 2/2^5 = 0.0625).
 */
const MIN_TASKS_FOR_SIGNIFICANCE = 6;

export const METHOD: ReportMethod = {
  unit: 'task',
  confidence: CONFIDENCE,
  bootstrapResamples: BOOTSTRAP_RESAMPLES,
  seed: SEED,
  test: 'paired sign-flip permutation test on per-task pass-rate differences',
  verdictRule:
    'better if the 95% CI of the pass-rate difference is entirely above 0 and the permutation test gives p < 0.05; worse if the CI is entirely below 0 and p < 0.05; otherwise no significant difference',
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

/** One task × config: pass rate and mean score over its counted repetitions (null pass rate: none counted). */
export function passCell(trials: ReportTrial[], taskId: string, configId: string) {
  const counted = trials.filter((t) => t.taskId === taskId && t.agentConfigId === configId && counts(t));
  return {
    counted: counted.length,
    passRate: mean(counted.map((t) => (t.status === 'passed' ? 1 : 0))),
    score: mean(counted.map((t) => t.score ?? 0)),
  };
}

/** Builds the comparison report for one run. Pure: same input, same numbers. */
export function buildReport(runId: string, runStatus: string, snapshot: RunSnapshot, trials: ReportTrial[]): RunReport {
  const configs = snapshot.configs.map((c) =>
    summarizeConfig(
      c,
      trials.filter((t) => t.agentConfigId === c.id),
    ),
  );

  const cell = (taskId: string, configId: string) => passCell(trials, taskId, configId);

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

  const [baseline, ...candidates] = snapshot.configs;
  const comparisons: Comparison[] = baseline
    ? candidates.map((candidate) => {
        const pairs = snapshot.tasks
          .map((task) => ({ a: cell(task.id, baseline.id), b: cell(task.id, candidate.id) }))
          .filter(({ a, b }) => a.passRate !== null && b.passRate !== null);
        const diffs = pairs.map(({ a, b }) => (b.passRate as number) - (a.passRate as number));
        const scoreDiffs = pairs.map(({ a, b }) => (b.score as number) - (a.score as number));
        return compare(baseline.label, candidate.label, diffs, scoreDiffs);
      })
    : [];

  return {
    runId,
    runStatus,
    partial: runStatus !== 'completed',
    method: METHOD,
    configs,
    comparisons,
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

/**
 * Paired statistics over per-task differences (candidate − baseline): bootstrap CI, permutation p,
 * detectable difference, notes and the uncorrected verdict. `between` names what is compared in
 * the notes ("the configs", or "the runs" for the cross-run gate).
 */
export function compare(
  baseline: string,
  candidate: string,
  diffs: number[],
  scoreDiffs: number[],
  between = 'the configs',
): Comparison {
  const notes: string[] = [];
  const options = { resamples: BOOTSTRAP_RESAMPLES, confidence: CONFIDENCE, seed: SEED };
  const ci = bootstrapMeanCi(diffs, options);
  const mde = minimumDetectableDiff(diffs);

  const pValue = pairedPermutationTest(diffs, { seed: SEED });
  const differing = diffs.filter((d) => d !== 0).length;
  if (diffs.length > 0 && differing < MIN_TASKS_FOR_SIGNIFICANCE) {
    notes.push(
      `Only ${differing} of ${diffs.length} tasks differ between ${between}: the test cannot reach p < 0.05 with fewer than ${MIN_TASKS_FOR_SIGNIFICANCE} differing tasks.`,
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
  if (diffs.length >= 2 && ci && pValue !== null) {
    // Both must agree: with few tasks the bootstrap CI alone is too optimistic.
    const significant = pValue < 0.05;
    verdict = significant && ci.low > 0 ? 'better' : significant && ci.high < 0 ? 'worse' : 'no_significant_difference';
  }

  return {
    baseline,
    candidate,
    pairedTasks: diffs.length,
    passRateDiff: mean(diffs),
    passRateDiffCi: ci,
    pValue,
    scoreDiff: mean(scoreDiffs),
    scoreDiffCi: bootstrapMeanCi(scoreDiffs, options),
    tasksBetter: diffs.filter((d) => d > 0).length,
    tasksWorse: diffs.filter((d) => d < 0).length,
    tasksTied: diffs.filter((d) => d === 0).length,
    verdict,
    minimumDetectableDiff: mde,
    notes,
  };
}
