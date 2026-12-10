import { describe, expect, it } from 'vitest';
import { JudgeCallError, type JudgeClient, type JudgeResult } from '../../src/scoring/judge/judge-client.js';
import { limitedClient, Semaphore, type RetryPolicy } from '../../src/scoring/judge/judge-limits.js';

const ok: JudgeResult = { score: 1, reason: 'ok', usage: { inputTokens: 1, outputTokens: 1 } };
const request = { model: 'm', system: 's', prompt: 'p' };
const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('judge limits', () => {
  it('never has more calls in flight than the shared slots, across clients', async () => {
    let inFlight = 0;
    let most = 0;
    const releases: Array<() => void> = [];
    const inner: JudgeClient = {
      grade: async () => {
        most = Math.max(most, ++inFlight);
        await new Promise<void>((resolve) => releases.push(resolve));
        inFlight--;
        return ok;
      },
    };
    const slots = new Semaphore(2);
    const policy: RetryPolicy = { maxRetries: 0, baseMs: 1, maxDelayMs: 1 };
    // Two clients (two trials) share one pool, as the factory does.
    const a = limitedClient(inner, slots, policy);
    const b = limitedClient(inner, slots, policy);
    const calls = [a.grade(request), a.grade(request), b.grade(request), b.grade(request), a.grade(request)];
    for (let i = 0; i < 5; i++) {
      await tick();
      expect(inFlight).toBeLessThanOrEqual(2);
      releases.shift()?.();
    }
    await Promise.all(calls);
    expect(most).toBe(2);
  });

  it('retries rate limits and server errors with backoff, honouring Retry-After', async () => {
    const waits: number[] = [];
    const errors = [
      new JudgeCallError('429', { status: 429, retryAfterMs: 1500 }),
      new JudgeCallError('503', { status: 503 }),
    ];
    const inner: JudgeClient = {
      grade: async () => {
        const err = errors.shift();
        if (err) throw err;
        return ok;
      },
    };
    const client = limitedClient(inner, new Semaphore(1), {
      maxRetries: 2,
      baseMs: 1000,
      maxDelayMs: 30_000,
      sleep: async (ms) => void waits.push(ms),
    });
    await expect(client.grade(request)).resolves.toEqual(ok);
    expect(waits[0]).toBe(1500); // the provider's Retry-After
    expect(waits[1]).toBeGreaterThanOrEqual(1000); // 2000 ms backoff with jitter: 1000..2000
    expect(waits[1]).toBeLessThanOrEqual(2000);
  });

  it('gives up after maxRetries, and never retries a request the provider rejected', async () => {
    let calls = 0;
    const always = (err: Error): JudgeClient => ({
      grade: async () => {
        calls++;
        throw err;
      },
    });
    const policy: RetryPolicy = { maxRetries: 2, baseMs: 1, maxDelayMs: 1, sleep: async () => undefined };
    await expect(
      limitedClient(always(new JudgeCallError('429', { status: 429 })), new Semaphore(1), policy).grade(request),
    ).rejects.toThrow('429');
    expect(calls).toBe(3);
    calls = 0;
    await expect(
      limitedClient(always(new JudgeCallError('400', { status: 400 })), new Semaphore(1), policy).grade(request),
    ).rejects.toThrow('400');
    expect(calls).toBe(1);
    calls = 0;
    const billed = new JudgeCallError('cut off', { usage: { inputTokens: 1, outputTokens: 1 } });
    await expect(limitedClient(always(billed), new Semaphore(1), policy).grade(request)).rejects.toBe(billed);
    expect(calls).toBe(1);
  });

  it('frees its slot while backing off, so other calls are not blocked', async () => {
    const slots = new Semaphore(1);
    let releaseWait!: () => void;
    let first = true;
    const inner: JudgeClient = {
      grade: async () => {
        if (first) {
          first = false;
          throw new JudgeCallError('429', { status: 429 });
        }
        return ok;
      },
    };
    const client = limitedClient(inner, slots, {
      maxRetries: 1,
      baseMs: 1,
      maxDelayMs: 1,
      sleep: () => new Promise<void>((resolve) => (releaseWait = resolve)),
    });
    const backingOff = client.grade(request);
    await tick();
    // The only slot is free while the first call waits, so another call gets through.
    await expect(
      limitedClient({ grade: async () => ok }, slots, { maxRetries: 0, baseMs: 1, maxDelayMs: 1 }).grade(request),
    ).resolves.toEqual(ok);
    releaseWait();
    await expect(backingOff).resolves.toEqual(ok);
  });
});
