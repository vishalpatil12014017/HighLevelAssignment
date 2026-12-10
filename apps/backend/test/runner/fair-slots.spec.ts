import { describe, expect, it } from 'vitest';
import { FairSlots } from '../../src/runner/fair-slots.js';

const tick = () => new Promise((r) => setImmediate(r));

describe('FairSlots', () => {
  it('hands out at most `size` slots and queues the rest', async () => {
    const slots = new FairSlots(2);
    const got: string[] = [];
    for (const name of ['a1', 'a2', 'a3']) void slots.acquire('a').then(() => got.push(name));
    await tick();
    expect(got).toEqual(['a1', 'a2']);
    slots.release('a');
    await tick();
    expect(got).toEqual(['a1', 'a2', 'a3']);
    expect(slots.inUse).toEqual({ total: 2, byOwner: { a: 2 } });
  });

  it('gives a freed slot to the owner holding the fewest, not to whoever queued first', async () => {
    const slots = new FairSlots(2);
    const got: string[] = [];
    await slots.acquire('a');
    await slots.acquire('a');
    void slots.acquire('a').then(() => got.push('a3')); // queued first
    void slots.acquire('b').then(() => got.push('b1')); // queued second, but holds nothing
    void slots.acquire('b').then(() => got.push('b2'));
    slots.release('a');
    await tick();
    expect(got).toEqual(['b1']); // a: 1, b: 1
    slots.release('a');
    await tick();
    expect(got).toEqual(['b1', 'a3']); // a: 1 held vs b: 1 held -> tie goes to a, which waited longest
  });

  it('stops waiting on abort and does not leak the slot', async () => {
    const slots = new FairSlots(1);
    await slots.acquire('a');
    const abort = new AbortController();
    const waiting = slots.acquire('b', abort.signal);
    abort.abort();
    expect(await waiting).toBe(false);
    slots.release('a');
    expect(slots.inUse.total).toBe(0);
    expect(await slots.acquire('c', AbortSignal.abort())).toBe(false);
    expect(() => slots.release('nobody')).toThrow(/does not hold/);
  });
});
