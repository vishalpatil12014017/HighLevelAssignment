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
  // json
  /** Workspace file to read; empty = the final answer. */
  jsonFile: string;
  /** "user.name, items.0.id" */
  jsonRequiredKeys: string;
  /** "user.age: number, tags: array" */
  jsonTypes: string;
  /** A JSON object: dot path -> expected value. */
  jsonEquals: string;
}

export const SCORER_HELP: Record<ScorerType, string> = {
  exact: "The agent's final answer equals the expected text.",
  regex: "The agent's final answer matches a regular expression.",
  tool_call: 'The agent called a tool between min and max times (max 0 forbids it).',
  file: 'A file exists in the workspace after the run, and optionally equals or matches given text.',
  command: 'A shell command run in the workspace after the run exits with the expected code (e.g. tests).',
  llm_judge: 'A judge model grades the final answer against a rubric (score 0–1, passes at the threshold).',
  json: 'The final answer (or a workspace file) is valid JSON with the given keys, types and values. Passes only if every check passes; the score gives partial credit.',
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
    jsonFile: '',
    jsonRequiredKeys: '',
    jsonTypes: '',
    jsonEquals: '',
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
    case 'json': {
      const requiredKeys = splitList(d.jsonRequiredKeys);
      const types = Object.fromEntries(
        // "user.age" with no ": type" becomes an empty type, which the schema rejects, instead of vanishing.
        splitList(d.jsonTypes).map((pair) => {
          const colon = pair.indexOf(':');
          return colon === -1 ? [pair, ''] : [pair.slice(0, colon).trim(), pair.slice(colon + 1).trim()];
        }),
      );
      return {
        ...common,
        type: 'json',
        ...(d.jsonFile.trim() ? { path: d.jsonFile.trim() } : {}),
        ...(requiredKeys.length ? { requiredKeys } : {}),
        ...(Object.keys(types).length ? { types: types as Record<string, never> } : {}),
        ...(d.jsonEquals.trim() ? { equals: parseJson(d.jsonEquals) as Record<string, unknown> } : {}),
      };
    }
  }
}

/** Parsed JSON, or the text itself when it does not parse, so the API reports the problem. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** "a, b , ,c" -> ["a", "b", "c"] */
export function splitList(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
