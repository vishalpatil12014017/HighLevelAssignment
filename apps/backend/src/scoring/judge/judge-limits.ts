import { setTimeout as sleep } from 'node:timers/promises';
import { JudgeCallError, type JudgeClient } from './judge-client.js';

/** A counting semaphore: at most `size` holders at once, served in arrival order. */
export class Semaphore {
  #free: number;
  readonly #waiting: Array<() => void> = [];

  constructor(size: number) {
    this.#free = size;
  }

  async acquire(): Promise<() => void> {
    if (this.#free > 0) this.#free--;
    else await new Promise<void>((resolve) => this.#waiting.push(resolve));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.#waiting.shift();
      if (next)
        next(); // hand the slot straight over
      else this.#free++;
    };
  }
}

export interface RetryPolicy {
  /** Extra attempts after the first, for rate limits (429) and server errors (5xx) only. */
  maxRetries: number;
  /** First backoff; doubled per retry, with jitter, unless the provider sent Retry-After. */
  baseMs: number;
  /** No single wait is longer than this, whatever Retry-After says. */
  maxDelayMs: number;
  sleep?: (ms: number) => Promise<unknown>;
}

export const DEFAULT_RETRY: Omit<RetryPolicy, 'maxRetries'> = { baseMs: 1000, maxDelayMs: 30_000 };

/**
 * Wraps a judge client so that all judge calls of the process share `slots` (votes fan out:
 * RUNNER_CONCURRENCY trials x votes calls) and rate-limit or server errors are retried with
 * backoff. The slot is released while waiting, so a backing-off call does not block others.
 */
export function limitedClient(inner: JudgeClient, slots: Semaphore, retry: RetryPolicy): JudgeClient {
  const wait = retry.sleep ?? sleep;
  return {
    async grade(request) {
      for (let attempt = 0; ; attempt++) {
        const release = await slots.acquire();
        let delay: number;
        try {
          return await inner.grade(request);
        } catch (err) {
          if (!(err instanceof JudgeCallError) || !err.retryable || attempt >= retry.maxRetries) throw err;
          const backoff = retry.baseMs * 2 ** attempt * (0.5 + Math.random() / 2);
          delay = Math.min(retry.maxDelayMs, err.info.retryAfterMs ?? backoff);
        } finally {
          release();
        }
        await wait(delay);
      }
    },
  };
}
