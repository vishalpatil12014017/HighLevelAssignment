import { describe, expect, it } from 'vitest';
import { RunSnapshotSchema, StartRunSchema } from '../src/index.js';

describe('run options', () => {
  it('accepts no options or a positive cap', () => {
    expect(StartRunSchema.parse({})).toEqual({});
    expect(StartRunSchema.parse({ maxCostUsd: 0.25 })).toEqual({ maxCostUsd: 0.25 });
  });

  it('rejects a cap that is not a positive, finite number, and unknown keys', () => {
    for (const body of [
      { maxCostUsd: 0 },
      { maxCostUsd: -1 },
      { maxCostUsd: '5' },
      { maxCostUsd: Number.NaN },
      { maxCostUsd: Number.POSITIVE_INFINITY },
      { maxCostUsd: 1, foo: 1 },
    ]) {
      expect(StartRunSchema.safeParse(body).success).toBe(false);
    }
  });

  it('keeps the budget in the run snapshot', () => {
    const snapshot = {
      experiment: {
        id: 'e',
        name: 'e',
        trialsPerTask: 1,
        profileScope: 'trial',
        judge: { provider: 'anthropic', model: 'j' },
      },
      tasks: [
        {
          id: 't',
          slug: 't',
          name: 't',
          position: 0,
          prompt: 'p',
          timeoutSec: 10,
          fixtures: [],
          scorers: [{ type: 'exact', expected: '1' }],
        },
      ],
      configs: [
        {
          id: 'c',
          slug: 'c',
          name: 'c',
          label: 'A',
          provider: 'anthropic',
          model: 'm',
          toolsets: [],
          skills: [],
          memoryEnabled: false,
          settings: {},
        },
      ],
    };
    expect(RunSnapshotSchema.parse(snapshot).budget).toBeUndefined();
    expect(RunSnapshotSchema.parse({ ...snapshot, budget: { maxCostUsd: 2 } }).budget).toEqual({ maxCostUsd: 2 });
    expect(RunSnapshotSchema.safeParse({ ...snapshot, budget: { maxCostUsd: 0 } }).success).toBe(false);
  });
});
