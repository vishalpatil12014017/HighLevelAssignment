/**
 * A pool of `size` slots shared by several owners (runs). A freed slot goes to the waiting owner
 * that holds the fewest slots, so a run started later is not stuck behind every lane of an earlier
 * run; ties go to the owner that has waited longest. Within one owner, waiters are served in order.
 */
export class FairSlots {
  private readonly held = new Map<string, number>();
  private readonly waiting = new Map<string, Array<() => void>>();
  private total = 0;

  constructor(readonly size: number) {}

  /** Slots held right now, per owner and in all. */
  get inUse(): { total: number; byOwner: Record<string, number> } {
    return { total: this.total, byOwner: Object.fromEntries(this.held) };
  }

  /** Resolves true once a slot is held, or false if `signal` aborts first (then nothing is held). */
  acquire(owner: string, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    if (this.total < this.size && this.waiting.size === 0) {
      this.take(owner);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const grant = (): void => {
        signal?.removeEventListener('abort', onAbort);
        resolve(true);
      };
      const onAbort = (): void => {
        const queue = this.waiting.get(owner) ?? [];
        const index = queue.indexOf(grant);
        if (index >= 0) queue.splice(index, 1);
        if (queue.length === 0) this.waiting.delete(owner);
        resolve(false);
      };
      const queue = this.waiting.get(owner) ?? [];
      queue.push(grant);
      this.waiting.set(owner, queue);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  release(owner: string): void {
    const held = (this.held.get(owner) ?? 0) - 1;
    if (held < 0) throw new Error(`FairSlots: ${owner} released a slot it does not hold`);
    if (held === 0) this.held.delete(owner);
    else this.held.set(owner, held);
    this.total -= 1;
    this.grantNext();
  }

  private grantNext(): void {
    while (this.total < this.size) {
      let next: string | undefined;
      for (const owner of this.waiting.keys()) {
        if (next === undefined || (this.held.get(owner) ?? 0) < (this.held.get(next) ?? 0)) next = owner;
      }
      if (next === undefined) return;
      const queue = this.waiting.get(next)!;
      const grant = queue.shift()!;
      // Re-inserting moves this owner to the back, so equal owners take turns.
      this.waiting.delete(next);
      if (queue.length > 0) this.waiting.set(next, queue);
      this.take(next);
      grant();
    }
  }

  private take(owner: string): void {
    this.held.set(owner, (this.held.get(owner) ?? 0) + 1);
    this.total += 1;
  }
}
