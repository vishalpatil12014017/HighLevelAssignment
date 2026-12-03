import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scoreExact } from '../../src/scoring/scorers/exact.js';
import { scoreFile } from '../../src/scoring/scorers/file.js';
import { scoreRegex } from '../../src/scoring/scorers/regex.js';
import { scoreToolCall } from '../../src/scoring/scorers/tool-call.js';
import { outcome, scorer, toolUse } from './helpers.js';

describe('exact', () => {
  it('passes on equal text, ignoring case and surrounding whitespace by default', () => {
    const r = scoreExact(scorer({ type: 'exact', expected: 'Paris' }), outcome({ finalText: '  paris\n' }));
    expect(r).toMatchObject({ passed: true, value: 1 });
  });

  it('fails with a reason that shows both values', () => {
    const r = scoreExact(scorer({ type: 'exact', expected: '391' }), outcome({ finalText: '392' }));
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('391');
    expect(r.reason).toContain('392');
  });

  it('respects caseSensitive', () => {
    const def = scorer({ type: 'exact', expected: 'Paris', caseSensitive: true });
    expect(scoreExact(def, outcome({ finalText: 'paris' })).passed).toBe(false);
  });
});

describe('regex', () => {
  it('matches with flags', () => {
    const def = scorer({ type: 'regex', pattern: '\\bparis\\b', flags: 'i' });
    expect(scoreRegex(def, outcome({ finalText: 'It is Paris.' })).passed).toBe(true);
    expect(scoreRegex(def, outcome({ finalText: 'It is Lyon.' })).passed).toBe(false);
  });
});

describe('tool_call', () => {
  const events = [toolUse('write_file', { path: '/w/hello.txt' }), toolUse('terminal', { command: 'ls' })];

  it('passes when the tool was used at least once (default)', () => {
    const r = scoreToolCall(scorer({ type: 'tool_call', tool: 'write_file' }), outcome({ events }));
    expect(r).toMatchObject({ passed: true, details: { count: 1, toolsUsed: ['write_file', 'terminal'] } });
  });

  it('max: 0 forbids a tool', () => {
    const r = scoreToolCall(scorer({ type: 'tool_call', tool: 'terminal', max: 0 }), outcome({ events }));
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('expected exactly 0');
  });

  it('checks input fields against patterns', () => {
    const ok = scorer({ type: 'tool_call', tool: 'write_file', inputMatches: { path: 'hello\\.txt$' } });
    const bad = scorer({ type: 'tool_call', tool: 'write_file', inputMatches: { path: 'other\\.txt$' } });
    expect(scoreToolCall(ok, outcome({ events })).passed).toBe(true);
    expect(scoreToolCall(bad, outcome({ events })).passed).toBe(false);
  });
});

describe('file', () => {
  const ws = mkdtempSync(path.join(tmpdir(), 'evals-ws-'));
  const outside = mkdtempSync(path.join(tmpdir(), 'evals-outside-'));
  writeFileSync(path.join(ws, 'hello.txt'), 'hello from hermes\n');
  mkdirSync(path.join(ws, 'dir'));
  writeFileSync(path.join(outside, 'secret.txt'), 'secret');
  symlinkSync(path.join(outside, 'secret.txt'), path.join(ws, 'link.txt'));
  afterAll(() => {
    rmSync(ws, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });
  const o = outcome({ workspaceDir: ws });

  it('checks existence', async () => {
    expect((await scoreFile(scorer({ type: 'file', path: 'hello.txt' }), o)).passed).toBe(true);
    expect((await scoreFile(scorer({ type: 'file', path: 'missing.txt' }), o)).passed).toBe(false);
  });

  it('compares content (trimmed by default)', async () => {
    const good = scorer({ type: 'file', path: 'hello.txt', equals: 'hello from hermes' });
    const bad = scorer({ type: 'file', path: 'hello.txt', equals: 'goodbye' });
    expect((await scoreFile(good, o)).passed).toBe(true);
    expect((await scoreFile(bad, o)).passed).toBe(false);
  });

  it('matches content with a regex', async () => {
    expect((await scoreFile(scorer({ type: 'file', path: 'hello.txt', matches: '^hello' }), o)).passed).toBe(true);
  });

  it('rejects directories', async () => {
    expect((await scoreFile(scorer({ type: 'file', path: 'dir' }), o)).passed).toBe(false);
  });

  it('refuses symlinks that point outside the workspace', async () => {
    const r = await scoreFile(scorer({ type: 'file', path: 'link.txt' }), o);
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('outside the workspace');
  });
});
