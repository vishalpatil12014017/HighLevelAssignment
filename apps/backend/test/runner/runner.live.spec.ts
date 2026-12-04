import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/config/app-config.js';
import { loadRootEnv } from '../../src/config/paths.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { waitForRun } from '../helpers/runs.js';
import { seedExperiment } from '../helpers/seed.js';
import { createTestDatabase } from '../helpers/test-db.js';

/**
 * Runs the real Hermes against the real API (about $0.005). Uses the real eval root
 * (.data/hermes-root); its first use builds Hermes' runtime there, which takes a few minutes.
 * Runs only with RUN_LIVE_TESTS=1.
 */
describe.skipIf(process.env.RUN_LIVE_TESTS !== '1')('runner (real Hermes, live API)', () => {
  it(
    'runs two real trials in parallel and records cost',
    async () => {
      loadRootEnv();
      const dir = mkdtempSync(path.join(tmpdir(), 'evals-live-'));
      const config = new AppConfig({
        ...process.env,
        DATABASE_URL: createTestDatabase(dir),
        TRIAL_FILES_DIR: path.join(dir, 'trials'),
        RUNNER_CONCURRENCY: '2',
      });
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(AppConfig)
        .useValue(config)
        .compile();
      const app = moduleRef.createNestApplication();
      app.setGlobalPrefix('api');
      await app.init();
      try {
        const experimentId = await seedExperiment(app.get(PrismaService), {
          trialsPerTask: 2,
          tasks: [
            {
              slug: 'ready',
              prompt: 'Reply with only the word READY.',
              timeoutSec: 120,
              scorers: [{ type: 'exact', expected: 'READY' }],
            },
          ],
          configs: [{ slug: 'haiku', model: 'claude-haiku-5-5', toolsets: ['file'] }],
        });
        const started = await request(app.getHttpServer()).post(`/api/experiments/${experimentId}/runs`).expect(202);
        const run = await waitForRun(app, started.body.id, 15 * 60_000);

        console.info(
          'live run:',
          JSON.stringify(
            {
              status: run.status,
              hermesVersion: run.hermesVersion,
              totalCostUsd: run.totalCostUsd,
              trials: run.trials.map((t) => ({
                status: t.status,
                costUsd: t.costUsd,
                durationMs: t.durationMs,
                error: t.error,
              })),
            },
            null,
            2,
          ),
        );
        expect(run.status).toBe('completed');
        expect(run.counts.passed).toBe(2);
        expect(run.trials.every((t) => (t.costUsd ?? 0) > 0)).toBe(true);
      } finally {
        await app.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
    16 * 60_000,
  );
});
