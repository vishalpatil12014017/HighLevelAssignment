import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ScorerDefinition } from '@evals/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadCatalog, type Catalog, type CatalogTask } from '../../src/catalog/catalog-loader.js';
import { REPO_ROOT } from '../../src/config/paths.js';
import type { JudgeClientFactory } from '../../src/scoring/judge/judge-client.factory.js';
import { LlmJudgeScorer } from '../../src/scoring/scorers/llm-judge.scorer.js';
import { ScoringService } from '../../src/scoring/scoring.service.js';

/** Reference solutions: what a correct agent would answer and/or leave in the workspace. */
const SOLUTIONS: Record<string, { answer?: string; files?: Record<string, string> }> = {
  'core/arithmetic': { answer: '7006652' },
  'core/leap-day-weekday': { answer: 'Thursday' },
  'core/orders-total': { answer: '26' },
  'core/greeting-file': { files: { 'greeting.txt': 'Hello, evals!' } },
  'core/sort-names': { files: { 'sorted.txt': 'Arjun\nBilal\nChen\nDana\nMira\nZoe\n' } },
  'core/json-summary': { files: { 'summary.json': '{"count": 5, "average": 10}' } },
  'core/slugify': {
    files: {
      'slugify.js': `function slugify(title) {
  return title.toLowerCase().replace(/[^a-z0-9\\s-]/g, '').trim().split(/[\\s-]+/).filter(Boolean).join('-');
}
module.exports = { slugify };
`,
    },
  },
  'core/fix-median': {
    files: {
      'stats.js': `function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
module.exports = { median };
`,
    },
  },
  'core/primary-colors': { answer: 'red, yellow, blue' },
  'core/no-tools-capital': { answer: 'Tokyo' },
  'house-style/atlas-status': {
    files: {
      'atlas-status.md':
        'STATUS: GREEN\n\n## Done\n- api endpoints\n- user docs\n\n## Next\n- load tests\n\n## Risks\n- none\n\n-- end of report --\n',
    },
  },
  'house-style/borealis-status': {
    files: {
      'borealis-status.md':
        'STATUS: RED\n\n## Done\n- none\n\n## Next\n- escalate to the vendor\n\n## Risks\n- missing api credentials\n\n-- end of report --\n',
    },
  },
  'house-style/cobalt-status': {
    files: {
      'cobalt-status.md':
        'STATUS: AMBER\n\n## Done\n- database migration\n\n## Next\n- reporting screens\n\n## Risks\n- designer on leave\n\n-- end of report --\n',
    },
  },
  'house-style/changelog-fix': { answer: '[2026-03-05] fix: fixed the login timeout that logged users out early' },
  'house-style/changelog-feat': { answer: '[2026-01-01] feat: added csv export to the reports page' },
  'house-style/meeting-notes-file': {
    files: { 'team-sync.md': '# Team Sync\n\n- ship on Friday\n- Lena owns the release checklist\n' },
  },
  'memory-chain/remember-server': { answer: 'OK' },
  'memory-chain/remember-project': { answer: 'OK' },
  'memory-chain/recall-server': { answer: 'nimbus-7' },
  'memory-chain/recall-deploy-day': { answer: 'Thursday' },
  'memory-chain/recall-code-name': { answer: 'TEAL HERON' },
  'memory-chain/recall-budget-owner': { answer: 'Priya' },
  'memory-chain/remember-team': { answer: 'OK' },
  'memory-chain/recall-on-call': { answer: 'Marcus' },
  'memory-chain/recall-support-alias': { answer: 'help-desk-42' },
  'memory-chain/recall-office-city': { answer: 'Lisbon' },
  'memory-chain/recall-release-name': { answer: 'AMBER-FOX' },
};

/**
 * The sample suites and their task counts. Tasks added later (for example from the web app) are
 * appended to a suite, so the first tasks of each suite are the samples. Additions are allowed;
 * these checks only make sure the samples stay intact.
 */
const SAMPLE_SUITES: Record<string, number> = { core: 12, 'house-style': 6, 'memory-chain': 11 };

const noJudge = {
  create: () => {
    throw new Error('no judge in this test');
  },
} as unknown as JudgeClientFactory;
const scoring = new ScoringService(new LlmJudgeScorer(noJudge));
const ctx = { judge: { provider: 'anthropic' as const, model: 'none' } };

describe('the sample catalog', () => {
  let catalog: Catalog;
  const dirs: string[] = [];

  beforeAll(async () => {
    catalog = await loadCatalog(REPO_ROOT);
  });
  afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

  function workspace(task: CatalogTask, extra: Record<string, string> = {}): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'evals-sample-'));
    dirs.push(dir);
    for (const f of [...task.fixtures, ...Object.entries(extra).map(([p, content]) => ({ path: p, content }))]) {
      mkdirSync(path.dirname(path.join(dir, f.path)), { recursive: true });
      writeFileSync(path.join(dir, f.path), f.content);
    }
    return dir;
  }
  const sampleTasks = () =>
    catalog.suites
      .filter((s) => s.slug in SAMPLE_SUITES)
      .flatMap((s) => s.tasks.slice(0, SAMPLE_SUITES[s.slug]).map((t) => ({ key: `${s.slug}/${t.slug}`, task: t })));

  it('loads without errors and contains every sample', () => {
    expect(catalog.errors).toEqual([]);
    for (const [slug, count] of Object.entries(SAMPLE_SUITES)) {
      expect(catalog.suites.find((s) => s.slug === slug)?.tasks.length, slug).toBeGreaterThanOrEqual(count);
    }
    expect(catalog.configs.map((c) => c.slug)).toEqual(
      expect.arrayContaining(['haiku', 'haiku-house-style', 'haiku-memory-off', 'haiku-memory-on', 'sonnet']),
    );
    expect(catalog.experiments.map((e) => e.slug)).toEqual(
      expect.arrayContaining(['memory-on-off', 'model-haiku-vs-sonnet', 'skill-house-style']),
    );
  });

  it('uses every scorer type in the core suite', () => {
    const core = catalog.suites.find((s) => s.slug === 'core')!;
    const types = new Set(core.tasks.flatMap((t) => t.scorers.map((s) => s.type)));
    expect([...types].sort()).toEqual(['command', 'exact', 'file', 'llm_judge', 'regex', 'tool_call']);
  });

  it('has every skill that a config enables', () => {
    for (const c of catalog.configs) {
      for (const skill of c.skills) expect(existsSync(path.join(REPO_ROOT, 'skills', skill, 'SKILL.md'))).toBe(true);
    }
  });

  it('fails every sample task when the agent does nothing', async () => {
    for (const { key, task } of sampleTasks()) {
      const verdict = await scoring.scoreTrial(
        task.scorers,
        { prompt: task.prompt, finalText: '', events: [], workspaceDir: workspace(task), fixtures: task.fixtures },
        ctx,
      );
      expect(verdict.passed, `${key} passed without any work`).toBe(false);
    }
  }, 60_000);

  it('passes every task that has a reference solution (judge and positive tool checks aside)', async () => {
    const checkable = (s: ScorerDefinition) => s.type !== 'llm_judge' && !(s.type === 'tool_call' && s.max !== 0);
    let checked = 0;
    for (const { key, task } of sampleTasks()) {
      const solution = SOLUTIONS[key];
      if (!solution) continue;
      const scorers = task.scorers.filter(checkable);
      const verdict = await scoring.scoreTrial(
        scorers,
        {
          prompt: task.prompt,
          finalText: solution.answer ?? '',
          events: [],
          workspaceDir: workspace(task, solution.files),
          fixtures: task.fixtures,
        },
        ctx,
      );
      const failed = verdict.results.filter((r) => r.required && !r.passed).map((r) => `${r.name}: ${r.reason}`);
      expect(failed, key).toEqual([]);
      checked++;
    }
    expect(checked).toBe(Object.keys(SOLUTIONS).length);
  }, 60_000);
});
