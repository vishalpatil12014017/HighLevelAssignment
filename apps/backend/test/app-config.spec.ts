import { describe, expect, it } from 'vitest';
import { AppConfig } from '../src/config/app-config.js';

describe('AppConfig', () => {
  it('uses defaults when nothing is set', () => {
    const config = new AppConfig({});
    expect(config.port).toBe(3000);
    expect(config.databaseUrl).toMatch(/^file:.*\.data[\\/]evals\.db$/);
  });

  it('rejects an invalid port with a readable error', () => {
    expect(() => new AppConfig({ PORT: 'abc' })).toThrow(/Invalid environment/);
  });

  it('rejects a non-file DATABASE_URL', () => {
    expect(() => new AppConfig({ DATABASE_URL: 'postgres://x' })).toThrow(/Invalid environment/);
  });

  it('defaults the judge to anthropic / claude-sonnet-5-5', () => {
    expect(new AppConfig({}).judge).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5-5' });
  });

  it('treats an empty API key as not set', () => {
    expect(new AppConfig({ ANTHROPIC_API_KEY: '' }).apiKey('anthropic')).toBeUndefined();
    expect(new AppConfig({ ANTHROPIC_API_KEY: 'k' }).apiKey('anthropic')).toBe('k');
  });

  it('rejects an unknown judge provider', () => {
    expect(() => new AppConfig({ JUDGE_PROVIDER: 'acme' })).toThrow(/Invalid environment/);
  });

  it('listens on loopback by default; HOST can change it', () => {
    expect(new AppConfig({}).host).toBe('127.0.0.1');
    expect(new AppConfig({ HOST: '0.0.0.0' }).host).toBe('0.0.0.0');
  });

  it('marks a provider available only when its key is set', () => {
    const config = new AppConfig({ OPENAI_API_KEY: 'k' });
    expect(config.providerStatus('openai')).toEqual({ available: true, reason: null });
    expect(config.providerStatus('openrouter')).toEqual({
      available: false,
      reason: 'Set OPENROUTER_API_KEY in .env',
    });
  });

  it('makes the custom endpoint available from its address alone (no key needed)', () => {
    expect(new AppConfig({}).providerStatus('custom').available).toBe(false);
    const config = new AppConfig({ CUSTOM_BASE_URL: 'http://127.0.0.1:11434/v1/' });
    expect(config.providerStatus('custom').available).toBe(true);
    expect(config.baseUrl('custom')).toBe('http://127.0.0.1:11434/v1');
    expect(config.baseUrl('openai')).toBe('https://api.openai.com/v1');
  });

  it('rejects a custom endpoint that is not an http(s) URL', () => {
    expect(() => new AppConfig({ CUSTOM_BASE_URL: 'file:///etc' })).toThrow(/Invalid environment/);
  });
});
