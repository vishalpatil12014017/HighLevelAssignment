import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import type { ScorerOf } from '@evals/shared';
import { check, type ScoreCheck, type TrialOutcome } from '../types.js';

/** Keep only the last few KB of output; enough to explain a failure. */
const MAX_OUTPUT_CHARS = 4000;

/** Environment for check commands: enough to run tools, no API keys or other secrets. */
export function commandEnv(workspaceDir: string): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: workspaceDir,
    TMPDIR: tmpdir(),
    LANG: process.env.LANG ?? 'C.UTF-8',
    TERM: 'dumb',
  };
}

export function scoreCommand(def: ScorerOf<'command'>, outcome: TrialOutcome): Promise<ScoreCheck> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn('/bin/sh', ['-c', def.run], {
      cwd: outcome.workspaceDir,
      env: commandEnv(outcome.workspaceDir),
      detached: true, // own process group, so a timeout kills the command and its children
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const tail = (buffer: string, chunk: Buffer): string =>
      (buffer + chunk.toString('utf8')).slice(-MAX_OUTPUT_CHARS);
    child.stdout.on('data', (chunk: Buffer) => (stdout = tail(stdout, chunk)));
    child.stderr.on('data', (chunk: Buffer) => (stderr = tail(stderr, chunk)));

    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, def.timeoutSec * 1000);

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve(check(false, `Could not start the command: ${err.message}`));
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const details = { exitCode: code, signal, durationMs: Date.now() - started, stdout, stderr };
      if (timedOut) {
        resolve(check(false, `Command timed out after ${def.timeoutSec}s: ${def.run}`, details));
        return;
      }
      const passed = code === def.expectExitCode;
      resolve(
        check(passed, `Command "${def.run}" exited with ${code ?? signal}; expected ${def.expectExitCode}.`, details),
      );
    });
  });
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // already exited
  }
}
