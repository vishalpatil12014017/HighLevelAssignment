import type { HermesEvent } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { findIntegrityViolation } from '../../src/runner/integrity.js';

const repo = '/home/me/evals';
const root = '/home/me/.agent-evals/hermes-root';
const ownProfile = `${root}/profiles/t-1`;
const use = (input: unknown): HermesEvent => ({
  type: 'tool_use',
  name: 'read_file',
  tool_call_id: 'c',
  input,
  timestamp: 0,
});
const result = (output: string): HermesEvent => ({
  type: 'tool_result',
  name: 'search_files',
  tool_call_id: 'c',
  output,
  timestamp: 0,
});
const check = (events: HermesEvent[]) => findIntegrityViolation(events, [repo, root], [ownProfile]);

describe('findIntegrityViolation', () => {
  it('flags reading a task file from the repository', () => {
    expect(check([use({ path: `${repo}/tasks/core/arithmetic/task.yaml` })])).toContain(
      'tasks/core/arithmetic/task.yaml',
    );
  });

  it('flags a search whose results list repository files', () => {
    expect(check([result(`{"files": ["${repo}/tasks/memory-chain/recall-server/task.yaml"]}`)])).not.toBeNull();
  });

  it("flags another trial's profile", () => {
    expect(check([use({ path: `${root}/profiles/t-2/memories/MEMORY.md` })])).toContain('t-2');
  });

  it('allows the trial its own profile and its workspace', () => {
    expect(
      check([
        use({ path: `${ownProfile}/memories/MEMORY.md` }),
        use({ path: '/tmp/agent-evals/run/trial/workspace/a.txt' }),
      ]),
    ).toBeNull();
  });

  it('ignores text the agent only says', () => {
    expect(check([{ type: 'text', text: `${repo}/tasks`, timestamp: 0 }])).toBeNull();
  });
});
