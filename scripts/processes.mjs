// Small helpers shared by dev.mjs and start.mjs: run a step, start labelled long-running
// processes, wait for the API, and stop everything we started (and only that) on exit.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const COLORS = { api: '\u001b[36m', web: '\u001b[35m', setup: '\u001b[33m' };
const RESET = '\u001b[0m';

function prefixLines(stream, label, target) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) target.write(`${COLORS[label] ?? ''}[${label}]${RESET} ${line}\n`);
  });
}

/** Runs a command to completion with labelled output; rejects if it fails. */
export function runStep(label, command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    prefixLines(child.stdout, label, process.stdout);
    prefixLines(child.stderr, label, process.stderr);
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args.join(' ')} exited with ${code}`)),
    );
  });
}

/**
 * Starts long-running processes in their own process groups. If one exits, or on Ctrl-C,
 * all of them are stopped and this process exits.
 */
export function supervise(specs) {
  const children = specs.map(({ label, command, args, options }) => {
    const child = spawn(command, args, { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    prefixLines(child.stdout, label, process.stdout);
    prefixLines(child.stderr, label, process.stderr);
    return { label, child };
  });

  let stopping = false;
  const stopAll = (code) => {
    if (stopping) return;
    stopping = true;
    for (const { child } of children) {
      if (child.exitCode === null) {
        try {
          process.kill(-child.pid, 'SIGTERM'); // the whole group: npm and what it started
        } catch {
          // already gone
        }
      }
    }
    setTimeout(() => process.exit(code), 1500).unref();
  };

  for (const { label, child } of children) {
    child.on('exit', (code) => {
      if (stopping) return;
      console.error(`\n[${label}] stopped (exit ${code}); shutting down the rest.`);
      stopAll(code ?? 1);
    });
  }
  process.on('SIGINT', () => stopAll(0));
  process.on('SIGTERM', () => stopAll(0));
  return { stopAll };
}

/** Waits until the API answers its health check. */
export async function waitForHealth(url, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  return false;
}
