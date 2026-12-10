import {
  ScorerDefinitionSchema,
  type HermesEvent,
  type ScorerDefinitionInput,
  type ScorerOf,
  type ScorerType,
} from '@evals/shared';
import type { TrialOutcome } from '../../src/scoring/types.js';

export function outcome(partial: Partial<TrialOutcome> = {}): TrialOutcome {
  return {
    prompt: 'task prompt',
    finalText: '',
    events: [],
    workspaceDir: '/nonexistent',
    fixtures: [],
    usage: { tokens: { input: 0, output: 0 }, durationMs: 0 },
    ...partial,
  };
}

export function toolUse(name: string, input: unknown = {}): HermesEvent {
  return { type: 'tool_use', name, tool_call_id: `call-${name}`, input, timestamp: 0 };
}

/** Parse a scorer definition the way YAML input will be parsed (defaults applied). */
export function scorer<T extends ScorerType>(input: ScorerDefinitionInput & { type: T }): ScorerOf<T> {
  return ScorerDefinitionSchema.parse(input) as ScorerOf<T>;
}
