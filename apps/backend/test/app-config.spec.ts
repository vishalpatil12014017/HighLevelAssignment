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
});
