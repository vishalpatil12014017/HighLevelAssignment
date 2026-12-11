import { homedir } from 'node:os';
import type { RunSnapshot, SnapshotConfig } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { csvText } from '../../src/stats/csv.js';
import {
  excludedReason,
  INVALID_TRIAL_ERROR,
  exportFileName,
  exportJson,
  exportTable,
  type ExportInput,
  type ExportTrial,
} from '../../src/stats/export.js';
import { buildReport } from '../../src/stats/report.js';

const config = (id: string, label: string, name = id): SnapshotConfig => ({
  id,
  slug: id,
  name,
  label,
  provider: 'anthropic',
  model: 'claude-haiku-5-5',
  toolsets: [],
  skills: [],
  memoryEnabled: false,
  settings: {},
  price: null,
});

const snapshot: RunSnapshot = {
  experiment: {
    id: 'e',
    name: 'My Suite!',
    trialsPerTask: 2,
    profileScope: 'trial',
    judge: { provider: 'anthropic', model: 'j' },
  },
  tasks: [
    {
      id: 't0',
      slug: 'first',
      name: '=HYPERLINK("http://x","y")',
      position: 0,
      prompt: 'SECRET PROMPT',
      timeoutSec: 10,
      difficulty: '@hard',
      fixtures: [],
      scorers: [
        { type: 'exact', expected: 'ANSWER-391', required: true },
        { type: 'regex', pattern: '3', required: true },
      ] as never,
    },
    {
      id: 't1',
      slug: 'second',
      name: 'Second',
      position: 1,
      prompt: 'p',
      timeoutSec: 10,
      fixtures: [],
      scorers: [] as never,
    },
  ],
  configs: [config('a', 'A', '+SUM(1)'), config('b', 'B')],
};

let n = 0;
const trial = (
  taskId: string,
  agentConfigId: string,
  repetition: number,
  status: string,
  extra: Partial<ExportTrial> = {},
): ExportTrial => ({
  id: `trial-${n++}`,
  taskId,
  agentConfigId,
  repetition,
  status,
  passed: ['passed', 'failed', 'error', 'timeout'].includes(status) ? status === 'passed' : null,
  score: status === 'passed' ? 1 : status === 'queued' ? null : 0,
  costUsd: 0.25,
  judgeCostUsd: 0,
  durationMs: 1000,
  startedAt: new Date('2026-01-01T00:00:00Z'),
  finishedAt: new Date('2026-01-01T00:00:01Z'),
  error: null,
  scorerError: false,
  ...extra,
});

function input(trials: ExportTrial[], status = 'completed', error: string | null = null): ExportInput {
  return {
    run: {
      id: 'run-1',
      status,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      startedAt: null,
      finishedAt: null,
      hermesVersion: 'Hermes v1',
      error,
    },
    snapshot,
    trials,
    report: buildReport('run-1', status, snapshot, trials),
  };
}

const trials = (): ExportTrial[] => [
  trial('t1', 'b', 2, 'failed'),
  trial('t1', 'a', 1, 'passed'),
  trial('t0', 'b', 1, 'passed', { costUsd: null }),
  trial('t0', 'a', 2, 'error', { error: `boom in ${homedir()}/project\nsecond line` }),
  trial('t0', 'a', 1, 'passed'),
  trial('t1', 'a', 2, 'cancelled'),
  trial('t1', 'b', 1, 'queued', { startedAt: null, finishedAt: null, durationMs: null }),
  trial('t0', 'b', 2, 'passed', { scorerError: true }),
];

const column = (rows: unknown[][], name: string) => {
  const at = (rows[0] as string[]).indexOf(name);
  return rows.slice(1).map((r) => r[at]);
};

describe('exportTable', () => {
  it('orders trials by task, then config, then repetition, whatever the input order', () => {
    const rows = exportTable(input(trials()), 'trials');
    const key = (r: unknown[]) => `${r[5]}/${r[8]}/${r[12]}`; // task_slug / config_label / repetition
    expect(rows.slice(1).map(key)).toEqual([
      'first/A/1',
      'first/A/2',
      'first/B/1',
      'first/B/2',
      'second/A/1',
      'second/A/2',
      'second/B/1',
      'second/B/2',
    ]);
  });

  it('starts every table with the run columns', () => {
    for (const table of ['trials', 'configs', 'comparisons', 'tasks'] as const) {
      const rows = exportTable(input(trials(), 'running'), table);
      expect(rows[0]!.slice(0, 4)).toEqual(['run_id', 'run_status', 'partial', 'hermes_version']);
      for (const row of rows.slice(1)) expect(row.slice(0, 4)).toEqual(['run-1', 'running', true, 'Hermes v1']);
    }
  });

  it('says why a trial is not counted, by the report rule', () => {
    const rows = exportTable(input(trials()), 'trials');
    const byStatus = Object.fromEntries(
      rows
        .slice(1)
        .map((r, i) => [
          `${column(rows, 'status')[i]}${column(rows, 'excluded_reason')[i] === 'scorer_error' ? '*' : ''}`,
          [column(rows, 'counted')[i], column(rows, 'excluded_reason')[i]],
        ]),
    );
    expect(byStatus).toMatchObject({
      passed: [true, ''],
      'passed*': [false, 'scorer_error'],
      error: [true, ''],
      cancelled: [false, 'cancelled'],
      queued: [false, 'unfinished'],
    });
    const reasons = Object.fromEntries(
      ['queued', 'running', 'passed', 'failed', 'error', 'timeout', 'cancelled', 'invalid'].map((status) => [
        status,
        excludedReason({ status, scorerError: false }),
      ]),
    );
    expect(reasons).toEqual({
      queued: 'unfinished',
      running: 'unfinished',
      passed: '',
      failed: '',
      error: '',
      timeout: '',
      cancelled: 'cancelled',
      invalid: 'invalid',
    });
  });

  it('keeps missing values empty, not zero, and counts unpriced trials', () => {
    const i = input(trials());
    const rows = exportTable(i, 'trials');
    const queued = rows.find((r) => r.includes('queued'))!;
    const at = (name: string) => (rows[0] as string[]).indexOf(name);
    expect([queued[at('passed')], queued[at('score')], queued[at('duration_ms')], queued[at('started_at')]]).toEqual([
      null,
      null,
      null,
      null,
    ]);
    expect(column(rows, 'cost_usd')).toContain(null);
    expect(column(exportTable(i, 'configs'), 'unpriced_trials')).toEqual([0, 1]);
  });

  it('leaves judge cost empty until a trial finishes, and config cost totals empty when a trial is unpriced', () => {
    const i = input(trials());
    const rows = exportTable(i, 'trials');
    const judge = Object.fromEntries(
      rows.slice(1).map((r, n) => [column(rows, 'status')[n], column(rows, 'judge_cost_usd')[n]]),
    );
    expect(judge).toMatchObject({ queued: null, cancelled: null, failed: 0, error: 0 });
    const configs = exportTable(i, 'configs');
    expect(column(configs, 'unpriced_trials')).toEqual([0, 1]);
    expect(column(configs, 'agent_usd')[0]).toBeCloseTo(0.75); // 3 finished trials of A at $0.25
    expect(column(configs, 'per_trial_usd')[0]).toBeTypeOf('number');
    expect([column(configs, 'agent_usd')[1], column(configs, 'per_trial_usd')[1]]).toEqual([null, null]);
  });

  it('leaves the integrity excerpt of an invalid trial out, since it can quote an expected answer', () => {
    const leak = trial('t0', 'a', 3, 'invalid', {
      error:
        "Integrity: the agent accessed the evaluation's own files (terminal: /repo/tasks/x/task.yaml:5: expected: ANSWER-391)",
    });
    const text = csvText(exportTable(input([...trials(), leak]), 'trials'));
    expect(text).not.toContain('ANSWER-391');
    expect(text).toContain(INVALID_TRIAL_ERROR);
  });

  it('hides the home folder in the Hermes version too', () => {
    const i = input(trials());
    i.run.hermesVersion = `Hermes v1 (${homedir()}/.local/bin/hermes)`;
    expect(csvText(exportTable(i, 'configs'))).not.toContain(homedir());
    expect(exportJson(i, new Date()).run.hermesVersion).toBe('Hermes v1 (~/.local/bin/hermes)');
  });

  it('writes errors with the home folder hidden', () => {
    const text = csvText(exportTable(input(trials()), 'trials'));
    expect(text).not.toContain(homedir());
    expect(text).toContain('"boom in ~/project\nsecond line"');
  });

  it('neutralises formula-like names and labels in the CSV', () => {
    const text = csvText(exportTable(input(trials()), 'trials'));
    expect(text).toContain('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(text).toContain(",'+SUM(1),");
    expect(text).toContain(",'@hard,");
  });

  it('has one comparison row with notes joined, and a task row per task and config', () => {
    const i = input(trials());
    const comparisons = exportTable(i, 'comparisons');
    expect(comparisons).toHaveLength(2);
    expect(column(comparisons, 'notes')[0]).toBe(i.report.comparisons[0]!.notes.join(' | '));
    expect(column(comparisons, 'pass_rate_diff')[0]).toBe(i.report.comparisons[0]!.passRateDiff);

    const tasks = exportTable(i, 'tasks');
    expect(tasks).toHaveLength(1 + 2 * 2);
    expect(column(tasks, 'judged_by')).toEqual(['exact;regex', 'exact;regex', '', '']);
    expect(column(tasks, 'config_label')).toEqual(['A', 'B', 'A', 'B']);
  });

  it('writes only the header for a table with no rows', () => {
    const single = { ...snapshot, configs: [snapshot.configs[0]!] };
    const i = { ...input([]), snapshot: single, report: buildReport('run-1', 'completed', single, []) };
    expect(exportTable(i, 'comparisons')).toHaveLength(1);
  });
});

describe('exportJson', () => {
  it('embeds the report unchanged, with run context, and without prompts or expected answers', () => {
    const i = input(trials(), 'failed', `Interrupted in ${homedir()}/x`);
    const json = exportJson(i, new Date('2026-02-02T00:00:00Z'));
    expect(json).toMatchObject({
      exportVersion: 1,
      exportedAt: '2026-02-02T00:00:00.000Z',
      run: { id: 'run-1', status: 'failed', partial: true, hermesVersion: 'Hermes v1', error: 'Interrupted in ~/x' },
      experiment: { name: 'My Suite!', trialsPerTask: 2, judge: { model: 'j', price: null } },
    });
    expect(json.report).toEqual(i.report);
    expect(json.tasks[0]).toEqual({
      slug: 'first',
      name: snapshot.tasks[0]!.name,
      position: 0,
      timeoutSec: 10,
      difficulty: '@hard',
    });
    const text = JSON.stringify(json);
    for (const hidden of ['SECRET PROMPT', 'ANSWER-391', 'scorers', 'fixtures']) expect(text).not.toContain(hidden);
  });
});

describe('exportFileName', () => {
  it('builds a safe name from the experiment, run, state and table', () => {
    expect(exportFileName('My Suite!', 'run-1', false, 'trials', 'csv')).toBe('my-suite-run-1-trials.csv');
    expect(exportFileName('!!!', 'run-1', true, 'report', 'json')).toBe('experiment-run-1-partial-report.json');
    expect(exportFileName('x', 'a"b\r\nc', false, 'tasks', 'csv')).toMatch(/^[A-Za-z0-9_.-]+$/);
  });
});
