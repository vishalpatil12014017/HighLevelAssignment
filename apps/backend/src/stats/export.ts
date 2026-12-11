import { slugify, type ExportTable, type RunExport, type RunReport, type RunSnapshot } from '@evals/shared';
import { withHomeAsTilde } from '../common/paths-for-display.js';
import type { Cell } from './csv.js';
import { COUNTED, counts, type ReportTrial } from './report.js';

/** One trial as the export reads it from the database. */
export interface ExportTrial extends ReportTrial {
  id: string;
  repetition: number;
  passed: boolean | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  error: string | null;
}

/** Everything an export is built from: one consistent read of the run. */
export interface ExportInput {
  run: {
    id: string;
    status: string;
    createdAt: Date;
    startedAt: Date | null;
    finishedAt: Date | null;
    hermesVersion: string | null;
    error: string | null;
  };
  snapshot: RunSnapshot;
  trials: ExportTrial[];
  report: RunReport;
}

export type ExcludedReason = '' | 'cancelled' | 'invalid' | 'unfinished' | 'scorer_error';

/** Why a trial is left out of the pass rate ('' when it counts), by the report's own rule. */
export function excludedReason(trial: Pick<ExportTrial, 'status' | 'scorerError'>): ExcludedReason {
  if (counts(trial)) return '';
  if (trial.status === 'cancelled' || trial.status === 'invalid') return trial.status;
  if (COUNTED.has(trial.status)) return 'scorer_error';
  return 'unfinished';
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);
/** Errors can name the user's home folder; exports get shared. */
const scrub = (text: string | null): string | null => withHomeAsTilde(text);

/** Every table starts with these, so a file stays self-describing when it is passed around alone. */
const RUN_COLUMNS = ['run_id', 'run_status', 'partial', 'hermes_version'];
const runCells = (i: ExportInput): Cell[] => [i.run.id, i.run.status, i.report.partial, scrub(i.run.hermesVersion)];

/**
 * An invalid trial's error quotes what the agent reached, which can be a task file with its
 * expected answer: the export says why it was excluded, without the excerpt.
 */
export const INVALID_TRIAL_ERROR =
  "Excluded: the agent reached the evaluation's own files (the excerpt is on the trial page, not in exports)";

/** Trials in a stable order: task, then config (both in run order), then repetition. */
function orderedTrials(i: ExportInput): ExportTrial[] {
  const taskAt = new Map(i.snapshot.tasks.map((t, n) => [t.id, n]));
  const configAt = new Map(i.snapshot.configs.map((c, n) => [c.id, n]));
  const at = (m: Map<string, number>, id: string) => m.get(id) ?? Number.MAX_SAFE_INTEGER;
  return [...i.trials].sort(
    (a, b) =>
      at(taskAt, a.taskId) - at(taskAt, b.taskId) ||
      at(configAt, a.agentConfigId) - at(configAt, b.agentConfigId) ||
      a.repetition - b.repetition ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0), // not localeCompare: the same bytes on every machine
  );
}

function trialsTable(i: ExportInput): Cell[][] {
  const tasks = new Map(i.snapshot.tasks.map((t) => [t.id, t]));
  const configs = new Map(i.snapshot.configs.map((c) => [c.id, c]));
  const header = [
    ...RUN_COLUMNS,
    'trial_id',
    'task_slug',
    'task_name',
    'difficulty',
    'config_label',
    'config_name',
    'provider',
    'model',
    'repetition',
    'status',
    'passed',
    'counted',
    'excluded_reason',
    'score',
    'cost_usd',
    'judge_cost_usd',
    'duration_ms',
    'started_at',
    'finished_at',
    'error',
  ];
  const rows = orderedTrials(i).map((t): Cell[] => {
    const task = tasks.get(t.taskId);
    const config = configs.get(t.agentConfigId);
    return [
      ...runCells(i),
      t.id,
      task?.slug ?? t.taskId,
      task?.name,
      task?.difficulty,
      config?.label ?? t.agentConfigId,
      config?.name,
      config?.provider,
      config?.model,
      t.repetition,
      t.status,
      t.passed,
      counts(t),
      excludedReason(t),
      t.score,
      t.costUsd, // empty = unpriced, 0 = free
      COUNTED.has(t.status) ? t.judgeCostUsd : null, // the column defaults to 0 before a trial finishes
      t.durationMs,
      iso(t.startedAt),
      iso(t.finishedAt),
      t.status === 'invalid' ? INVALID_TRIAL_ERROR : scrub(t.error),
    ];
  });
  return [header, ...rows];
}

function configsTable(i: ExportInput): Cell[][] {
  const header = [
    ...RUN_COLUMNS,
    'config_label',
    'config_name',
    'provider',
    'model',
    'trials_total',
    'trials_counted',
    'excluded_cancelled',
    'excluded_scorer_error',
    'excluded_invalid',
    'excluded_unfinished',
    'pass_rate',
    'pass_rate_ci_low',
    'pass_rate_ci_high',
    'mean_score',
    'median_duration_ms',
    'agent_usd',
    'judge_usd',
    'per_trial_usd',
    'unpriced_trials',
  ];
  const rows = i.report.configs.map((c): Cell[] => [
    ...runCells(i),
    c.label,
    c.name,
    c.provider,
    c.model,
    c.trials.total,
    c.trials.counted,
    c.trials.excluded.cancelled,
    c.trials.excluded.scorerError,
    c.trials.excluded.invalid,
    c.trials.excluded.unfinished,
    c.passRate,
    c.passRateCi?.low,
    c.passRateCi?.high,
    c.meanScore,
    c.medianDurationMs,
    // The report counts an unpriced trial as $0; a total that leaves trials out is unknown here.
    c.cost.unpricedTrials ? null : c.cost.agentUsd,
    c.cost.judgeUsd,
    c.cost.unpricedTrials ? null : c.cost.perTrialUsd,
    c.cost.unpricedTrials,
  ]);
  return [header, ...rows];
}

function comparisonsTable(i: ExportInput): Cell[][] {
  const header = [
    ...RUN_COLUMNS,
    'baseline',
    'candidate',
    'paired_tasks',
    'pass_rate_diff',
    'pass_rate_diff_ci_low',
    'pass_rate_diff_ci_high',
    'p_value',
    'score_diff',
    'score_diff_ci_low',
    'score_diff_ci_high',
    'tasks_better',
    'tasks_worse',
    'tasks_tied',
    'verdict',
    'minimum_detectable_diff',
    'notes',
  ];
  const rows = i.report.comparisons.map((c): Cell[] => [
    ...runCells(i),
    c.baseline,
    c.candidate,
    c.pairedTasks,
    c.passRateDiff,
    c.passRateDiffCi?.low,
    c.passRateDiffCi?.high,
    c.pValue,
    c.scoreDiff,
    c.scoreDiffCi?.low,
    c.scoreDiffCi?.high,
    c.tasksBetter,
    c.tasksWorse,
    c.tasksTied,
    c.verdict,
    c.minimumDetectableDiff,
    c.notes.join(' | '),
  ]);
  return [header, ...rows];
}

/** Long format: one row per task and config, so it pivots and filters without reshaping. */
function tasksTable(i: ExportInput): Cell[][] {
  const header = [
    ...RUN_COLUMNS,
    'task_slug',
    'task_name',
    'difficulty',
    'judged_by',
    'config_label',
    'counted',
    'pass_rate',
    'differs',
  ];
  const rows = i.report.tasks.flatMap((t) =>
    i.report.configs.map((c): Cell[] => [
      ...runCells(i),
      t.slug,
      t.name,
      t.difficulty,
      t.judgedBy.join(';'),
      c.label,
      t.byConfig[c.label]?.counted ?? 0,
      t.byConfig[c.label]?.passRate,
      t.differs,
    ]),
  );
  return [header, ...rows];
}

const TABLES: Record<ExportTable, (i: ExportInput) => Cell[][]> = {
  trials: trialsTable,
  configs: configsTable,
  comparisons: comparisonsTable,
  tasks: tasksTable,
};

/** One CSV table of the run, header first. Rates are fractions (0-1), costs USD, durations ms. */
export function exportTable(input: ExportInput, table: ExportTable): Cell[][] {
  return TABLES[table](input);
}

/** The JSON export: the report as the API serves it, plus run and experiment context. */
export function exportJson(i: ExportInput, exportedAt: Date): RunExport {
  const e = i.snapshot.experiment;
  return {
    exportVersion: 1,
    exportedAt: exportedAt.toISOString(),
    run: {
      id: i.run.id,
      status: i.run.status,
      partial: i.report.partial,
      createdAt: i.run.createdAt.toISOString(),
      startedAt: iso(i.run.startedAt),
      finishedAt: iso(i.run.finishedAt),
      hermesVersion: scrub(i.run.hermesVersion),
      error: scrub(i.run.error),
    },
    experiment: {
      name: e.name,
      trialsPerTask: e.trialsPerTask,
      profileScope: e.profileScope,
      judge: { provider: e.judge.provider, model: e.judge.model, price: e.judge.price ?? null },
    },
    configs: i.snapshot.configs.map((c) => ({
      label: c.label,
      name: c.name,
      provider: c.provider,
      model: c.model,
      toolsets: c.toolsets,
      skills: c.skills,
      memoryEnabled: c.memoryEnabled,
      settings: c.settings,
      price: c.price ?? null,
    })),
    tasks: i.snapshot.tasks.map((t) => ({
      slug: t.slug,
      name: t.name,
      position: t.position,
      timeoutSec: t.timeoutSec,
      difficulty: t.difficulty ?? null,
    })),
    report: i.report,
  };
}

/** `<experiment>-<run>[-partial]-<table>.<ext>`, ASCII only, so it is safe in a header. */
export function exportFileName(
  experimentName: string,
  runId: string,
  partial: boolean,
  table: string,
  ext: string,
): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '');
  return `${slugify(experimentName) || 'experiment'}-${safe(runId)}${partial ? '-partial' : ''}-${table}.${ext}`;
}
