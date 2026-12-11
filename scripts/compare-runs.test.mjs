import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { exitCodeFor, formatReport, main, parseCliArgs } from './compare-runs.mjs';

const report = (verdict) => ({
  candidateRunId: 'r2',
  baselineRunId: 'r1',
  verdict,
  configs: [
    {
      configSlug: 'haiku',
      verdict,
      pValueAdjusted: 0.002,
      changedFields: ['model'],
      comparison: { passRateDiff: -0.5, passRateDiffCi: { low: -0.8, high: -0.2 }, pValue: 0.002, pairedTasks: 10 },
    },
  ],
  notes: ['Hermes version differs: a → b.'],
});
report.withConfigNote = (verdict) => {
  const r = report(verdict);
  r.configs[0].comparison.notes = [
    'With 10 tasks, differences smaller than about 30 percentage points are unlikely to be detected.',
  ];
  return r;
};

test('exit codes: pass 0, regression 1, inconclusive 2 unless allowed', () => {
  assert.equal(exitCodeFor(report('no_significant_change')), 0);
  assert.equal(exitCodeFor(report('improved')), 0);
  assert.equal(exitCodeFor(report('regressed')), 1);
  assert.equal(exitCodeFor(report('insufficient_data')), 2);
  assert.equal(exitCodeFor(report('insufficient_data'), { allowInconclusive: true }), 0);
  assert.equal(exitCodeFor(report('regressed'), { allowInconclusive: true }), 1);
  assert.equal(exitCodeFor(report('something_new')), 3);
});

test('parses the run ids and options, and refuses bad usage', () => {
  assert.deepEqual(parseCliArgs(['r2', 'r1', '--min-drop', '0.1', '--allow-partial']), {
    candidate: 'r2',
    baseline: 'r1',
    minDrop: '0.1',
    allowPartial: true,
    allowInconclusive: false,
    json: false,
  });
  assert.throws(() => parseCliArgs(['r2']), /exactly two run ids/);
  assert.throws(() => parseCliArgs(['r2', 'r1', '--min-drop', '2']), /from 0 to 1/);
  assert.throws(() => parseCliArgs(['r2', 'r1', '--min-drop', '']), /from 0 to 1/);
  assert.throws(() => parseCliArgs(['r2', 'r1', '--nope']), /Unknown option/);
});

test('prints one line per config and the notes', () => {
  const text = formatReport(report('regressed'));
  assert.match(text, /^Run r2 vs baseline r1: regressed/);
  assert.match(text, /haiku: regressed, pass rate -50\.0 pts \(95% CI -80\.0 pts to -20\.0 pts\), p 0\.002/);
  assert.match(text, /changed: model/);
  assert.match(text, /note: Hermes version differs/);
  assert.match(
    formatReport(report.withConfigNote('no_significant_change')),
    /haiku: With 10 tasks, differences smaller/,
  );
});

async function withServer(handler, fn) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('calls the compare endpoint with the options and exits by verdict', async () => {
  const seen = [];
  const code = await withServer(
    (req, res) => {
      seen.push(req.url);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(report('regressed')));
    },
    (baseUrl) => main(['r2', 'r1', '--min-drop', '0.05', '--allow-partial'], { baseUrl, log: () => {} }),
  );
  assert.equal(code, 1);
  assert.deepEqual(seen, ['/api/runs/r2/compare/r1?minDrop=0.05&allowPartial=true']);
});

test('exits 3 when the API refuses, is down, or the usage is wrong', async () => {
  const errors = [];
  const error = (m) => errors.push(m);
  const refused = await withServer(
    (_req, res) => {
      res.statusCode = 409;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ message: 'Run r2 is still running' }));
    },
    (baseUrl) => main(['r2', 'r1'], { baseUrl, log: () => {}, error }),
  );
  assert.equal(refused, 3);
  assert.match(errors[0], /refused the comparison \(409\): Run r2 is still running/);

  const crashed = await withServer(
    (_req, res) => {
      res.statusCode = 500;
      res.end('oops');
    },
    (baseUrl) => main(['r2', 'r1'], { baseUrl, log: () => {}, error }),
  );
  assert.equal(crashed, 3);

  const notJson = await withServer(
    (_req, res) => res.end('<html>a proxy page</html>'),
    (baseUrl) => main(['r2', 'r1'], { baseUrl, log: () => {}, error }),
  );
  assert.equal(notJson, 3);
  assert.match(errors.at(-1), /did not return a comparison/);

  const down = await main(['r2', 'r1'], { baseUrl: 'http://127.0.0.1:1', log: () => {}, error });
  assert.equal(down, 3);
  assert.match(errors.at(-1), /Could not reach the API/);

  assert.equal(await main(['r2'], { baseUrl: 'http://x', error }), 3);
});
