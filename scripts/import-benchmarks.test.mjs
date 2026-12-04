import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { answerPattern, appsCommand, canonical, lastBoxed, parseNumber, seededShuffle } from './import-benchmarks.mjs';

const matches = (value, text) => new RegExp(answerPattern(value), 'im').test(text);

test('lastBoxed takes the last \\boxed{} with balanced braces', () => {
  assert.equal(lastBoxed('so $\\boxed{3}$ or rather $\\boxed{\\frac{1}{2}}$.'), '\\frac{1}{2}');
  assert.equal(lastBoxed('no answer here'), null);
});

test('parseNumber accepts plain numbers and fractions, rejects expressions', () => {
  assert.deepEqual(parseNumber('12'), { p: 12n, q: 1n });
  assert.deepEqual(parseNumber('1{,}000'), { p: 1000n, q: 1n });
  assert.deepEqual(parseNumber('-\\frac{6}{8}'), { p: -3n, q: 4n });
  assert.deepEqual(parseNumber('\\dfrac{-1}{2}'), { p: -1n, q: 2n });
  assert.deepEqual(parseNumber('\\frac12'), { p: 1n, q: 2n });
  assert.deepEqual(parseNumber('0.25'), { p: 1n, q: 4n });
  assert.deepEqual(parseNumber('7/3'), { p: 7n, q: 3n });
  for (const bad of ['2\\sqrt{3}', 'x+1', '\\pi', '(1,2)', '30^\\circ', '25\\%', '\\text{(A)}']) {
    assert.equal(parseNumber(bad), null, bad);
  }
});

test('the answer pattern accepts the right value in any usual form', () => {
  const twelve = { p: 12n, q: 1n };
  for (const ok of [
    'ANSWER: 12',
    'Working: 3*4 = 12\n\nANSWER: 12',
    '**ANSWER:** 12',
    'ANSWER: $12$',
    'ANSWER: \\boxed{12}',
    'ANSWER: 12.',
    'answer: 12',
  ]) {
    assert.ok(matches(twelve, ok), ok);
  }
  const threeQuarters = { p: 3n, q: 4n };
  for (const ok of ['ANSWER: 3/4', 'ANSWER: \\frac{3}{4}', 'ANSWER: \\dfrac{3}{4}', 'ANSWER: 0.75', 'ANSWER: .75']) {
    assert.ok(matches(threeQuarters, ok), ok);
  }
  assert.ok(matches({ p: 12345n, q: 1n }, 'ANSWER: 12,345'));
  assert.ok(matches({ p: -2n, q: 3n }, 'ANSWER: -2/3'));
});

test('the answer pattern rejects near misses', () => {
  const twelve = { p: 12n, q: 1n };
  for (const bad of [
    'ANSWER: 123',
    'ANSWER: -12',
    'ANSWER: 12.5',
    'ANSWER: 112',
    'The answer is 12', // no ANSWER line
    'ANSWER: 12\nWait, no.\nANSWER: 13', // only the last ANSWER line counts
    'ANSWER: 12 or 13',
  ]) {
    assert.ok(!matches(twelve, bad), bad);
  }
  assert.ok(!matches({ p: 3n, q: 4n }, 'ANSWER: 4/3'));
  assert.equal(canonical({ p: -3n, q: 4n }), '-3/4');
});

test('seededShuffle is deterministic and independent of input order', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}` }));
  const a = seededShuffle(items, 42, (x) => x.id).map((x) => x.id);
  const b = seededShuffle([...items].reverse(), 42, (x) => x.id).map((x) => x.id);
  assert.deepEqual(a, b);
  assert.notDeepEqual(
    a,
    seededShuffle(items, 43, (x) => x.id).map((x) => x.id),
  );
});

test('the APPS checker passes a correct solution and fails a wrong one', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'apps-test-'));
  try {
    const cases = [
      ['2 3\n', '5\n'],
      ['10 -4\n', '6'],
    ];
    const run = (code) => {
      writeFileSync(path.join(dir, 'solution.py'), code);
      return spawnSync('/bin/sh', ['-c', appsCommand(cases, 5)], { cwd: dir, encoding: 'utf8' });
    };
    assert.equal(run('a, b = map(int, input().split())\nprint(a + b)\n').status, 0);
    const wrong = run('a, b = map(int, input().split())\nprint(a - b)\n');
    assert.equal(wrong.status, 1);
    assert.match(wrong.stdout, /hidden test 1\/2: wrong output/);
    rmSync(path.join(dir, 'solution.py'));
    assert.match(
      spawnSync('/bin/sh', ['-c', appsCommand(cases, 5)], { cwd: dir, encoding: 'utf8' }).stdout,
      /not written/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
