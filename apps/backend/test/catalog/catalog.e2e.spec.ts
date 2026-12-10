import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
import { createTestDatabase } from '../helpers/test-db.js';

/** Writes a small catalog into `root`. */
function writeCatalog(root: string, files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
}

const BASE: Record<string, string> = {
  'configs/alpha.yaml': 'name: Alpha\nprovider: anthropic\nmodel: claude-haiku-5-5\ntoolsets: [file]\n',
  'configs/beta.yaml': 'name: Beta\nprovider: anthropic\nmodel: claude-sonnet-5-5\n',
  'configs/broken.yaml': 'name: Broken\nprovider: anthropic\n', // missing model
  'tasks/demo/suite.yaml': 'name: Demo\ntasks: [one, two]\n',
  'tasks/demo/one/task.yaml': "name: One\nprompt: Say 1\nscorers:\n  - type: exact\n    expected: '1'\n",
  'tasks/demo/one/fixtures/input.txt': 'hello\n',
  'tasks/demo/two/task.yaml':
    "name: Two\nprompt: Say 2\ndifficulty: Level 3\nsource:\n  benchmark: MATH\n  id: algebra/test/7\n  license: MIT\nscorers:\n  - type: exact\n    expected: '2'\n",
  'tasks/demo-small/suite.yaml': 'name: Demo small\nfrom: demo\ntasks: [two]\n',
  'tasks/borrows-missing/suite.yaml': 'name: Broken\nfrom: no-such-suite\ntasks: [one]\n',
  'experiments/demo-exp.yaml': 'name: Demo experiment\nsuite: demo\nconfigs: [alpha, beta]\ntrialsPerTask: 2\n',
};

describe('catalog sync and API', () => {
  let dir: string;
  let catalogDir: string;
  let app: INestApplication;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-catalog-'));
    catalogDir = path.join(dir, 'catalog');
    writeCatalog(catalogDir, BASE);
    const config = new AppConfig({
      DATABASE_URL: createTestDatabase(dir),
      CATALOG_DIR: catalogDir,
      CATALOG_SYNC_ON_START: '0',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfig)
      .useValue(config)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const api = () => request(app.getHttpServer());
  const sync = async () => (await api().post('/api/catalog/sync').expect(201)).body;

  it('imports valid files, reports invalid ones, and serves them', async () => {
    const result = await sync();
    expect(result.configs).toMatchObject({ created: 2 });
    expect(result.suites).toMatchObject({ created: 2 });
    expect(result.tasks).toMatchObject({ created: 3 }); // demo-small has its own row for the task it reuses
    expect(result.experiments).toMatchObject({ created: 1 });
    expect(result.errors.map((e: { file: string; message: string }) => [e.file, e.message])).toEqual([
      [path.join('configs', 'broken.yaml'), expect.stringContaining('model')],
      [path.join('tasks', 'borrows-missing', 'suite.yaml'), 'from: no suite folder tasks/no-such-suite'],
    ]);
    // A suite with `from` reuses another suite's task folders.
    const small = (await api().get('/api/suites/demo-small').expect(200)).body;
    expect(small.tasks.map((t: { slug: string; prompt: string }) => [t.slug, t.prompt])).toEqual([['two', 'Say 2']]);

    const suite = (await api().get('/api/suites/demo').expect(200)).body;
    expect(suite.tasks.map((t: { slug: string }) => t.slug)).toEqual(['one', 'two']);
    expect(suite.tasks[0].fixtures).toEqual([{ path: 'input.txt', bytes: 6 }]);
    expect(suite.tasks[0]).toMatchObject({ difficulty: null, source: null });
    expect(suite.tasks[1]).toMatchObject({
      difficulty: 'Level 3',
      source: { benchmark: 'MATH', id: 'algebra/test/7', license: 'MIT' },
    });

    const configs = (await api().get('/api/configs').expect(200)).body;
    expect(configs.map((c: { slug: string }) => c.slug)).toEqual(['alpha', 'beta']);

    const [experiment] = (await api().get('/api/experiments').expect(200)).body;
    expect(experiment).toMatchObject({
      slug: 'demo-exp',
      source: 'yaml',
      suite: { slug: 'demo' },
      trialsPerTask: 2,
      runCount: 0,
      lastRun: null,
    });
    expect(experiment.configs.map((c: { label: string; slug: string }) => `${c.label}:${c.slug}`)).toEqual([
      'A:alpha',
      'B:beta',
    ]);
    await api().get(`/api/experiments/${experiment.id}`).expect(200);
  });

  it('updates changed files, keeps unchanged ones, and archives removed ones', async () => {
    await sync();
    writeCatalog(catalogDir, {
      'tasks/demo/suite.yaml': 'name: Demo\ntasks: [one]\n', // task "two" removed
      'tasks/demo/one/task.yaml': "name: One\nprompt: Say one\nscorers:\n  - type: exact\n    expected: '1'\n",
    });
    rmSync(path.join(catalogDir, 'configs', 'beta.yaml'));
    rmSync(path.join(catalogDir, 'experiments', 'demo-exp.yaml'));

    const result = await sync();
    expect(result.tasks).toMatchObject({ updated: 1, archived: 1 });
    expect(result.configs).toMatchObject({ unchanged: 1, archived: 1 });
    expect(result.experiments).toMatchObject({ archived: 1 });

    const suite = (await api().get('/api/suites/demo').expect(200)).body;
    expect(suite.tasks.map((t: { slug: string; prompt: string }) => [t.slug, t.prompt])).toEqual([['one', 'Say one']]);
    expect((await api().get('/api/experiments').expect(200)).body).toEqual([]);

    const again = await sync();
    expect(again.tasks).toMatchObject({ created: 0, updated: 0, unchanged: 2, archived: 0 });
  });

  it('updates a configuration whose YAML changed only in its system prompt', async () => {
    const alpha = (prompt: string) =>
      `name: Alpha\nprovider: anthropic\nmodel: claude-haiku-5-5\ntoolsets: [file]\nsettings:\n  systemPrompt: ${prompt}\n`;
    writeCatalog(catalogDir, { 'configs/alpha.yaml': alpha('Be brief.') });
    await sync();
    writeCatalog(catalogDir, { 'configs/alpha.yaml': alpha('Be thorough.') });

    expect((await sync()).configs).toMatchObject({ updated: 1, unchanged: 1 });
    const configs = (await api().get('/api/configs').expect(200)).body;
    expect(configs.find((c: { slug: string }) => c.slug === 'alpha').settings).toEqual({
      systemPrompt: 'Be thorough.',
    });
  });

  it('skips a configuration with a misspelt setting, and archives it and the experiments using it', async () => {
    await sync();
    writeCatalog(catalogDir, {
      'configs/alpha.yaml':
        'name: Alpha\nprovider: anthropic\nmodel: claude-haiku-5-5\nsettings:\n  system_prompt: Be brief.\n',
    });

    const result = await sync();
    expect(result.errors).toContainEqual(expect.objectContaining({ file: 'configs/alpha.yaml' }));
    expect(result.configs).toMatchObject({ archived: 1 });
    expect(result.experiments).toMatchObject({ archived: 1 });
    const configs = (await api().get('/api/configs').expect(200)).body;
    expect(configs.map((c: { slug: string }) => c.slug)).toEqual(['beta']);
  });

  it('creates experiments from the API and validates them', async () => {
    await sync();
    const created = (
      await api()
        .post('/api/experiments')
        .send({ name: 'Made in the app', suite: 'demo', configs: ['beta', 'alpha'] })
        .expect(201)
    ).body;
    expect(created).toMatchObject({ slug: null, source: 'app', trialsPerTask: 3, profileScope: 'trial' });
    expect(created.configs.map((c: { label: string; slug: string }) => `${c.label}:${c.slug}`)).toEqual([
      'A:beta',
      'B:alpha',
    ]);

    const unknown = await api()
      .post('/api/experiments')
      .send({ name: 'x', suite: 'nope', configs: ['ghost'] })
      .expect(400);
    expect(unknown.body.problems).toEqual(['unknown suite "nope"', 'unknown config "ghost"']);
    await api().post('/api/experiments').send({ name: '', suite: 'demo', configs: [] }).expect(400);

    // App-made experiments survive a sync (they have no YAML file).
    await sync();
    const names = (await api().get('/api/experiments').expect(200)).body.map((e: { name: string }) => e.name);
    expect(names).toContain('Made in the app');
  });

  it('reports a judge reference file that is not among the task fixtures', async () => {
    writeCatalog(catalogDir, {
      'tasks/demo/two/task.yaml':
        'name: Two\nprompt: Say 2\nscorers:\n  - type: llm_judge\n    rubric: r\n    referenceFiles: [nope.txt]\n',
    });
    const result = await sync();
    expect(result.errors).toContainEqual({
      file: path.join('tasks', 'demo', 'two', 'task.yaml'),
      message: 'referenceFiles not found in fixtures/: nope.txt',
    });
  });

  it('lists runs (empty at first) and 404s unknown suites', async () => {
    await sync();
    expect((await api().get('/api/runs').expect(200)).body).toEqual([]);
    await api().get('/api/suites/nope').expect(404);
  });
});
