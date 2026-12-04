import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scoreCommand, shorten } from '../../src/scoring/scorers/command.js';
import { outcome, scorer } from './helpers.js';

describe('command', () => {
  const ws = mkdtempSync(path.join(tmpdir(), 'evals-cmd-'));
  afterAll(() => rmSync(ws, { recursive: true, force: true }));
  const o = outcome({ workspaceDir: ws });

  it('passes on the expected exit code and captures output', async () => {
    const r = await scoreCommand(scorer({ type: 'command', run: 'echo ok' }), o);
    expect(r.passed).toBe(true);
    expect(r.details).toMatchObject({ exitCode: 0, stdout: 'ok\n' });
  });

  it('fails on a different exit code', async () => {
    const r = await scoreCommand(scorer({ type: 'command', run: 'exit 3' }), o);
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('exited with 3');
  });

  it('runs in the workspace directory', async () => {
    const r = await scoreCommand(scorer({ type: 'command', run: 'pwd' }), o);
    expect(String(r.details?.stdout).trim()).toMatch(new RegExp(`${path.basename(ws)}$`));
  });

  it('does not pass API keys to the command', async () => {
    process.env.ANTHROPIC_API_KEY = 'should-not-leak';
    try {
      const r = await scoreCommand(scorer({ type: 'command', run: 'test -z "$ANTHROPIC_API_KEY"' }), o);
      expect(r.passed).toBe(true);
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });

  it('kills the command on timeout', async () => {
    const r = await scoreCommand(scorer({ type: 'command', run: 'sleep 10', timeoutSec: 1 }), o);
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('timed out');
  });
});

describe('shorten', () => {
  it('keeps short commands and cuts long ones (e.g. embedded hidden tests) in the reason', () => {
    expect(shorten('node --test')).toBe('node --test');
    const long = `python3 - <<'PY'\n${'x'.repeat(5000)}\nPY`;
    expect(shorten(long)).toMatch(/^python3 - <<'PY'.*… \(\d+ characters\)$/s);
    expect(shorten(long).length).toBeLessThan(240);
  });
});
