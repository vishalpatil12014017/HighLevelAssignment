#!/usr/bin/env node
// Writes the maths and coding tasks of the graded suite (tasks/graded/) from two public
// benchmarks, reproducibly, at three difficulty tiers:
//   easy-math, medium-math, hard-math          MATH (Hendrycks et al., 2021): Level 1, 3 and 5
//   easy-coding, medium-coding, hard-coding    APPS (Hendrycks et al., 2021): introductory,
//                                              interview and competition
// The other task types of the suite (files and data, instructions, multi-step agent work) are
// copies of core tasks or written by hand; tasks/graded/suite.yaml lists all 15 tasks.
//
// Both datasets are MIT-licensed. Problems are chosen by a seeded shuffle (not by hand) from
// pinned dataset versions, so re-running this script gives the same tasks.
//
//   node scripts/import-benchmarks.mjs            # both (APPS streams a 1.3 GB file once)
//   node scripts/import-benchmarks.mjs --math     # only MATH
//   node scripts/import-benchmarks.mjs --apps     # only APPS
//   add --force to replace tasks this script wrote before
//
// APPS problems are kept only if at least two of the dataset's own reference solutions pass all
// selected tests (run with python3, in a temporary folder, without API keys in the environment).
// Never run in CI: it needs the network. The generated files are committed instead.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SEED = 42;
export const SUITE_DIR = path.join(REPO_ROOT, 'tasks', 'graded');

/** The suite's three tiers, with the benchmark level used for each. More time as tasks get harder. */
export const TIERS = {
  easy: { label: '1 easy', timeoutSec: 180, mathLevel: 1, apps: 'introductory' },
  medium: { label: '2 medium', timeoutSec: 300, mathLevel: 3, apps: 'interview' },
  hard: { label: '3 hard', timeoutSec: 600, mathLevel: 5, apps: 'competition' },
};

export const MATH = {
  dataset: 'EleutherAI/hendrycks_math',
  revision: '21a5633873b6a120296cce3e2df9d5550074f4a3',
  subjects: [
    'algebra',
    'counting_and_probability',
    'geometry',
    'intermediate_algebra',
    'number_theory',
    'prealgebra',
    'precalculus',
  ],
};

export const APPS = {
  dataset: 'codeparrot/apps',
  revision: '21e74ddf8de1a21436da12e3e653065c5213e9d1',
  levels: ['introductory', 'interview', 'competition'],
  maxTests: 15,
  maxTestBytes: 40_000, // hidden tests travel inside the scorer command (one argv, < 128 KB on Linux)
  maxQuestionChars: 5000,
  caseTimeoutSec: 10,
};

// ---------------------------------------------------------------------------------------------
// Seeded selection

/** mulberry32: a small, well-known seeded PRNG. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates shuffle of a copy, sorted by `key` first so the input order does not matter. */
export function seededShuffle(items, seed, key) {
  const out = [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  const random = rng(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// MATH answers

/** The content of the last \boxed{...} in a solution (braces balanced), or null. */
export function lastBoxed(solution) {
  const start = solution.lastIndexOf('\\boxed{');
  if (start === -1) return null;
  let depth = 0;
  for (let i = start + '\\boxed'.length; i < solution.length; i++) {
    if (solution[i] === '{') depth++;
    else if (solution[i] === '}' && --depth === 0) return solution.slice(start + '\\boxed{'.length, i);
  }
  return null;
}

const gcd = (a, b) => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));

/**
 * A numeric answer as a reduced fraction { p, q } (q > 0), or null when the answer is not a
 * plain number: integers (also 1,000 or 1{,}000), decimals, and fractions (\frac{a}{b},
 * \dfrac{a}{b}, \frac12, a/b). Expressions with variables, roots, pi, intervals, units: null.
 */
export function parseNumber(raw) {
  let s = raw
    .replace(/\\[!,;: ]|\\quad|\$/g, '')
    .replace(/\{,\}/g, '')
    .replace(/\s+/g, '')
    .replace(/^\{(.*)\}$/, '$1');
  let sign = 1n;
  if (s.startsWith('-')) {
    sign = -1n;
    s = s.slice(1);
  }
  let p;
  let q = 1n;
  let m;
  if ((m = /^(\d{1,3}(?:,\d{3})+|\d+)$/.exec(s))) {
    p = BigInt(m[1].replace(/,/g, ''));
  } else if ((m = /^(\d*)\.(\d+)$/.exec(s))) {
    p = BigInt(`${m[1] || '0'}${m[2]}`);
    q = 10n ** BigInt(m[2].length);
  } else if ((m = /^\\[dt]?frac\{(-?\d+)\}\{(\d+)\}$/.exec(s)) || (m = /^\\[dt]?frac(\d)(\d)$/.exec(s))) {
    p = BigInt(m[1]);
    q = BigInt(m[2]);
  } else if ((m = /^(\d+)\/(\d+)$/.exec(s))) {
    p = BigInt(m[1]);
    q = BigInt(m[2]);
  } else {
    return null;
  }
  if (q === 0n) return null;
  p *= sign;
  if (p < 0n && q < 0n) [p, q] = [-p, -q];
  const g = gcd(p, q) || 1n;
  return { p: p / g, q: q / g };
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** Ways of writing the value that count as correct. */
export function answerForms({ p, q }) {
  const neg = p < 0n;
  const a = neg ? -p : p;
  const minus = neg ? '-' : '';
  if (q === 1n) {
    const forms = [`${minus}${a}`];
    if (a >= 1000n) forms.push(`${minus}${a.toLocaleString('en-US')}`);
    return forms;
  }
  const forms = [
    `${minus}${a}/${q}`,
    `${minus}\\frac{${a}}{${q}}`,
    `${minus}\\dfrac{${a}}{${q}}`,
    `\\frac{${minus}${a}}{${q}}`,
  ];
  // A terminating decimal (denominator made of 2s and 5s) with at most 6 decimals.
  let d = q;
  while (d % 2n === 0n) d /= 2n;
  while (d % 5n === 0n) d /= 5n;
  if (d === 1n) {
    const decimal = (Number(a) / Number(q)).toString();
    if (/^\d+\.\d{1,6}$/.test(decimal)) forms.push(`${minus}${decimal}`, `${minus}${decimal.replace(/^0\./, '.')}`);
  }
  return forms;
}

/**
 * Regex for the final "ANSWER: ..." line. Work may come before it; markdown bold, $...$,
 * \boxed{...} and a final period are tolerated. It must be the last ANSWER line, and the value
 * must match exactly: "ANSWER: 123" or "ANSWER: -12" do not count for 12.
 */
export function answerPattern(value) {
  const alternatives = answerForms(value).map(escape).join('|');
  return (
    String.raw`^[ \t*_>#]*ANSWER[ \t*_]*:[ \t*_]*(?:\$|\\\(|\\boxed\{)?[ \t]*(?:` +
    alternatives +
    String.raw`)[ \t]*(?:\$|\\\)|\})?[ \t*_.]*$(?![\s\S]*\bANSWER[ \t*_]*:)`
  );
}

export function canonical({ p, q }) {
  return q === 1n ? `${p}` : `${p}/${q}`;
}

// ---------------------------------------------------------------------------------------------
// APPS tests

/** The checker that runs solution.py on the hidden tests (same rule as APPS: compare tokens). */
export function appsCommand(cases, caseTimeoutSec) {
  const payload = Buffer.from(JSON.stringify(cases)).toString('base64');
  return [
    "python3 - <<'PY'",
    'import base64, json, os, subprocess, sys',
    `cases = json.loads(base64.b64decode("${payload}").decode())`,
    'if not os.path.exists("solution.py"):',
    '    print("solution.py was not written"); sys.exit(1)',
    'for i, (given, expected) in enumerate(cases, 1):',
    '    try:',
    `        r = subprocess.run([sys.executable, "solution.py"], input=given, capture_output=True, text=True, timeout=${caseTimeoutSec})`,
    '    except subprocess.TimeoutExpired:',
    `        print(f"hidden test {i}/{len(cases)}: no answer within ${caseTimeoutSec} s"); sys.exit(1)`,
    '    if r.stdout.split() != expected.split():',
    '        print(f"hidden test {i}/{len(cases)}: wrong output")',
    '        print("expected:", expected[:300]); print("got:", r.stdout[:300]); print(r.stderr[-500:]); sys.exit(1)',
    'print(f"all {len(cases)} hidden tests passed")',
    'PY',
  ].join('\n');
}

/** Runs one solution against the cases in a temporary folder; true when every case passes. */
function solutionPasses(code, cases) {
  const dir = mkdtempSync(path.join(tmpdir(), 'apps-check-'));
  try {
    writeFileSync(path.join(dir, 'solution.py'), code);
    const result = spawnSync('/bin/sh', ['-c', appsCommand(cases, APPS.caseTimeoutSec)], {
      cwd: dir,
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir, LANG: 'C.UTF-8' },
      timeout: (cases.length * APPS.caseTimeoutSec + 30) * 1000,
      encoding: 'utf8',
    });
    return result.status === 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// Writing tasks

const yamlString = (s) => JSON.stringify(s); // JSON strings are valid YAML

/**
 * Writes tasks/graded/<slug>/task.yaml and the reference solution beside it, never in fixtures/
 * (which the agent sees): reference/answer.txt is a correct final reply, reference/workspace/
 * holds files a correct agent leaves in its workspace.
 */
function writeTask(slug, task, reference) {
  const dir = path.join(SUITE_DIR, slug);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const lines = [
    `# Generated by scripts/import-benchmarks.mjs from ${task.source.benchmark}. Do not edit by hand.`,
    `name: ${yamlString(task.name)}`,
    `difficulty: ${yamlString(task.difficulty)}`,
    `timeoutSec: ${task.timeoutSec}`,
    `tags: ${JSON.stringify(task.tags)}`,
    'source:',
    `  benchmark: ${yamlString(task.source.benchmark)}`,
    `  id: ${yamlString(task.source.id)}`,
    ...(task.source.url ? [`  url: ${yamlString(task.source.url)}`] : []),
    `  license: ${yamlString(task.source.license)}`,
    `prompt: ${yamlString(task.prompt)}`,
    'scorers:',
    ...task.scorers.flatMap((s) => [
      `  - type: ${s.type}`,
      `    name: ${yamlString(s.name)}`,
      ...Object.entries(s)
        .filter(([k]) => !['type', 'name'].includes(k))
        .map(([k, v]) => `    ${k}: ${typeof v === 'string' ? yamlString(v) : JSON.stringify(v)}`),
    ]),
  ];
  writeFileSync(path.join(dir, 'task.yaml'), `${lines.join('\n')}\n`);
  for (const [file, content] of Object.entries(reference)) {
    mkdirSync(path.dirname(path.join(dir, 'reference', file)), { recursive: true });
    writeFileSync(path.join(dir, 'reference', file), content);
  }
}

function refuseToOverwrite(slugs, force) {
  const existing = slugs.filter((s) => existsSync(path.join(SUITE_DIR, s)));
  if (existing.length > 0 && !force) {
    throw new Error(`tasks/graded already has ${existing.join(', ')}; use --force to replace them`);
  }
}

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (res.ok) return res.json();
    if (attempt >= 4) throw new Error(`${url}: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
}

async function checkRevision(dataset, revision) {
  const info = await getJson(`https://huggingface.co/api/datasets/${dataset}`);
  if (info.sha !== revision) {
    throw new Error(`${dataset} changed: expected revision ${revision}, found ${info.sha}. Review and update the pin.`);
  }
}

// ---------------------------------------------------------------------------------------------
// MATH: Level 1, 3 and 5 for the easy, medium and hard tiers

async function importMath(force) {
  refuseToOverwrite(
    Object.keys(TIERS).map((tier) => `${tier}-math`),
    force,
  );
  // The rows API serves the latest revision only, so refuse to run if the dataset has changed.
  await checkRevision(MATH.dataset, MATH.revision);
  const eligible = [];
  for (const subject of MATH.subjects) {
    for (let offset = 0; ; offset += 100) {
      const page = await getJson(
        `https://datasets-server.huggingface.co/rows?dataset=${MATH.dataset}&config=${subject}&split=test&offset=${offset}&length=100`,
      );
      for (const { row_idx, row } of page.rows) {
        const level = Number(/^Level (\d)$/.exec(row.level)?.[1]);
        const boxed = lastBoxed(row.solution);
        const value = boxed === null ? null : parseNumber(boxed);
        if (!level || !value || /\[asy\]/.test(row.problem)) continue; // diagrams cannot be shown in text
        eligible.push({
          id: `${subject}/test/${row_idx}`,
          subject,
          row_idx,
          level,
          type: row.type,
          problem: row.problem,
          value,
        });
      }
      if (offset + 100 >= page.num_rows_total) break;
    }
    console.log(`  MATH ${subject}: ${eligible.length} eligible so far`);
  }
  mkdirSync(SUITE_DIR, { recursive: true });
  for (const [tier, t] of Object.entries(TIERS)) {
    const [e] = seededShuffle(
      eligible.filter((x) => x.level === t.mathLevel),
      SEED + t.mathLevel,
      (x) => x.id,
    );
    writeTask(
      `${tier}-math`,
      {
        name: `Maths, ${tier}: ${e.type} (MATH Level ${t.mathLevel})`,
        difficulty: t.label,
        timeoutSec: t.timeoutSec,
        tags: ['maths', 'benchmark', `MATH Level ${t.mathLevel}`],
        source: {
          benchmark: 'MATH (Hendrycks et al., 2021)',
          id: e.id,
          url: `https://huggingface.co/datasets/${MATH.dataset}/viewer/${e.subject}/test?row=${e.row_idx}`,
          license: 'MIT',
        },
        prompt:
          `${e.problem}\n\n` +
          'Solve the problem. You may work it out first. End your reply with a final line of the form ' +
          '"ANSWER: <answer>", where the answer is a number, or a fraction written like 3/4.',
        scorers: [{ type: 'regex', name: 'final answer is correct', pattern: answerPattern(e.value), flags: 'im' }],
      },
      { 'answer.txt': `ANSWER: ${canonical(e.value)}\n` },
    );
    console.log(`  wrote tasks/graded/${tier}-math (${e.id})`);
  }
}

// ---------------------------------------------------------------------------------------------
// APPS: introductory, interview and competition for the easy, medium and hard tiers

async function importApps(force) {
  refuseToOverwrite(
    [1, 2, 3, 4, 5].map((n) => `l${n}-coding`),
    force,
  );
  const url = `https://huggingface.co/datasets/${APPS.dataset}/resolve/${APPS.revision}/test.jsonl`;
  console.log(`  APPS: streaming ${url} (about 1.3 GB, nothing is saved)`);
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`APPS download failed: HTTP ${res.status}`);

  const candidates = [];
  let seen = 0;
  for await (const line of createInterface({ input: Readable.fromWeb(res.body), crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    seen++;
    const row = JSON.parse(line);
    if (!APPS.levels.includes(row.difficulty) || row.starter_code) continue;
    if (row.question.length > APPS.maxQuestionChars || /<image>|\.png|\.jpg/i.test(row.question)) continue;
    let io;
    let solutions;
    try {
      io = JSON.parse(row.input_output);
      solutions = JSON.parse(row.solutions);
    } catch {
      continue;
    }
    if (io.fn_name || !Array.isArray(io.inputs) || io.inputs.length < 2 || solutions.length < 2) continue;
    const cases = [];
    let bytes = 0;
    for (let i = 0; i < io.inputs.length && cases.length < APPS.maxTests; i++) {
      const given = io.inputs[i];
      const expected = Array.isArray(io.outputs[i]) ? io.outputs[i].join('\n') : io.outputs[i];
      if (typeof given !== 'string' || typeof expected !== 'string') continue;
      bytes += given.length + expected.length;
      if (bytes > APPS.maxTestBytes) break;
      cases.push([given, expected]);
    }
    if (cases.length < 2) continue;
    // The file calls it "id" (the APPS paper's problem_id); without it the seeded selection is meaningless.
    const id = row.id ?? row.problem_id;
    if (id === undefined || id === null || id === '') throw new Error(`APPS record ${seen} has no id`);
    candidates.push({
      id: String(id),
      difficulty: row.difficulty,
      question: row.question,
      url: row.url,
      solutions: solutions.slice(0, 4),
      cases,
    });
    if (seen % 1000 === 0) console.log(`  APPS: read ${seen} problems, ${candidates.length} candidates`);
  }
  console.log(`  APPS: read ${seen} problems, ${candidates.length} candidates`);

  mkdirSync(SUITE_DIR, { recursive: true });
  for (const [i, difficulty] of APPS.levels.entries()) {
    const tiers = Object.keys(TIERS).filter((tier) => TIERS[tier].apps === difficulty);
    for (const c of seededShuffle(
      candidates.filter((x) => x.difficulty === difficulty),
      SEED + i,
      (x) => x.id,
    )) {
      if (tiers.length === 0) break;
      // Reliable tests only: at least two reference solutions must pass every selected case.
      const passing = c.solutions.filter((code) => solutionPasses(code, c.cases));
      console.log(`  APPS ${difficulty} #${c.id}: ${passing.length}/${c.solutions.length} reference solutions pass`);
      if (passing.length < 2) continue;
      const tier = tiers.shift();
      writeTask(
        `${tier}-coding`,
        {
          name: `Coding, ${tier}: APPS ${difficulty} #${c.id}`,
          difficulty: TIERS[tier].label,
          timeoutSec: TIERS[tier].timeoutSec,
          tags: ['coding', 'benchmark', `APPS ${difficulty}`],
          source: {
            benchmark: 'APPS (Hendrycks et al., 2021)',
            id: `test/${c.id}`,
            ...(/^https?:\/\//.test(c.url ?? '') ? { url: c.url } : {}),
            license: 'MIT',
          },
          prompt:
            'Solve this programming problem. Write a Python 3 program in a file named solution.py that reads ' +
            'the input from standard input and prints the answer to standard output. You can run it on your ' +
            `own inputs. It will be checked against hidden tests, each with a ${APPS.caseTimeoutSec}-second limit.` +
            `\n\n---\n\n${c.question}`,
          scorers: [
            {
              type: 'command',
              name: `hidden tests pass (${c.cases.length})`,
              run: appsCommand(c.cases, APPS.caseTimeoutSec),
              timeoutSec: Math.min(600, c.cases.length * APPS.caseTimeoutSec + 30),
            },
          ],
        },
        { 'workspace/solution.py': passing[0] },
      );
      console.log(`  wrote tasks/graded/${tier}-coding (APPS ${difficulty} #${c.id})`);
    }
    if (tiers.length > 0) throw new Error(`APPS ${difficulty}: not enough reliable problems`);
  }
}

// ---------------------------------------------------------------------------------------------

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2));
  const both = !args.has('--math') && !args.has('--apps');
  const force = args.has('--force');
  try {
    if (both || args.has('--math')) await importMath(force);
    if (both || args.has('--apps')) await importApps(force);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
