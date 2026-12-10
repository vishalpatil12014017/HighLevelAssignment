import { setTimeout as sleep } from 'node:timers/promises';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

const FINISHED = ['completed', 'failed', 'cancelled', 'budget_exceeded'];

export interface RunView {
  id: string;
  status: string;
  error: string | null;
  hermesVersion: string | null;
  counts: Record<string, number>;
  totalCostUsd: number;
  budget: { maxCostUsd: number } | null;
  trials: Array<{
    id: string;
    task: string;
    config: string;
    repetition: number;
    status: string;
    passed: boolean | null;
    score: number | null;
    costUsd: number | null;
    judgeCostUsd: number;
    durationMs: number | null;
    error: string | null;
  }>;
}

/** Polls GET /api/runs/:id until the run has finished. */
export async function waitForRun(app: INestApplication, runId: string, timeoutMs = 20_000): Promise<RunView> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await request(app.getHttpServer()).get(`/api/runs/${runId}`).expect(200);
    if (FINISHED.includes(res.body.status)) return res.body as RunView;
    await sleep(100);
  }
  throw new Error(`Run ${runId} did not finish within ${timeoutMs} ms`);
}
