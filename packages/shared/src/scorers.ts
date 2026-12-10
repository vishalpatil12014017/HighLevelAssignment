import { z } from 'zod';

export const SCORER_TYPES = ['exact', 'regex', 'tool_call', 'file', 'command', 'llm_judge', 'json'] as const;

/** Fields every scorer has. */
const common = {
  /** Label shown in the UI; defaults to the scorer type. */
  name: z.string().min(1).optional(),
  /** A trial passes only if all of its required scorers pass. */
  required: z.boolean().default(true),
};

function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

const RegexPattern = z.string().min(1).refine(isValidRegex, 'invalid regular expression');

/** Flags without g/y, which make RegExp.test stateful. */
const RegexFlags = z
  .string()
  .regex(/^[imsu]*$/, 'allowed flags: i, m, s, u')
  .default('');

/** A relative path that cannot leave the trial workspace. */
export const WorkspacePath = z
  .string()
  .min(1)
  .refine(
    (p) => !/^([/\\]|[A-Za-z]:)/.test(p) && !p.split(/[/\\]/).includes('..'),
    'must be a relative path inside the workspace',
  );

/** Final answer equals the expected text. */
export const ExactScorerSchema = z.object({
  ...common,
  type: z.literal('exact'),
  expected: z.string(),
  caseSensitive: z.boolean().default(false),
  trim: z.boolean().default(true),
});

/** Final answer matches a regular expression. */
export const RegexScorerSchema = z.object({
  ...common,
  type: z.literal('regex'),
  pattern: RegexPattern,
  flags: RegexFlags,
});

/** A tool was called between min and max times (max: 0 forbids it). */
export const ToolCallScorerSchema = z
  .object({
    ...common,
    type: z.literal('tool_call'),
    tool: z.string().min(1),
    min: z.number().int().min(0).optional(),
    max: z.number().int().min(0).optional(),
    /** Input field name -> regex its value must match. */
    inputMatches: z.record(z.string(), RegexPattern).optional(),
  })
  .refine((d) => d.max === undefined || d.min === undefined || d.max >= d.min, {
    message: 'max must be >= min',
    path: ['max'],
  });

/** A workspace file exists, and optionally equals or matches given text. */
export const FileScorerSchema = z.object({
  ...common,
  type: z.literal('file'),
  path: WorkspacePath,
  equals: z.string().optional(),
  matches: RegexPattern.optional(),
  trim: z.boolean().default(true),
});

/** A shell command run in the workspace exits with the expected code. */
export const CommandScorerSchema = z.object({
  ...common,
  type: z.literal('command'),
  run: z.string().min(1),
  expectExitCode: z.number().int().default(0),
  timeoutSec: z.number().int().min(1).max(600).default(60),
});

/** A judge model grades the final answer against a rubric. */
export const LlmJudgeScorerSchema = z.object({
  ...common,
  type: z.literal('llm_judge'),
  rubric: z.string().min(1),
  passThreshold: z.number().min(0).max(1).default(0.7),
  includeToolCalls: z.boolean().default(false),
  /**
   * Task fixture files the judge receives as trusted reference material (e.g. the article a
   * summary must be faithful to). Taken from the task definition, never from the agent's
   * workspace, so the agent cannot change what the judge checks against.
   */
  referenceFiles: z.array(WorkspacePath).default([]),
});

export const JSON_VALUE_TYPES = ['string', 'number', 'boolean', 'object', 'array', 'null'] as const;

/**
 * Dot path into a JSON value: `user.name`, `items.0.id` (a number indexes an array).
 * Prototype keys are refused, so a path can never reach Object.prototype.
 */
const JsonPath = z
  .string()
  .min(1)
  .refine((p) => p.split('.').every((k) => k !== '' && !['__proto__', 'prototype', 'constructor'].includes(k)), {
    message: 'dot path like "a.b.0.c"; empty and prototype keys are not allowed',
  });

/**
 * A record keyed by dot paths. zod's record silently skips an own "__proto__" key (JSON.parse
 * creates one), which would make a check vanish instead of failing validation, so refuse it first.
 */
function jsonPathRecord<T extends z.ZodType>(value: T) {
  return z
    .unknown()
    .refine((v) => !(typeof v === 'object' && v !== null && Object.hasOwn(v, '__proto__')), {
      message: '"__proto__" is not allowed as a path',
    })
    .pipe(z.record(JsonPath, value));
}

/**
 * The final answer (or a workspace file) is valid JSON, and optionally has keys, types and values.
 * Partial credit: the value is the share of checks that pass (0 when the JSON does not parse);
 * it passes only when every check does. Strict: a misspelt option (e.g. `required_keys`) is an
 * error, not a scorer with no checks that passes any valid JSON.
 */
export const JsonScorerSchema = z.strictObject({
  ...common,
  type: z.literal('json'),
  /** Read this workspace file instead of the final answer. */
  path: WorkspacePath.optional(),
  /** Paths that must exist (any value, null included). */
  requiredKeys: z.array(JsonPath).default([]),
  /** Path -> JSON type the value must have. */
  types: jsonPathRecord(z.enum(JSON_VALUE_TYPES)).default({}),
  /** Path -> value it must deep-equal. */
  equals: jsonPathRecord(z.unknown()).default({}),
});

export const ScorerDefinitionSchema = z.discriminatedUnion('type', [
  ExactScorerSchema,
  RegexScorerSchema,
  ToolCallScorerSchema,
  FileScorerSchema,
  CommandScorerSchema,
  LlmJudgeScorerSchema,
  JsonScorerSchema,
]);

/** A task's scorers: at least one, and at least one of them required. */
export const ScorerListSchema = z
  .array(ScorerDefinitionSchema)
  .min(1)
  .refine((list) => list.some((s) => s.required), 'at least one scorer must be required');

export type ScorerDefinition = z.output<typeof ScorerDefinitionSchema>;
export type ScorerDefinitionInput = z.input<typeof ScorerDefinitionSchema>;
export type ScorerType = (typeof SCORER_TYPES)[number];
export type ScorerOf<T extends ScorerType> = Extract<ScorerDefinition, { type: T }>;
