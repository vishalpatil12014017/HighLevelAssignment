import type {
  ConfigGate,
  GateVerdict,
  RunComparisonReport,
  RunSnapshot,
  SnapshotConfig,
  SnapshotTask,
} from '@evals/shared';
import { compare, METHOD, passCell, type ReportTrial } from './report.js';
import { holmAdjust } from './stats.js';

/** One run as the gate needs it: its frozen snapshot and its trials. */
export interface LoadedRun {
  id: string;
  status: string;
  experimentId: string;
  hermesVersion: string | null;
  createdAt: Date;
  snapshot: RunSnapshot;
  trials: ReportTrial[];
}

export interface GateOptions {
  /** Smallest pass-rate change (0-1) that counts as a regression or an improvement. */
  minDrop: number;
}

const ALPHA = 0.05;
/** What a task or config is, for "did it change between the runs?"; ids, names and positions are left out. */
const TASK_FIELDS = ['prompt', 'timeoutSec', 'fixtures', 'scorers'] as const satisfies readonly (keyof SnapshotTask)[];
const CONFIG_FIELDS = [
  'provider',
  'model',
  'toolsets',
  'skills',
  'memoryEnabled',
  'settings',
] as const satisfies readonly (keyof SnapshotConfig)[];

const GATE_METHOD = {
  ...METHOD,
  multipleComparisons:
    'Holm–Bonferroni over the configs tested (one test per config in both runs); confidence intervals are not adjusted',
  gateRule:
    'per config, over the tasks both runs have (paired by slug): regressed if the 95% CI of (candidate run − baseline run) pass rate is entirely below 0, the Holm-adjusted p < 0.05 and the drop is at least minDrop; improved the same way upwards; insufficient data with fewer than 2 paired tasks. Overall: regressed if any config regressed, otherwise insufficient data if any config is, and never a pass when a run did not complete',
};

/** JSON with object keys sorted, so equal content always gives equal text. Array order counts. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

const differs = <T>(a: T, b: T, fields: readonly (keyof T)[]) =>
  fields.filter((f) => canonical(a[f]) !== canonical(b[f])).map(String);

/** A config's gate verdict from its paired statistics and Holm-adjusted p. */
export function gateVerdict(c: ConfigGate['comparison'], pAdjusted: number | null, minDrop: number): GateVerdict {
  const ci = c.passRateDiffCi;
  const diff = c.passRateDiff;
  if (c.pairedTasks < 2 || pAdjusted === null || !ci || diff === null) return 'insufficient_data';
  if (pAdjusted < ALPHA && ci.high < 0 && -diff >= minDrop) return 'regressed';
  if (pAdjusted < ALPHA && ci.low > 0 && diff >= minDrop) return 'improved';
  return 'no_significant_change';
}

/**
 * Compares a later run of an experiment (candidate) with an earlier one (baseline), config by
 * config. Tasks and configs are paired by slug from the two frozen snapshots, never by id or
 * label: ids change when a task moves suite and labels are list positions. Pure: same input,
 * same numbers. The caller has already checked that the runs are comparable.
 */
export function compareRuns(base: LoadedRun, cand: LoadedRun, options: GateOptions): RunComparisonReport {
  const candTasks = new Map(cand.snapshot.tasks.map((t) => [t.slug, t]));
  const baseTaskSlugs = new Set(base.snapshot.tasks.map((t) => t.slug));
  const shared = base.snapshot.tasks.filter((t) => candTasks.has(t.slug));
  const changedTasks = shared.filter((t) => differs(t, candTasks.get(t.slug)!, TASK_FIELDS).length).map((t) => t.slug);

  const candConfigs = new Map(cand.snapshot.configs.map((c) => [c.slug, c]));
  const baseConfigSlugs = new Set(base.snapshot.configs.map((c) => c.slug));
  const common = base.snapshot.configs.filter((c) => candConfigs.has(c.slug));

  const measured = common.map((bc) => {
    const cc = candConfigs.get(bc.slug)!;
    const pairs = shared
      .map((t) => ({
        a: passCell(base.trials, t.id, bc.id),
        b: passCell(cand.trials, candTasks.get(t.slug)!.id, cc.id),
      }))
      .filter(({ a, b }) => a.passRate !== null && b.passRate !== null);
    const diffs = pairs.map(({ a, b }) => (b.passRate as number) - (a.passRate as number));
    const scoreDiffs = pairs.map(({ a, b }) => (b.score as number) - (a.score as number));
    // The uncorrected verdict is dropped: the gate decides on the Holm-adjusted p.
    const {
      baseline: _baseline,
      candidate: _candidate,
      verdict: _verdict,
      ...comparison
    } = compare(bc.slug, cc.slug, diffs, scoreDiffs, 'the runs');
    const tested = comparison.pairedTasks >= 2 && comparison.pValue !== null && comparison.passRateDiffCi !== null;
    return { bc, cc, comparison, tested };
  });
  const adjusted = holmAdjust(measured.map((m) => (m.tested ? m.comparison.pValue : null)));

  const configs: ConfigGate[] = measured.map(({ bc, cc, comparison }, i) => ({
    configSlug: bc.slug,
    name: cc.name,
    baselineLabel: bc.label,
    candidateLabel: cc.label,
    comparison,
    pValueAdjusted: adjusted[i] ?? null,
    verdict: gateVerdict(comparison, adjusted[i] ?? null, options.minDrop),
    changedFields: differs(bc, cc, CONFIG_FIELDS),
  }));

  const verdicts = configs.map((c) => c.verdict);
  let verdict: GateVerdict = verdicts.includes('regressed')
    ? 'regressed'
    : verdicts.length === 0 || verdicts.includes('insufficient_data')
      ? 'insufficient_data'
      : verdicts.includes('improved')
        ? 'improved'
        : 'no_significant_change';

  const notes: string[] = [];
  const partial = base.status !== 'completed' || cand.status !== 'completed';
  if (partial) {
    notes.push(
      `A run did not complete (baseline ${base.status}, candidate ${cand.status}): a regression is still reported, but missing trials cannot show that nothing got worse.`,
    );
    if (verdict !== 'regressed') verdict = 'insufficient_data';
  }
  const tested = measured.filter((m) => m.tested).length;
  if (tested > 1) notes.push(`p-values are corrected for ${tested} configs (Holm).`);
  if (changedTasks.length) {
    notes.push(
      `${changedTasks.length} task(s) changed between the runs (${changedTasks.join(', ')}): a difference on them may come from the task, not the config.`,
    );
  }
  const onlyBase = base.snapshot.tasks.filter((t) => !candTasks.has(t.slug)).map((t) => t.slug);
  const onlyCand = cand.snapshot.tasks.filter((t) => !baseTaskSlugs.has(t.slug)).map((t) => t.slug);
  if (onlyBase.length || onlyCand.length) {
    notes.push(
      `Tasks in only one run are left out (baseline only: ${onlyBase.join(', ') || 'none'}; candidate only: ${onlyCand.join(', ') || 'none'}).`,
    );
  }
  const configsOnlyBase = base.snapshot.configs.filter((c) => !candConfigs.has(c.slug)).map((c) => c.slug);
  const configsOnlyCand = cand.snapshot.configs.filter((c) => !baseConfigSlugs.has(c.slug)).map((c) => c.slug);
  if (configsOnlyBase.length || configsOnlyCand.length) {
    notes.push(
      `Configs in only one run are not compared (baseline only: ${configsOnlyBase.join(', ') || 'none'}; candidate only: ${configsOnlyCand.join(', ') || 'none'}).`,
    );
  }
  if (base.hermesVersion !== cand.hermesVersion) {
    notes.push(
      `Hermes version differs: ${base.hermesVersion ?? 'unknown'} → ${cand.hermesVersion ?? 'unknown'}. A change can come from Hermes as well as from the config.`,
    );
  }
  if (base.snapshot.experiment.trialsPerTask !== cand.snapshot.experiment.trialsPerTask) {
    notes.push(
      `Trials per task differ (${base.snapshot.experiment.trialsPerTask} → ${cand.snapshot.experiment.trialsPerTask}), so per-task pass rates have a different granularity.`,
    );
  }
  const judgeOf = (s: RunSnapshot) => `${s.experiment.judge.provider}/${s.experiment.judge.model}`;
  const judged = shared.some((t) => candTasks.get(t.slug)!.scorers.some((s) => s.type === 'llm_judge'));
  if (judged && judgeOf(base.snapshot) !== judgeOf(cand.snapshot)) {
    notes.push(
      `The judge differs (${judgeOf(base.snapshot)} → ${judgeOf(cand.snapshot)}), so judged tasks are not graded the same way.`,
    );
  }
  if (base.createdAt > cand.createdAt) notes.push('The baseline run is newer than the candidate run.');

  return {
    candidateRunId: cand.id,
    baselineRunId: base.id,
    verdict,
    minDrop: options.minDrop,
    partial,
    configs,
    unmatched: {
      tasks: { baseline: onlyBase, candidate: onlyCand },
      configs: { baseline: configsOnlyBase, candidate: configsOnlyCand },
    },
    changedTasks,
    context: {
      hermesVersion: { baseline: base.hermesVersion, candidate: cand.hermesVersion },
      trialsPerTask: {
        baseline: base.snapshot.experiment.trialsPerTask,
        candidate: cand.snapshot.experiment.trialsPerTask,
      },
      judge: { baseline: judgeOf(base.snapshot), candidate: judgeOf(cand.snapshot) },
    },
    notes,
    method: GATE_METHOD,
  };
}
