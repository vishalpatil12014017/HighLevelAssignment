import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
import { ModelListService, openRouterPrice } from '../../src/providers/model-list.service.js';
import { JudgeClientFactory } from '../../src/scoring/judge/judge-client.factory.js';
import { createTestDatabase } from '../helpers/test-db.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('ModelListService', () => {
  it('lists Anthropic models with the Anthropic headers', async () => {
    const fetchFn = vi.fn(async () =>
      json({ data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' }, { id: 'claude-haiku-5-5' }] }),
    );
    const service = new ModelListService(new AppConfig({ ANTHROPIC_API_KEY: 'sk-test' }), fetchFn);
    expect(await service.list('anthropic')).toEqual([
      { id: 'claude-haiku-5-5', name: null, price: null, tools: null },
      { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', price: null, tools: null },
    ]);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/v1/models?limit=1000');
    expect(init.headers).toMatchObject({ 'x-api-key': 'sk-test', 'anthropic-version': '2023-06-01' });
  });

  it('lists OpenAI-compatible models from the custom address, without a key when none is set', async () => {
    const fetchFn = vi.fn(async () => json({ data: [{ id: 'llama3', name: 'Llama 3' }, { bad: true }] }));
    const service = new ModelListService(new AppConfig({ CUSTOM_BASE_URL: 'http://127.0.0.1:11434/v1' }), fetchFn);
    expect(await service.list('custom')).toEqual([{ id: 'llama3', name: 'Llama 3', price: null, tools: null }]);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:11434/v1/models');
    expect(init.headers).toEqual({});
  });

  it('reads whether a model can call tools from supported_parameters', async () => {
    const fetchFn = vi.fn(async () =>
      json({
        data: [
          { id: 'a/tools', supported_parameters: ['tools', 'temperature'] },
          { id: 'b/no-tools', supported_parameters: ['temperature'] },
          { id: 'c/unknown' },
        ],
      }),
    );
    const service = new ModelListService(new AppConfig({ OPENROUTER_API_KEY: 'k' }), fetchFn);
    expect((await service.list('openrouter')).map((m) => [m.id, m.tools])).toEqual([
      ['a/tools', true],
      ['b/no-tools', false],
      ['c/unknown', null],
    ]);
  });

  it('caches a list for a few minutes', async () => {
    const fetchFn = vi.fn(async () => json({ data: [{ id: 'm' }] }));
    const service = new ModelListService(new AppConfig({ OPENROUTER_API_KEY: 'k' }), fetchFn);
    await service.list('openrouter');
    await service.list('openrouter');
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('reports HTTP errors and unavailable providers', async () => {
    const failing = new ModelListService(new AppConfig({ OPENAI_API_KEY: 'k' }), async () => json({}, 401));
    await expect(failing.list('openai')).rejects.toThrow('OpenAI model list failed: HTTP 401');
    await expect(failing.list('openrouter')).rejects.toThrow('Set OPENROUTER_API_KEY in .env');
  });
});

describe('OpenRouter prices', () => {
  it('converts USD per token to USD per 1M tokens, without float noise', () => {
    expect(openRouterPrice({ prompt: '0.0000001', completion: '0.0000005' })).toMatchObject({
      input: 0.1,
      output: 0.5,
    });
    expect(
      openRouterPrice({
        prompt: '0.00000125',
        completion: '0.00001',
        input_cache_read: '0.000000125',
        input_cache_write: '0',
      }),
    ).toEqual({ input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 });
  });

  it('uses the input price for missing cache prices, and gives up without input and output prices', () => {
    expect(openRouterPrice({ prompt: '0.000002', completion: '0.000004' })).toEqual({
      input: 2,
      output: 4,
      cacheRead: 2,
      cacheWrite: 2,
    });
    expect(openRouterPrice({ prompt: '0', completion: '0' })).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
    expect(openRouterPrice({ prompt: '-1', completion: '0' })).toBeNull();
    expect(openRouterPrice({ completion: '0.1' })).toBeNull();
    expect(openRouterPrice(undefined)).toBeNull();
  });

  it('looks prices up: built-in table first, then the OpenRouter list, else unpriced', async () => {
    const fetchFn = vi.fn(async () =>
      json({ data: [{ id: 'openai/gpt-5', pricing: { prompt: '0.00000125', completion: '0.00001' } }] }),
    );
    const service = new ModelListService(new AppConfig({ OPENROUTER_API_KEY: 'k' }), fetchFn);
    expect(await service.price('anthropic', 'claude-haiku-5-5')).toMatchObject({ input: 0.1, output: 0.5 });
    expect(await service.price('openrouter', 'openai/gpt-5')).toMatchObject({ input: 1.25, output: 10 });
    expect(await service.price('openrouter', 'not/listed')).toBeNull();
    expect(await service.price('custom', 'llama3')).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const down = new ModelListService(new AppConfig({ OPENROUTER_API_KEY: 'k' }), async () => json({}, 500));
    expect(await down.price('openrouter', 'openai/gpt-5')).toBeNull();
  });
});

describe('JudgeClientFactory', () => {
  it('refuses a provider that is not available, and accepts a keyless custom endpoint', () => {
    expect(() => new JudgeClientFactory(new AppConfig({})).create('openai')).toThrow('Set OPENAI_API_KEY in .env');
    const custom = new JudgeClientFactory(new AppConfig({ CUSTOM_BASE_URL: 'http://127.0.0.1:8000/v1' }));
    expect(custom.create('custom')).toBeDefined();
  });
});

describe('providers API', () => {
  let dir: string;
  let app: INestApplication;

  afterEach(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function start(env: Record<string, string>): Promise<ReturnType<typeof request>> {
    dir = mkdtempSync(path.join(tmpdir(), 'evals-providers-'));
    const config = new AppConfig({
      DATABASE_URL: createTestDatabase(dir),
      CATALOG_DIR: path.join(dir, 'catalog'),
      CATALOG_SYNC_ON_START: '0',
      ...env,
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppConfig)
      .useValue(config)
      .overrideProvider(ModelListService)
      .useValue({
        list: async () => [{ id: 'model-a', name: null, price: null, tools: null }],
        price: async () => null,
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    return request(app.getHttpServer());
  }

  it('lists every provider with its availability and the default judge, never a key', async () => {
    const api = await start({ ANTHROPIC_API_KEY: 'sk-secret', JUDGE_MODEL: 'claude-haiku-5-5' });
    const res = await api.get('/api/providers').expect(200);
    expect(res.body.defaultJudge).toEqual({ provider: 'anthropic', model: 'claude-haiku-5-5' });
    expect(res.body.providers).toEqual([
      { name: 'anthropic', label: 'Anthropic', available: true, reason: null },
      { name: 'openrouter', label: 'OpenRouter', available: false, reason: 'Set OPENROUTER_API_KEY in .env' },
      { name: 'openai', label: 'OpenAI', available: false, reason: 'Set OPENAI_API_KEY in .env' },
      { name: 'custom', label: 'Custom (OpenAI-compatible)', available: false, reason: 'Set CUSTOM_BASE_URL in .env' },
    ]);
    expect(JSON.stringify(res.body)).not.toContain('sk-secret');
  });

  it('serves model lists only for available providers', async () => {
    const api = await start({ ANTHROPIC_API_KEY: 'k' });
    expect((await api.get('/api/providers/anthropic/models').expect(200)).body).toEqual({
      models: [{ id: 'model-a', name: null, price: null, tools: null }],
    });
    await api.get('/api/providers/openai/models').expect(400);
    await api.get('/api/providers/acme/models').expect(400);
  });
});
