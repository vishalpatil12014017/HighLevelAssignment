import type { ScorerDefinitionInput, ScorerType } from '@evals/shared';

/** One scorer card in the task form. Every field is kept, so switching type loses nothing. */
export interface ScorerDraft {
  type: ScorerType;
  name: string;
  required: boolean;
  // exact
  expected: string;
  caseSensitive: boolean;
  // regex
  pattern: string;
  flags: string;
  // tool_call
  tool: string;
  min: string;
  max: string;
  // file
  path: string;
  fileCheck: 'exists' | 'equals' | 'matches';
  fileText: string;
  // command
  run: string;
  expectExitCode: string;
  commandTimeoutSec: string;
  // llm_judge
  rubric: string;
  passThreshold: string;
  includeToolCalls: boolean;
  referenceFiles: string[];
  // budget (empty = no limit)
  maxTokens: string;
  /** Seconds in the form; sent as maxDurationMs. */
  maxSeconds: string;
  maxToolCalls: string;
}

export const SCORER_HELP: Record<ScorerType, string> = {
  exact: "The agent's final answer equals the expected text.",
  regex: "The agent's final answer matches a regular expression.",
  tool_call: 'The agent called a tool between min and max times (max 0 forbids it).',
  file: 'A file exists in the workspace after the run, and optionally equals or matches given text.',
  command: 'A shell command run in the workspace after the run exits with the expected code (e.g. tests).',
  llm_judge: 'A judge model grades the final answer against a rubric (score 0–1, passes at the threshold).',
  budget:
    'The trial stayed within limits on tokens processed, time and tool calls. Passes only if every limit is kept; the score gives partial credit. No result scores 0.',
};

export function newScorerDraft(type: ScorerType = 'exact'): ScorerDraft {
  return {
    type,
    name: '',
    required: true,
    expected: '',
    caseSensitive: false,
    pattern: '',
    flags: '',
    tool: '',
    min: '',
    max: '',
    path: '',
    fileCheck: 'exists',
    fileText: '',
    run: '',
    expectExitCode: '0',
    commandTimeoutSec: '60',
    rubric: '',
    passThreshold: '0.7',
    includeToolCalls: false,
    referenceFiles: [],
    maxTokens: '',
    maxSeconds: '',
    maxToolCalls: '',
  };
}

/** Number inputs may hand back a string or a number; empty means "not set". */
const num = (value: string | number): number | undefined => (String(value).trim() === '' ? undefined : Number(value));

/** The scorer definition sent to the API. The backend validates it against the same schema as YAML files. */
export function toScorer(d: ScorerDraft): ScorerDefinitionInput {
  const common = { required: d.required, ...(d.name.trim() ? { name: d.name.trim() } : {}) };
  switch (d.type) {
    case 'exact':
      return { ...common, type: 'exact', expected: d.expected, caseSensitive: d.caseSensitive };
    case 'regex':
      return { ...common, type: 'regex', pattern: d.pattern, ...(d.flags ? { flags: d.flags } : {}) };
    case 'tool_call':
      return {
        ...common,
        type: 'tool_call',
        tool: d.tool.trim(),
        ...(num(d.min) !== undefined ? { min: num(d.min) } : {}),
        ...(num(d.max) !== undefined ? { max: num(d.max) } : {}),
      };
    case 'file':
      return {
        ...common,
        type: 'file',
        path: d.path.trim(),
        ...(d.fileCheck === 'equals' ? { equals: d.fileText } : {}),
        ...(d.fileCheck === 'matches' ? { matches: d.fileText } : {}),
      };
    case 'command':
      return {
        ...common,
        type: 'command',
        run: d.run,
        expectExitCode: num(d.expectExitCode) ?? 0,
        timeoutSec: num(d.commandTimeoutSec) ?? 60,
      };
    case 'llm_judge':
      return {
        ...common,
        type: 'llm_judge',
        rubric: d.rubric,
        passThreshold: num(d.passThreshold) ?? 0.7,
        includeToolCalls: d.includeToolCalls,
        referenceFiles: d.referenceFiles,
      };
    case 'budget': {
      const tokens = num(d.maxTokens);
      const secs = num(d.maxSeconds);
      const calls = num(d.maxToolCalls);
      return {
        ...common,
        type: 'budget',
        ...(tokens !== undefined ? { maxTokens: tokens } : {}),
        // Rounded up: a tiny positive limit becomes 1 ms rather than an invalid 0, and never gets tighter.
        ...(secs !== undefined ? { maxDurationMs: Math.ceil(secs * 1000) } : {}),
        ...(calls !== undefined ? { maxToolCalls: calls } : {}),
      };
    }
  }
}

/** "a, b , ,c" -> ["a", "b", "c"] */
export function splitList(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
