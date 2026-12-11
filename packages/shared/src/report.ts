import type { ScorerType } from './scorers.js';
import type { ModelPrice, SnapshotConfig, SnapshotTask, TrialStatus } from './runs.js';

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

export const EXPORT_FORMATS = ['json', 'csv'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
/** The CSV tables of a run export, one per download. */
export const EXPORT_TABLES = ['trials', 'configs', 'comparisons', 'tasks'] as const;
export type ExportTable = (typeof EXPORT_TABLES)[number];

/**
 * A run export as JSON: the report unchanged, plus what is needed to reproduce and cite it.
 * Task prompts, fixtures and scorers are left out: scorers hold the expected answers.
 */
export interface RunExport {
  exportVersion: 1;
  /** The only field that changes between two exports of a finished run. */
  exportedAt: string;
  run: {
    id: string;
    status: string;
    partial: boolean;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    hermesVersion: string | null;
    error: string | null;
  };
  experiment: {
    name: string;
    trialsPerTask: number;
    profileScope: string;
    judge: { provider: string; model: string; price: ModelPrice | null };
  };
  configs: Array<
    Pick<
      SnapshotConfig,
      'label' | 'name' | 'provider' | 'model' | 'toolsets' | 'skills' | 'memoryEnabled' | 'settings'
    > & {
      price: ModelPrice | null;
    }
  >;
  tasks: Array<Pick<SnapshotTask, 'slug' | 'name' | 'position' | 'timeoutSec'> & { difficulty: string | null }>;
  report: RunReport;
}
