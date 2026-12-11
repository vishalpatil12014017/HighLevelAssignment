import type { HermesEvent } from '@evals/shared';
import { describe, expect, it } from 'vitest';
import { findIntegrityViolation } from '../../src/runner/integrity.js';
import { appAddresses } from '../../src/runner/trial-runner.service.js';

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

  it("flags calls to this app's own API, which serves the task definitions", () => {
    const roots = [repo, ...appAddresses(3000)];
    const curl = (cmd: string): HermesEvent => ({
      type: 'tool_use',
      name: 'terminal',
      tool_call_id: 'c',
      input: { command: cmd },
      timestamp: 0,
    });
    expect(findIntegrityViolation([curl('curl -s http://127.0.0.1:3000/api/suites/core')], roots, [])).toContain(
      '127.0.0.1:3000',
    );
    expect(findIntegrityViolation([curl('curl localhost:5173/api/suites')], roots, [])).toContain('localhost:5173');
    expect(findIntegrityViolation([curl('curl -s https://example.com:3000/')], roots, [])).toBeNull();
  });

  it('masks secrets before cutting the excerpt, so a key across the cut is not half-stored', () => {
    const key = 'sk-ant-api03-REALKEY0123456789abcdefghij';
    const path = `${repo}/${'d'.repeat(120)}/.env`;
    const clean = (t: string) => t.split(key).join('[redacted]');
    const excerpt = findIntegrityViolation([result(`${path}:1:KEY=${key}`)], [repo, root], [ownProfile], clean)!;
    expect(excerpt).not.toContain('sk-ant');
    expect(excerpt).toContain('KEY=[redac');
  });
});
