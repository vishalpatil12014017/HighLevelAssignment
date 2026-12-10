import { z } from 'zod';

export const SCORER_TYPES = ['exact', 'regex', 'tool_call', 'file', 'command', 'llm_judge'] as const;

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
export const LlmJudgeScorerSchema = z.strictObject({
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
  /**
   * Independent judge calls per trial; the score is their median and the reason is the median
   * vote's. Odd, so the median is always a real vote and never an average across the threshold.
   */
  votes: z
    .number()
    .int()
    .min(1)
    .max(5)
    .refine((n) => n % 2 === 1, 'votes must be odd (1, 3 or 5)')
    .default(1),
});

export const ScorerDefinitionSchema = z.discriminatedUnion('type', [
  ExactScorerSchema,
  RegexScorerSchema,
  ToolCallScorerSchema,
  FileScorerSchema,
  CommandScorerSchema,
  LlmJudgeScorerSchema,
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
