import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { lookup, scoreJson, stripCodeFence } from '../../src/scoring/scorers/json.js';
import { outcome, scorer } from './helpers.js';

const answer = JSON.stringify({ user: { name: 'Ada', age: 36 }, tags: ['x', 'y'], items: [{ id: 7 }], note: null });

describe('json scorer', () => {
  it('passes valid JSON with no further checks', async () => {
    const r = await scoreJson(scorer({ type: 'json' }), outcome({ finalText: '{"a":1}' }));
    expect(r).toMatchObject({ passed: true, value: 1 });
  });

  it('fails with value 0 and the parse error when the answer is not JSON', async () => {
    const r = await scoreJson(scorer({ type: 'json' }), outcome({ finalText: 'Sure! Here it is: {a:1}' }));
    expect(r).toMatchObject({ passed: false, value: 0 });
    expect(r.reason).toContain('is not valid JSON');
  });

  it('accepts one markdown code fence around the whole answer', async () => {
    const r = await scoreJson(
      scorer({ type: 'json', requiredKeys: ['a'] }),
      outcome({ finalText: '```json\n{"a":1}\n```' }),
    );
    expect(r.passed).toBe(true);
  });

  it('checks keys, types and values by dot path, including array indexes and null', async () => {
    const def = scorer({
      type: 'json',
      requiredKeys: ['user.name', 'items.0.id', 'note'],
      types: { 'user.age': 'number', tags: 'array', note: 'null' },
      equals: { 'user.name': 'Ada', tags: ['x', 'y'], 'items.0': { id: 7 } },
    });
    expect(await scoreJson(def, outcome({ finalText: answer }))).toMatchObject({ passed: true, value: 1 });
  });

  it('gives partial credit and names every failed check', async () => {
    const def = scorer({
      type: 'json',
      requiredKeys: ['user.name', 'user.email'],
      types: { 'user.age': 'string' },
      equals: { 'user.name': 'Ada' },
    });
    const r = await scoreJson(def, outcome({ finalText: answer }));
    expect(r).toMatchObject({ passed: false, value: 0.5, details: { checks: 4 } });
    expect(r.reason).toContain('2 of 4');
    expect(r.reason).toContain('missing user.email');
    expect(r.reason).toContain('user.age is number, expected string');
  });

  it('compares values deeply and strictly ("36" is not 36)', async () => {
    const def = scorer({ type: 'json', equals: { 'user.age': '36' } });
    expect((await scoreJson(def, outcome({ finalText: answer }))).passed).toBe(false);
  });

  describe('reading a workspace file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'evals-json-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'evals-json-outside-'));
    writeFileSync(path.join(dir, 'out.json'), '{"status":"ok"}');
    writeFileSync(path.join(outside, 'answers.json'), '{"status":"ok"}');
    symlinkSync(path.join(outside, 'answers.json'), path.join(dir, 'link.json'));
    afterAll(() => {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });

    it('reads the file instead of the final answer', async () => {
      const def = scorer({ type: 'json', path: 'out.json', equals: { status: 'ok' } });
      expect((await scoreJson(def, outcome({ workspaceDir: dir, finalText: 'not json' }))).passed).toBe(true);
    });

    it('fails on a missing file or a symlink that leaves the workspace', async () => {
      const missing = await scoreJson(scorer({ type: 'json', path: 'nope.json' }), outcome({ workspaceDir: dir }));
      expect(missing.reason).toContain('does not exist');
      const link = await scoreJson(scorer({ type: 'json', path: 'link.json' }), outcome({ workspaceDir: dir }));
      expect(link).toMatchObject({ passed: false, value: 0 });
      expect(link.reason).toContain('points outside the workspace');
    });
  });
});

describe('json helpers', () => {
  it('lookup reads own properties only, never the prototype chain', () => {
    expect(lookup({}, 'toString').found).toBe(false);
    expect(lookup({ a: [1, 2] }, 'a.5').found).toBe(false);
    expect(lookup({ a: [1, 2] }, 'a.1')).toEqual({ found: true, value: 2 });
    expect(lookup({ a: { b: null } }, 'a.b')).toEqual({ found: true, value: null });
  });

  it('stripCodeFence leaves unfenced text alone', () => {
    expect(stripCodeFence('  {"a":1} ')).toBe('{"a":1}');
    expect(stripCodeFence('```\n[1]\n```')).toBe('[1]');
    expect(stripCodeFence('\n ```json \n{"a":1}\n  ```  \n')).toBe('{"a":1}');
    // Not a whole-answer fence: left as is, so JSON.parse fails on it.
    expect(stripCodeFence('```json {"a":1}```')).toBe('```json {"a":1}```');
    expect(stripCodeFence('```json\n{"a":1}\n``` and more')).toBe('```json\n{"a":1}\n``` and more');
    expect(stripCodeFence('```js on\n{}\n```')).toBe('```js on\n{}\n```');
  });

  it('stripCodeFence stays linear on adversarial whitespace (no regex backtracking)', async () => {
    const hostile = '```\n' + '\n'.repeat(3_000) + ' x';
    const started = performance.now();
    const r = await scoreJson(scorer({ type: 'json' }), outcome({ finalText: hostile }));
    expect(performance.now() - started).toBeLessThan(500);
    expect(r).toMatchObject({ passed: false, value: 0 });
  });

  it('lookup takes canonical array indexes only', () => {
    expect(lookup({ a: [1, 2] }, 'a.01').found).toBe(false);
    expect(lookup({ a: [1, 2] }, 'a.0')).toEqual({ found: true, value: 1 });
  });
});
