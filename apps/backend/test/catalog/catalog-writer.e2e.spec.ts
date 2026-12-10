import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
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
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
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

    it('stores a multi-line system prompt in the YAML file and serves it back', async () => {
      const systemPrompt = 'You are terse.\nAnswer with the result only: "42", not "The answer is 42".';
      await api()
        .post('/api/configs')
        .send({ name: 'Terse', provider: 'anthropic', model: 'm', settings: { systemPrompt: `  ${systemPrompt}\n` } })
        .expect(201);
      expect(parseYaml(read('configs/terse.yaml')).settings).toEqual({ systemPrompt });
      const served = (await api().get('/api/configs').expect(200)).body.find(
        (c: { slug: string }) => c.slug === 'terse',
      );
      expect(served.settings).toEqual({ systemPrompt });
      // A misspelt setting is refused rather than saved as a prompt that never reaches the agent.
      const typo = await api()
        .post('/api/configs')
        .send({ name: 'Typo', provider: 'anthropic', model: 'm', settings: { system_prompt: 'x' } })
        .expect(400);
      expect(typo.body.problems.join('\n')).toContain('system_prompt');
      expect(existsSync(path.join(catalog, 'configs/typo.yaml'))).toBe(false);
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
