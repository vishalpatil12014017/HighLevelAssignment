#!/usr/bin/env node
// Checks that this machine can run Agent Evals and says exactly how to fix what is missing.
// Used by `npm run dev` and `npm start`; run on its own with `npm run check`.
// It never prints secret values — only whether a key is set.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEY_NAMES = ['ANTHROPIC_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY'];

/** Minimal .env reader: KEY=VALUE lines, # comments, optional quotes. */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line
      .slice(0, eq)
      .trim()
      .replace(/^export\s+/, '');
    let value = line.slice(eq + 1).trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    out[key] = value;
  }
  return out;
}

/** Settings as the app sees them: the environment wins over .env (same rule as the backend). */
export function loadSettings(root = REPO_ROOT, env = process.env) {
  const file = path.join(root, '.env');
  const fromFile = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  return { envFileExists: existsSync(file), get: (name) => env[name] ?? fromFile[name] ?? '' };
}

/** Node versions allowed by package.json "engines": ^22.18.0 || >=24.11.0 */
export function nodeVersionOk(version) {
  const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
  if (major === 22) return minor >= 18;
  if (major === 24) return minor >= 11;
  return major > 24;
}

function canListen(port, host) {
  return new Promise((resolve) => {
    const server = createServer()
      .once('error', () => resolve(false))
      .once('listening', () => server.close(() => resolve(true)))
      .listen(port, host);
  });
}

/**
 * A port is free only if it can be opened both on loopback and on all interfaces. The app
 * listens on 127.0.0.1 (HOST), and on macOS opening "all interfaces" still succeeds while a
 * loopback listener holds the port, so one probe alone would miss it.
 */
export async function portFree(port, host = '127.0.0.1') {
  return (await canListen(port, host)) && (await canListen(port));
}

function hermesVersion(bin) {
  return new Promise((resolve) => {
    execFile(bin, ['--version'], { timeout: 30_000 }, (err, stdout) =>
      resolve(err ? null : stdout.split('\n')[0].trim()),
    );
  });
}

/**
 * Runs every check. `ports` lists the ports this command needs.
 * Returns { ok, results } — ok is false only when a blocking check failed.
 */
export async function checkSetup({ ports, root = REPO_ROOT, env = process.env } = {}) {
  const settings = loadSettings(root, env);
  const results = [];
  const add = (level, label, fix) => results.push({ level, label, fix });

  // Blocking: the app cannot start without these.
  if (nodeVersionOk(process.version)) add('ok', `Node ${process.version}`);
  else
    add(
      'block',
      `Node ${process.version} is not supported`,
      'Use Node 22.18+ or 24.11+ (with nvm: `nvm install 24 && nvm use 24`).',
    );

  const installed =
    existsSync(path.join(root, 'node_modules')) &&
    existsSync(path.join(root, 'packages/shared/dist/index.js')) &&
    existsSync(path.join(root, 'apps/backend/src/generated/prisma'));
  if (installed) add('ok', 'Dependencies installed');
  else add('block', 'Dependencies are not installed (or not fully)', 'Run `npm install` in the repository root.');

  for (const port of ports ?? []) {
    if (await portFree(port, settings.get('HOST') || '127.0.0.1')) add('ok', `Port ${port} is free`);
    else
      add(
        'block',
        `Port ${port} is already in use`,
        port === 5173
          ? 'Stop the program using port 5173 (another Vite dev server?).'
          : `Stop the program using it, or set another port in .env, e.g. PORT=${port + 1000}.`,
      );
  }

  // Warnings: the UI works without these, but runs cannot start.
  if (settings.envFileExists) add('ok', '.env found');
  else add('warn', 'No .env file', 'Copy the template: `cp .env.example .env`, then add an API key.');

  const keys = KEY_NAMES.filter((name) => settings.get(name));
  if (settings.get('CUSTOM_BASE_URL')) keys.push('CUSTOM_BASE_URL');
  if (keys.length) add('ok', `Model provider set: ${keys.join(', ')}`);
  else
    add(
      'warn',
      'No model provider set',
      `Set at least one of ${KEY_NAMES.join(', ')} (or CUSTOM_BASE_URL for an OpenAI-compatible server) in .env.`,
    );

  const bin = settings.get('HERMES_BIN') || path.join(homedir(), '.local', 'bin', 'hermes');
  const version = existsSync(bin) ? await hermesVersion(bin) : null;
  if (version) add('ok', `Hermes: ${version}`);
  else
    add(
      'warn',
      `Hermes Agent not found at ${bin}`,
      'Install it: `curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash` (or set HERMES_BIN). Runs need it; browsing does not.',
    );

  // The APPS tasks' hidden tests run the agent's solution.py with python3.
  const python = await commandVersion('python3', ['--version']);
  if (python) add('ok', python);
  else
    add(
      'warn',
      'python3 not found',
      'Install Python 3 to run the APPS coding tasks; everything else works without it.',
    );

  return { ok: !results.some((r) => r.level === 'block'), results };
}

function commandVersion(bin, args) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 10_000 }, (err, stdout, stderr) =>
      resolve(err ? null : `${stdout}${stderr}`.split('\n')[0].trim()),
    );
  });
}

export function printResults({ results }) {
  const mark = { ok: '\u001b[32m✓\u001b[0m', warn: '\u001b[33m!\u001b[0m', block: '\u001b[31m✗\u001b[0m' };
  for (const r of results) {
    console.log(`  ${mark[r.level]} ${r.label}`);
    if (r.fix) console.log(`      → ${r.fix}`);
  }
}

export function apiPort(settings = loadSettings()) {
  return Number(settings.get('PORT') || 3000);
}

// Run directly: `npm run check`
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = apiPort();
  console.log('Agent Evals — setup check');
  const report = await checkSetup({ ports: [port, 5173] });
  printResults(report);
  console.log(report.ok ? '\nReady. Start with `npm run dev` or `npm start`.' : '\nFix the ✗ items above first.');
  process.exit(report.ok ? 0 : 1);
}
