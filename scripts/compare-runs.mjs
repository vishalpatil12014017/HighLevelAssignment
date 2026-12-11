// Regression gate from the command line: compares two finished runs of an experiment through the
// running API and exits non-zero when a config got worse.
//
//   node scripts/compare-runs.mjs <candidateRunId> <baselineRunId> [--min-drop 0.1] [--allow-partial]
//                                 [--allow-inconclusive] [--json]
//
// Exit codes: 0 no significant change or improved; 1 regressed; 2 insufficient data (0 with
// --allow-inconclusive); 3 wrong usage, or the API refused or could not be reached.
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { apiPort, loadSettings } from './check-setup.mjs';

export const USAGE =
  'Usage: node scripts/compare-runs.mjs <candidateRunId> <baselineRunId> [--min-drop 0-1] [--allow-partial] [--allow-inconclusive] [--json]';

export class UsageError extends Error {}

export function parseCliArgs(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'min-drop': { type: 'string' },
        'allow-partial': { type: 'boolean', default: false },
        'allow-inconclusive': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
    });
  } catch (err) {
    throw new UsageError(err.message);
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 2) throw new UsageError('Give exactly two run ids: the candidate, then the baseline.');
  const minDrop = values['min-drop'];
  if (minDrop !== undefined && !(Number(minDrop) >= 0 && Number(minDrop) <= 1 && minDrop.trim() !== '')) {
    throw new UsageError('--min-drop must be a number from 0 to 1 (a pass-rate drop, e.g. 0.1 for 10 points).');
  }
  return {
    candidate: positionals[0],
    baseline: positionals[1],
    minDrop,
    allowPartial: values['allow-partial'],
    allowInconclusive: values['allow-inconclusive'],
    json: values.json,
  };
}

/** The process exit code for a comparison report. Inconclusive fails closed unless allowed. */
export function exitCodeFor(report, { allowInconclusive = false } = {}) {
  switch (report.verdict) {
    case 'no_significant_change':
    case 'improved':
      return 0;
    case 'regressed':
      return 1;
    case 'insufficient_data':
      return allowInconclusive ? 0 : 2;
    default:
      return 3;
  }
}

const pts = (x) => (x === null || x === undefined ? '—' : `${x > 0 ? '+' : ''}${(x * 100).toFixed(1)} pts`);
const p = (x) => (x === null || x === undefined ? '—' : x < 0.001 ? '< 0.001' : x.toFixed(3));

export function formatReport(report) {
  const lines = [`Run ${report.candidateRunId} vs baseline ${report.baselineRunId}: ${report.verdict}`];
  for (const c of report.configs) {
    const ci = c.comparison.passRateDiffCi;
    lines.push(
      `  ${c.configSlug}: ${c.verdict}, pass rate ${pts(c.comparison.passRateDiff)}` +
        (ci ? ` (95% CI ${pts(ci.low)} to ${pts(ci.high)})` : '') +
        `, p ${p(c.comparison.pValue)}, adjusted p ${p(c.pValueAdjusted)}, ${c.comparison.pairedTasks} tasks` +
        (c.changedFields.length ? `, changed: ${c.changedFields.join(', ')}` : ''),
    );
  }
  for (const c of report.configs) for (const note of c.comparison.notes ?? []) lines.push(`  ${c.configSlug}: ${note}`);
  for (const note of report.notes) lines.push(`  note: ${note}`);
  return lines.join('\n');
}

/** Runs the gate against `baseUrl`; returns the exit code. */
export async function main(argv, { baseUrl, fetchImpl = fetch, log = console.log, error = console.error } = {}) {
  let args;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    error(`${err.message}\n${USAGE}`);
    return 3;
  }
  const query = new URLSearchParams();
  if (args.minDrop !== undefined) query.set('minDrop', args.minDrop);
  if (args.allowPartial) query.set('allowPartial', 'true');
  const url =
    `${baseUrl}/api/runs/${encodeURIComponent(args.candidate)}/compare/${encodeURIComponent(args.baseline)}` +
    (query.size ? `?${query}` : '');
  let res;
  try {
    res = await fetchImpl(url);
  } catch (err) {
    error(`Could not reach the API at ${baseUrl} (${err.message}). Is the app running (npm run dev)?`);
    return 3;
  }
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.verdict !== 'string') {
    error(`The API at ${baseUrl} did not return a comparison (HTTP ${res.status}).`);
    return 3;
  }
  if (!res.ok) {
    const message = body?.message ?? res.statusText;
    error(`The API refused the comparison (${res.status}): ${Array.isArray(message) ? message.join('; ') : message}`);
    return 3;
  }
  log(args.json ? JSON.stringify(body, null, 2) : formatReport(body));
  return exitCodeFor(body, { allowInconclusive: args.allowInconclusive });
}

// Run directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const settings = loadSettings();
  const host = settings.get('HOST') || '127.0.0.1';
  const reachable = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const baseUrl =
    process.env.EVALS_API_URL?.replace(/\/+$/, '') ||
    `http://${reachable.includes(':') ? `[${reachable}]` : reachable}:${apiPort(settings)}`;
  process.exitCode = await main(process.argv.slice(2), { baseUrl });
}
