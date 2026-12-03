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
});
