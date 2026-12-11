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

export interface Comparison {
  baseline: string;
  candidate: string;
  pairedTasks: number;
  /** Mean over tasks of (candidate pass rate - baseline pass rate). */
  passRateDiff: number | null;
  passRateDiffCi: Interval | null;
  pValue: number | null;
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
  comparisons: Comparison[];
  tasks: TaskRow[];
  /** Empty when no task in the run has a difficulty label. */
  byDifficulty: DifficultyRow[];
}

/** Cross-run regression gate: how a config did in a later run of the same experiment. */
export type GateVerdict = 'regressed' | 'improved' | 'no_significant_change' | 'insufficient_data';

export interface ConfigGate {
  /** Configs are matched across the two runs by slug, never by label or position. */
  configSlug: string;
  name: string;
  baselineLabel: string;
  candidateLabel: string;
  /** Paired statistics over the tasks both runs have (candidate run − baseline run), uncorrected. */
  comparison: Omit<Comparison, 'baseline' | 'candidate' | 'verdict'>;
  /** Holm-adjusted p over the tested configs; the gate verdict uses this one. Null when not tested. */
  pValueAdjusted: number | null;
  verdict: GateVerdict;
  /** Config fields that differ between the two runs' snapshots, e.g. ['model', 'skills']. */
  changedFields: string[];
  /** Tasks both runs have that this config has no counted trial for in one of them (left out). */
  unpairedTasks: string[];
  /** Error and timeout trials on the shared tasks; they count as failures (D36). */
  errorTrials: { baseline: number; candidate: number };
}

export interface RunComparisonReport {
  candidateRunId: string;
  baselineRunId: string;
  /** Regressed if any config regressed; never a pass on missing or partial data. */
  verdict: GateVerdict;
  /** Smallest pass-rate drop (0-1) that counts as a regression, and rise that counts as an improvement. */
  minDrop: number;
  /** True when either run did not complete (only with allowPartial). */
  partial: boolean;
  configs: ConfigGate[];
  unmatched: {
    tasks: { baseline: string[]; candidate: string[] };
    configs: { baseline: string[]; candidate: string[] };
  };
  /** Slugs of tasks whose prompt, time limit, files or scorers differ between the runs. */
  changedTasks: string[];
  context: {
    hermesVersion: { baseline: string | null; candidate: string | null };
    trialsPerTask: { baseline: number; candidate: number };
    /** "provider/model" */
    judge: { baseline: string; candidate: string };
  };
  notes: string[];
  /** `verdictRule` is the gate's rule here, not the per-run report's. */
  method: ReportMethod & { multipleComparisons: string };
}
