#!/usr/bin/env node
// `npm run dev`: setup check → database migrations → backend (watch mode) + frontend (Vite).
// One Ctrl-C stops both.
import { apiPort, checkSetup, loadSettings, printResults, REPO_ROOT } from './check-setup.mjs';
import { runStep, supervise, waitForHealth } from './processes.mjs';

const port = apiPort(loadSettings());
const env = { ...process.env, PORT: String(port) };

console.log('Agent Evals — development mode\n');
const report = await checkSetup({ ports: [port, 5173] });
printResults(report);
if (!report.ok) {
  console.error('\nFix the ✗ items above, then run `npm run dev` again.');
  process.exit(1);
}

await runStep('setup', 'npm', ['run', 'db:deploy', '-w', '@evals/backend'], { cwd: REPO_ROOT, env });

const { stopAll } = supervise([
  { label: 'api', command: 'npm', args: ['run', 'dev', '-w', '@evals/backend'], options: { cwd: REPO_ROOT, env } },
  { label: 'web', command: 'npm', args: ['run', 'dev', '-w', '@evals/frontend'], options: { cwd: REPO_ROOT, env } },
]);

if (await waitForHealth(`http://localhost:${port}/api/health`)) {
  console.log(`\n  Agent Evals is running → http://localhost:5173   (API on :${port}; Ctrl-C to stop)\n`);
} else {
  console.error(`\nThe API did not become healthy on port ${port}; see the [api] output above.`);
  stopAll(1);
}
