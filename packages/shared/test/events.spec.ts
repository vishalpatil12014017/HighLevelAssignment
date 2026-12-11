import { describe, expect, it } from 'vitest';
import { HermesEventSchema, STORED_EVENT_TYPES } from '../src/index.js';

describe('STORED_EVENT_TYPES', () => {
  it('holds every Hermes event type, plus stderr and unknown', () => {
    const hermes = HermesEventSchema.options.map((o) => o.shape.type.value);
    expect([...STORED_EVENT_TYPES].sort()).toEqual([...hermes, 'stderr', 'unknown'].sort());
  });

  it('never parses a stderr row as a Hermes event, so it cannot reach scoring', () => {
    expect(HermesEventSchema.safeParse({ type: 'stderr', text: 'noise', timestamp: 1 }).success).toBe(false);
  });
});
