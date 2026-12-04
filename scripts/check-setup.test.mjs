import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkSetup, loadSettings, nodeVersionOk, parseEnv, portFree } from './check-setup.mjs';

test('parseEnv reads KEY=VALUE lines, quotes and comments', () => {
  assert.deepEqual(parseEnv('# comment\nA=1\nB="two words"\nexport C=3 # trailing\nEMPTY=\nnot a line\n'), {
    A: '1',
    B: 'two words',
    C: '3',
    EMPTY: '',
  });
});

test('nodeVersionOk follows package.json engines', () => {
  for (const v of ['v22.18.0', 'v22.20.1', 'v24.11.0', 'v24.22.0', 'v26.0.0']) assert.equal(nodeVersionOk(v), true, v);
  for (const v of ['v20.19.0', 'v22.17.9', 'v23.5.0', 'v24.10.0']) assert.equal(nodeVersionOk(v), false, v);
});

test('the environment wins over .env', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'evals-check-'));
  try {
    writeFileSync(path.join(dir, '.env'), 'PORT=4000\nANTHROPIC_API_KEY=from-file\n');
    const settings = loadSettings(dir, { PORT: '5000' });
    assert.equal(settings.get('PORT'), '5000');
    assert.equal(settings.get('ANTHROPIC_API_KEY'), 'from-file');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('portFree detects a port in use', async () => {
  const server = createServer().listen(0);
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  assert.equal(await portFree(port), false);
  await new Promise((r) => server.close(r));
  assert.equal(await portFree(port), true);
});

test('portFree detects a port held on loopback only (how the app listens)', async () => {
  const server = createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  assert.equal(await portFree(port), false);
  await new Promise((r) => server.close(r));
});

test('checkSetup blocks on missing dependencies and warns on missing key, .env and Hermes', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'evals-check-'));
  try {
    const report = await checkSetup({ ports: [], root: dir, env: { HERMES_BIN: path.join(dir, 'no-hermes') } });
    const byLabel = (text) => report.results.find((r) => r.label.includes(text));
    assert.equal(report.ok, false);
    assert.equal(byLabel('Dependencies').level, 'block');
    assert.equal(byLabel('No .env').level, 'warn');
    assert.equal(byLabel('model provider').level, 'warn');
    assert.equal(byLabel('Hermes').level, 'warn');
    // Never prints a key value
    assert.ok(!JSON.stringify(report).includes('sk-'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
