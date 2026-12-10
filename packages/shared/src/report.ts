import type { ScorerType } from './scorers.js';
import type { TrialStatus } from './runs.js';

export type Verdict = 'better' | 'worse' | 'no_significant_difference' | 'insufficient_data';

export interface Interval {
  low: number;
  high: number;
}

/** How the numbers in a report were produced, so readers can check the method. */
export interface ReportMethod {
  unit: 'task';
  confidence: number;
  bootstrapResamples: number;
  seed: number;
  test: 'paired sign-flip permutation test on per-task pass-rate differences';
  verdictRule: string;
  /** How p-values are corrected when a run makes more than one comparison. */
  multipleComparisons: string;
  failures: string;
}

export interface ConfigSummary {
  configId: string;
  label: string;
  name: string;
  provider: string;
  model: string;
  trials: {
    total: number;
    /** Trials that count toward pass rate (passed, failed, error, timeout). */
    counted: number;
    excluded: { cancelled: number; scorerError: number; invalid: number; unfinished: number };
  };
  statusCounts: Record<TrialStatus, number>;
  passRate: number | null;
  passRateCi: Interval | null;
  meanScore: number | null;
  cost: { agentUsd: number; judgeUsd: number; perTrialUsd: number | null; unpricedTrials: number };
  medianDurationMs: number | null;
}

export interface TaskRow {
  taskId: string;
  slug: string;
  name: string;
  /** Pass rate per config label, over that config's counted repetitions. */
  byConfig: Record<string, { passRate: number | null; counted: number }>;
  /** True when the configs' pass rates on this task are not all equal. */
  differs: boolean;
  difficulty: string | null;
  /** How the task is judged: the types of its required scorers, in order, without repeats. */
  judgedBy: ScorerType[];
}

/**
 * Pass rates per difficulty label, in suite order. Descriptive only: a few tasks per label are
 * too few for a test of their own, so the verdict stays on the whole suite.
 */
export interface DifficultyRow {
  difficulty: string;
  tasks: number;
  /** Pass rate per config label over all counted trials of these tasks. */
  byConfig: Record<string, { passRate: number | null; counted: number }>;
}

/**
 * One pair of configs, paired by task. `baseline` is the earlier config of the pair (config A for
 * the comparisons against the baseline), `candidate` the later one; differences are candidate
 * minus baseline.
 */
export interface Comparison {
  baseline: string;
  candidate: string;
  pairedTasks: number;
  /** Mean over tasks of (candidate pass rate - baseline pass rate). */
  passRateDiff: number | null;
  passRateDiffCi: Interval | null;
  /** The permutation test's p-value for this comparison alone. */
  pValue: number | null;
  /**
   * `pValue` after Holm's correction over the run's tested comparisons (`testedComparisons`); the
   * verdict uses this one. Equal to `pValue` when only one comparison is tested. Null when this
   * comparison was not tested (too few paired tasks).
   */
  pValueAdjusted: number | null;
  scoreDiff: number | null;
  scoreDiffCi: Interval | null;
  tasksBetter: number;
  tasksWorse: number;
  tasksTied: number;
  verdict: Verdict;
  /** Smallest pass-rate difference this task set would likely detect (80% power, 5% level). */
  minimumDetectableDiff: number | null;
  notes: string[];
}

export interface RunReport {
  runId: string;
  runStatus: string;
  /** True while the run is unfinished, or when it was cancelled or failed. */
  partial: boolean;
  method: ReportMethod;
  configs: ConfigSummary[];
  /**
   * Every pair of configs: first each config against the baseline (A vs B, A vs C, ...), then the
   * other pairs (B vs C, ...). With n configs there are n(n-1)/2.
   */
  comparisons: Comparison[];
  /** How many comparisons got a p-value and a verdict: the m of Holm's correction. */
  testedComparisons: number;
  tasks: TaskRow[];
  /** Empty when no task in the run has a difficulty label. */
  byDifficulty: DifficultyRow[];
}
