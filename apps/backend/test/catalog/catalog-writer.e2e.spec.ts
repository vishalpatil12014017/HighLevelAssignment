import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
import { configureHttp } from '../../src/http-setup.js';
import { CatalogService } from '../../src/catalog/catalog.service.js';
import { createTestDatabase } from '../helpers/test-db.js';

const SUITE_YAML = '# Hand-written comment that must survive\nname: Demo\ntasks: [one]\n';
const FILES: Record<string, string> = {
  'configs/alpha.yaml': 'name: Alpha\nprovider: anthropic\nmodel: claude-haiku-5-5\n',
  'tasks/demo/suite.yaml': SUITE_YAML,
  'tasks/demo/one/task.yaml': "name: One\nprompt: Say 1\nscorers:\n  - type: exact\n    expected: '1'\n",
  'skills/house-style/SKILL.md': '---\nname: house-style\n---\n',
};

const exactTask = (name: string) => ({
  name,
  prompt: 'Say 2',
  scorers: [{ type: 'exact', expected: '2' }],
});

describe('creating configs and tasks from the app', () => {
  let dir: string;
  let catalog: string;
  let app: INestApplication;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-writer-'));
    catalog = path.join(dir, 'catalog');
    for (const [file, content] of Object.entries(FILES)) {
      mkdirSync(path.dirname(path.join(catalog, file)), { recursive: true });
      writeFileSync(path.join(catalog, file), content);
    }
    const config = new AppConfig({
      DATABASE_URL: createTestDatabase(dir),
      CATALOG_DIR: catalog,
      SKILLS_DIR: path.join(catalog, 'skills'),
      CATALOG_SYNC_ON_START: '0',
      ANTHROPIC_API_KEY: 'k',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfig)
      .useValue(config)
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureHttp(app as NestExpressApplication);
    await app.init();
    await api().post('/api/catalog/sync').expect(201);
  });

  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const api = () => request(app.getHttpServer());
  const read = (file: string) => readFileSync(path.join(catalog, file), 'utf8');

  describe('configs', () => {
    it('writes configs/<slug>.yaml from the name and serves the new config', async () => {
      const res = await api()
        .post('/api/configs')
        .send({ name: 'GPT 5 (no tools)', provider: 'openrouter', model: 'openai/gpt-5', skills: ['house-style'] })
        .expect(201);
      expect(res.body).toMatchObject({ slug: 'gpt-5-no-tools', provider: 'openrouter', model: 'openai/gpt-5' });
      expect(parseYaml(read('configs/gpt-5-no-tools.yaml'))).toMatchObject({
        name: 'GPT 5 (no tools)',
        model: 'openai/gpt-5',
        skills: ['house-style'],
      });
      const slugs = (await api().get('/api/configs').expect(200)).body.map((c: { slug: string }) => c.slug);
      expect(slugs).toEqual(['alpha', 'gpt-5-no-tools']);
    });

    it('refuses a duplicate name, an unknown provider and a missing skill', async () => {
      await api().post('/api/configs').send({ name: 'Alpha', provider: 'anthropic', model: 'm' }).expect(409);
      const bad = await api()
        .post('/api/configs')
        .send({ name: 'Bad', provider: 'acme', model: 'm', skills: ['nope'] })
        .expect(400);
      expect(bad.body.problems.join('\n')).toMatch(/unknown provider "acme"[\s\S]*skill "nope" not found/);
      expect(existsSync(path.join(catalog, 'configs/bad.yaml'))).toBe(false);
    });

    it('validates the body against the config schema', async () => {
      const res = await api().post('/api/configs').send({ name: 'No model', provider: 'anthropic' }).expect(400);
      expect(res.body.problems[0]).toContain('model');
    });
  });

  describe('tasks', () => {
    it('adds a task with fixtures to an existing suite, keeping the suite file comments', async () => {
      const res = await api()
        .post('/api/tasks')
        .send({
          suite: 'demo',
          task: {
            name: 'Summarize notes',
            prompt: 'Summarize notes.txt',
            scorers: [{ type: 'llm_judge', rubric: 'Faithful summary', referenceFiles: ['notes.txt'] }],
          },
          fixtures: [{ path: 'notes.txt', content: 'hello\n' }],
        })
        .expect(201);
      expect(res.body).toEqual({ suite: 'demo', task: 'summarize-notes' });
      expect(read('tasks/demo/suite.yaml')).toContain('# Hand-written comment that must survive');
      expect(parseYaml(read('tasks/demo/suite.yaml')).tasks).toEqual(['one', 'summarize-notes']);
      expect(read('tasks/demo/summarize-notes/fixtures/notes.txt')).toBe('hello\n');

      const suite = (await api().get('/api/suites/demo').expect(200)).body;
      expect(suite.tasks.map((t: { slug: string }) => t.slug)).toEqual(['one', 'summarize-notes']);
      expect(suite.tasks[1].fixtures).toEqual([{ path: 'notes.txt', bytes: 6 }]);
    });

    it('creates a new suite with its first task', async () => {
      await api()
        .post('/api/tasks')
        .send({ newSuite: { name: 'My Suite', description: 'Mine' }, task: exactTask('First') })
        .expect(201);
      expect(parseYaml(read('tasks/my-suite/suite.yaml'))).toEqual({
        name: 'My Suite',
        description: 'Mine',
        tasks: ['first'],
      });
      const suites = (await api().get('/api/suites').expect(200)).body;
      expect(suites.find((s: { slug: string }) => s.slug === 'my-suite')).toMatchObject({ taskCount: 1 });
    });

    it('refuses duplicates and unknown suites without writing anything', async () => {
      await api()
        .post('/api/tasks')
        .send({ suite: 'demo', task: exactTask('One') })
        .expect(409);
      await api()
        .post('/api/tasks')
        .send({ suite: 'nope', task: exactTask('Two') })
        .expect(404);
      await api()
        .post('/api/tasks')
        .send({ newSuite: { name: 'Demo' }, task: exactTask('Two') })
        .expect(409);
      expect(read('tasks/demo/suite.yaml')).toBe(SUITE_YAML);
    });

    it('rejects unsafe fixture paths, missing reference files and a body with both suite kinds', async () => {
      const unsafe = await api()
        .post('/api/tasks')
        .send({ suite: 'demo', task: exactTask('Two'), fixtures: [{ path: '../escape.txt', content: 'x' }] })
        .expect(400);
      expect(unsafe.body.problems[0]).toContain('inside the workspace');

      const missing = await api()
        .post('/api/tasks')
        .send({
          suite: 'demo',
          task: {
            name: 'Judged',
            prompt: 'p',
            scorers: [{ type: 'llm_judge', rubric: 'r', referenceFiles: ['a.txt'] }],
          },
        })
        .expect(400);
      expect(missing.body.problems).toEqual(["reference file a.txt is not one of the task's fixtures"]);

      await api()
        .post('/api/tasks')
        .send({ suite: 'demo', newSuite: { name: 'X' }, task: exactTask('Two') })
        .expect(400);
      expect(existsSync(path.join(catalog, 'tasks/demo/two'))).toBe(false);
      expect(existsSync(path.join(catalog, 'escape.txt'))).toBe(false);
      expect(read('tasks/demo/suite.yaml')).toBe(SUITE_YAML);
    });
  });

  describe('editing tasks', () => {
    const NOTES_TASK = [
      '# Hand-written task: this comment must survive an edit',
      'name: Notes',
      'prompt: Summarize notes.txt',
      'timeoutSec: 60 # keep it short',
      'scorers:',
      '  - type: llm_judge',
      '    rubric: Faithful summary',
      '    referenceFiles: [notes.txt]',
      '',
    ].join('\n');

    beforeEach(async () => {
      const files: Record<string, string> = {
        'tasks/demo/suite.yaml': 'name: Demo\ntasks: [one, notes]\n',
        'tasks/demo/notes/task.yaml': NOTES_TASK,
        'tasks/demo/notes/fixtures/notes.txt': 'hello\n',
        'tasks/demo/notes/fixtures/.DS_Store': '\u0000\u00ff',
        'tasks/mini/suite.yaml': 'name: Mini\nfrom: demo\ntasks: [notes]\n',
      };
      for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(catalog, file)), { recursive: true });
        writeFileSync(path.join(catalog, file), content, file.endsWith('.DS_Store') ? 'latin1' : 'utf8');
      }
      await api().post('/api/catalog/sync').expect(201);
    });

    const load = async (suite = 'demo') => (await api().get(`/api/suites/${suite}/tasks/notes`).expect(200)).body;

    it('serves the task as saved on disk, in the shape the form loads', async () => {
      const body = await load();
      expect(body).toMatchObject({
        suite: 'demo',
        slug: 'notes',
        filesIn: 'tasks/demo/notes',
        task: { name: 'Notes', prompt: 'Summarize notes.txt', timeoutSec: 60, tags: [] },
        fixtures: [{ path: 'notes.txt', content: 'hello\n' }],
      });
      expect(body.task.scorers[0]).toMatchObject({ type: 'llm_judge', referenceFiles: ['notes.txt'], required: true });
      expect(body.version).toMatch(/^[0-9a-f]{16}$/);
    });

    it('rewrites only what changed, keeps comments, replaces the fixtures and syncs', async () => {
      const { version, task } = await load();
      const res = await api()
        .put('/api/suites/demo/tasks/notes')
        .send({
          version,
          task: { ...task, prompt: 'Summarize notes.txt in one line', tags: ['writing'] },
          fixtures: [
            { path: 'notes.txt', content: 'hello again\n' },
            { path: 'data/extra.txt', content: 'x' },
          ],
        })
        .expect(200);
      expect(res.body).toEqual({ suite: 'demo', task: 'notes' });

      const yaml = read('tasks/demo/notes/task.yaml');
      expect(yaml).toContain('# Hand-written task: this comment must survive an edit');
      expect(yaml).toContain('timeoutSec: 60 # keep it short');
      expect(yaml).toContain('referenceFiles: [notes.txt]'); // unchanged scorers keep their style
      expect(parseYaml(yaml)).toMatchObject({ prompt: 'Summarize notes.txt in one line', tags: ['writing'] });
      expect(read('tasks/demo/notes/fixtures/notes.txt')).toBe('hello again\n');
      expect(read('tasks/demo/notes/fixtures/data/extra.txt')).toBe('x');

      const suite = (await api().get('/api/suites/demo').expect(200)).body;
      const notes = suite.tasks.find((t: { slug: string }) => t.slug === 'notes');
      expect(notes.prompt).toBe('Summarize notes.txt in one line');
      expect(notes.fixtures.map((f: { path: string }) => f.path)).toEqual(['data/extra.txt', 'notes.txt']);
    });

    it('removes a field that was cleared and a fixture that was dropped', async () => {
      const { version, task } = await load();
      const { timeoutSec: _t, ...rest } = task;
      await api()
        .put('/api/suites/demo/tasks/notes')
        .send({ version, task: { ...rest, difficulty: undefined, scorers: [{ type: 'regex', pattern: 'x' }] } })
        .expect(200);
      const saved = parseYaml(read('tasks/demo/notes/task.yaml'));
      expect(saved.timeoutSec).toBe(180); // the schema default, written because it differs from 60
      expect(saved.scorers).toEqual([{ type: 'regex', pattern: 'x', flags: '', required: true }]);
      expect(existsSync(path.join(catalog, 'tasks/demo/notes/fixtures/notes.txt'))).toBe(false);
    });

    it('refuses to overwrite a task changed after it was opened', async () => {
      const { version, task } = await load();
      writeFileSync(path.join(catalog, 'tasks/demo/notes/fixtures/notes.txt'), 'edited on disk\n');
      const res = await api()
        .put('/api/suites/demo/tasks/notes')
        .send({ version, task: { ...task, name: 'Mine' }, fixtures: [{ path: 'notes.txt', content: 'mine' }] })
        .expect(409);
      expect(res.body.message).toContain('changed after you opened it');
      expect(read('tasks/demo/notes/task.yaml')).toBe(NOTES_TASK);
      expect(read('tasks/demo/notes/fixtures/notes.txt')).toBe('edited on disk\n');
    });

    it('leaves the files untouched when the edit is invalid', async () => {
      const { version, task } = await load();
      const res = await api()
        .put('/api/suites/demo/tasks/notes')
        .send({ version, task: { ...task, name: 'Changed' }, fixtures: [] })
        .expect(400);
      expect(res.body.problems).toEqual(["reference file notes.txt is not one of the task's fixtures"]);
      await api()
        .put('/api/suites/demo/tasks/notes')
        .send({ version, task: { ...task, scorers: [] } })
        .expect(400);
      await api().put('/api/suites/demo/tasks/notes').send({ version, task, suite: 'other' }).expect(400);
      expect(read('tasks/demo/notes/task.yaml')).toBe(NOTES_TASK);
      expect(read('tasks/demo/notes/fixtures/notes.txt')).toBe('hello\n');
    });

    it('keeps files that are not fixtures, and saves tasks with large data files', async () => {
      const { version, task } = await load();
      const big = 'x'.repeat(300_000); // well over Express's default 100 KB body limit
      await api()
        .put('/api/suites/demo/tasks/notes')
        .send({ version, task, fixtures: [{ path: 'notes.txt', content: big }] })
        .expect(200);
      expect(read('tasks/demo/notes/fixtures/notes.txt')).toBe(big);
      expect(existsSync(path.join(catalog, 'tasks/demo/notes/fixtures/.DS_Store'))).toBe(true);
    });

    it('rolls the files back when the sync itself fails', async () => {
      const { version, task } = await load();
      vi.spyOn(app.get(CatalogService), 'sync').mockRejectedValueOnce(new Error('database is locked'));
      await api()
        .put('/api/suites/demo/tasks/notes')
        .send({
          version,
          task: { ...task, name: 'Changed' },
          fixtures: [
            { path: 'notes.txt', content: 'changed' },
            { path: 'new/extra.txt', content: 'x' },
          ],
        })
        .expect(500);
      expect(read('tasks/demo/notes/task.yaml')).toBe(NOTES_TASK);
      expect(read('tasks/demo/notes/fixtures/notes.txt')).toBe('hello\n');
      expect(existsSync(path.join(catalog, 'tasks/demo/notes/fixtures/new'))).toBe(false);
      expect((await load()).version).toBe(version); // nothing changed, so the next save is not a conflict
    });

    it('refuses colliding fixture paths and paths through a link', async () => {
      const { version, task } = await load();
      const send = (fixtures: Array<{ path: string; content: string }>) =>
        api().put('/api/suites/demo/tasks/notes').send({ version, task, fixtures });
      const collide = await send([
        { path: 'notes.txt', content: 'a' },
        { path: 'Notes.txt', content: 'b' },
      ]).expect(400);
      expect(collide.body.problems[0]).toContain('ignoring case');
      await send([
        { path: 'notes.txt', content: 'a' },
        { path: 'notes.txt/inner.txt', content: 'b' },
      ]).expect(400);
      await send([
        { path: 'notes.txt', content: 'a' },
        { path: './x.txt', content: 'b' },
      ]).expect(400);

      const outside = path.join(dir, 'outside');
      mkdirSync(outside);
      symlinkSync(outside, path.join(catalog, 'tasks/demo/notes/fixtures/linked'));
      const res = await api()
        .put('/api/suites/demo/tasks/notes')
        .send({
          version: (await load()).version,
          task,
          fixtures: [
            { path: 'notes.txt', content: 'a' },
            { path: 'linked/escape.txt', content: 'b' },
          ],
        })
        .expect(400);
      expect(res.body.message).toContain('is a link on disk');
      expect(existsSync(path.join(outside, 'escape.txt'))).toBe(false);
      expect(read('tasks/demo/notes/fixtures/notes.txt')).toBe('hello\n');
    });

    it('names the file when task.yaml is not valid YAML', async () => {
      writeFileSync(path.join(catalog, 'tasks/demo/notes/task.yaml'), 'name: [unclosed\n');
      const res = await api().get('/api/suites/demo/tasks/notes').expect(400);
      expect(res.body.message).toContain('tasks/demo/notes/task.yaml');
    });

    it('answers 404 for unknown and unsafe names, and edits a borrowed task in its own folder', async () => {
      await api().get('/api/suites/demo/tasks/nope').expect(404);
      await api().get('/api/suites/nope/tasks/notes').expect(404);
      await api().get('/api/suites/demo/tasks/..').expect(404);
      await api().get('/api/suites/demo/tasks/%2e%2e%2fone').expect(404);
      await api()
        .put('/api/suites/demo/tasks/..')
        .send({ version: 'x', task: exactTask('X') })
        .expect(404);

      const borrowed = await load('mini');
      expect(borrowed).toMatchObject({ suite: 'mini', filesIn: 'tasks/demo/notes' });
      await api()
        .put('/api/suites/mini/tasks/notes')
        .send({ version: borrowed.version, task: { ...borrowed.task, name: 'Notes v2' }, fixtures: borrowed.fixtures })
        .expect(200);
      expect(parseYaml(read('tasks/demo/notes/task.yaml')).name).toBe('Notes v2');
    });
  });

  it('lists the skills that configs can enable', async () => {
    expect((await api().get('/api/skills').expect(200)).body).toEqual(['house-style']);
  });

  it('validates the judge chosen for a new experiment', async () => {
    const base = { name: 'E', suite: 'demo', configs: ['alpha'] };
    const unavailable = await api()
      .post('/api/experiments')
      .send({ ...base, judge: { provider: 'openai', model: 'gpt-x' } })
      .expect(400);
    expect(unavailable.body.problems).toEqual(['judge provider openai is not available (Set OPENAI_API_KEY in .env)']);
    await api()
      .post('/api/experiments')
      .send({ ...base, judge: { provider: 'acme', model: 'x' } })
      .expect(400);
    const ok = await api()
      .post('/api/experiments')
      .send({ ...base, judge: { provider: 'anthropic', model: 'claude-haiku-5-5' } })
      .expect(201);
    expect(ok.body.judge).toEqual({ provider: 'anthropic', model: 'claude-haiku-5-5' });
  });
});
