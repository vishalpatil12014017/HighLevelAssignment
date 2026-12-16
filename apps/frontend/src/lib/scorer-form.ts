import { SCORER_TYPES, type ScorerDefinitionInput, type ScorerType } from '@evals/shared';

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
  /**
   * Fields of a loaded scorer (JSON or AI draft) that the form does not show, e.g. `trim` or
   * `inputMatches`. They are sent back unchanged while the scorer keeps the type they came with.
   */
  extra: Record<string, unknown>;
  extraType: ScorerType | null;
}

export const SCORER_HELP: Record<ScorerType, string> = {
  exact: "The agent's final answer equals the expected text.",
  regex: "The agent's final answer matches a regular expression.",
  tool_call: 'The agent called a tool between min and max times (max 0 forbids it).',
  file: 'A file exists in the workspace after the run, and optionally equals or matches given text.',
  command: 'A shell command run in the workspace after the run exits with the expected code (e.g. tests).',
  llm_judge: 'A judge model grades the final answer against a rubric (score 0–1, passes at the threshold).',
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
    extra: {},
    extraType: null,
  };
}

/** Fields the form edits; anything else in a loaded scorer is kept in `extra`. */
const FORM_FIELDS = new Set([
  'type',
  'name',
  'required',
  'expected',
  'caseSensitive',
  'pattern',
  'flags',
  'tool',
  'min',
  'max',
  'path',
  'equals',
  'matches',
  'run',
  'expectExitCode',
  'timeoutSec',
  'rubric',
  'passThreshold',
  'includeToolCalls',
  'referenceFiles',
]);

const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));

/**
 * The form card for a scorer definition, the inverse of `toScorer`. Lenient on purpose: it loads
 * whatever it can from pasted JSON or an AI draft, and validation happens when the task is saved.
 */
export function fromScorer(input: Record<string, unknown>): ScorerDraft {
  const type = (SCORER_TYPES as readonly unknown[]).includes(input.type) ? (input.type as ScorerType) : 'exact';
  const d = newScorerDraft(type);
  d.name = text(input.name);
  d.required = input.required !== false;
  d.expected = text(input.expected);
  d.caseSensitive = input.caseSensitive === true;
  d.pattern = text(input.pattern);
  d.flags = text(input.flags);
  d.tool = text(input.tool);
  d.min = text(input.min);
  d.max = text(input.max);
  d.path = text(input.path);
  // The form shows one file check; with both set, `equals` is shown and `matches` kept as extra.
  const extra = Object.fromEntries(Object.entries(input).filter(([k]) => !FORM_FIELDS.has(k)));
  if (typeof input.equals === 'string') {
    d.fileCheck = 'equals';
    d.fileText = input.equals;
    if (typeof input.matches === 'string') extra.matches = input.matches;
  } else if (typeof input.matches === 'string') {
    d.fileCheck = 'matches';
    d.fileText = input.matches;
  }
  d.run = text(input.run);
  if (input.expectExitCode !== undefined) d.expectExitCode = text(input.expectExitCode);
  if (input.timeoutSec !== undefined) d.commandTimeoutSec = text(input.timeoutSec);
  d.rubric = text(input.rubric);
  if (input.passThreshold !== undefined) d.passThreshold = text(input.passThreshold);
  d.includeToolCalls = input.includeToolCalls === true;
  d.referenceFiles = Array.isArray(input.referenceFiles) ? input.referenceFiles.map(String) : [];
  d.extra = extra;
  d.extraType = Object.keys(extra).length ? type : null;
  return d;
}

/** Number inputs may hand back a string or a number; empty means "not set". */
const num = (value: string | number): number | undefined => (String(value).trim() === '' ? undefined : Number(value));

/** The scorer definition sent to the API. The backend validates it against the same schema as YAML files. */
export function toScorer(d: ScorerDraft): ScorerDefinitionInput {
  // Hidden fields only make sense for the type they were loaded with. A file scorer's second
  // condition (`matches` next to `equals`) only stays while the check is still "equals".
  const kept = d.extraType === d.type ? d.extra : {};
  const extra =
    d.type === 'file' && d.fileCheck !== 'equals'
      ? Object.fromEntries(Object.entries(kept).filter(([k]) => k !== 'matches'))
      : kept;
  const common = { ...extra, required: d.required, ...(d.name.trim() ? { name: d.name.trim() } : {}) };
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
  }
}

/** "a, b , ,c" -> ["a", "b", "c"] */
export function splitList(text: string): string[] {
  return text
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
