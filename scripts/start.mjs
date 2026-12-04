#!/usr/bin/env node
// `npm start`: setup check → build everything → database migrations → one process that serves
// the API and the built web app on a single port. Closest to production; no Vite involved.
import { apiPort, checkSetup, loadSettings, printResults, REPO_ROOT } from './check-setup.mjs';
import { runStep, supervise, waitForHealth } from './processes.mjs';

const port = apiPort(loadSettings());
const env = { ...process.env, PORT: String(port), SERVE_UI: '1' };

console.log('Agent Evals — build and start\n');
const report = await checkSetup({ ports: [port] });
printResults(report);
if (!report.ok) {
  console.error('\nFix the ✗ items above, then run `npm start` again.');
  process.exit(1);
}

await runStep('setup', 'npm', ['run', 'build'], { cwd: REPO_ROOT, env });
await runStep('setup', 'npm', ['run', 'db:deploy', '-w', '@evals/backend'], { cwd: REPO_ROOT, env });

const { stopAll } = supervise([
  { label: 'api', command: 'npm', args: ['run', 'start', '-w', '@evals/backend'], options: { cwd: REPO_ROOT, env } },
]);

if (await waitForHealth(`http://localhost:${port}/api/health`)) {
  console.log(`\n  Agent Evals is running → http://localhost:${port}   (Ctrl-C to stop)\n`);
} else {
  console.error(`\nThe app did not become healthy on port ${port}; see the [api] output above.`);
  stopAll(1);
}
