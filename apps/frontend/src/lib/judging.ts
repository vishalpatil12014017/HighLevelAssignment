import type { ScorerType } from '@evals/shared';

/** How a scorer type judges a task, in words a reader understands at a glance. */
export const JUDGE_LABELS: Record<ScorerType, { label: string; title: string }> = {
  exact: { label: 'exact match', title: 'The final answer must equal the expected text.' },
  regex: { label: 'regex', title: 'The final answer must match a regular expression.' },
  file: { label: 'file check', title: 'A file in the workspace must exist, or equal or match given text.' },
  command: { label: 'tests', title: 'A command (usually hidden tests) must succeed in the workspace.' },
  tool_call: { label: 'tool use', title: 'A tool must (or must not) have been called.' },
  llm_judge: { label: 'LLM judge', title: 'A judge model grades the answer against a rubric.' },
  json: { label: 'JSON check', title: 'The answer (or a file) must be JSON with the expected keys, types and values.' },
};

/** The distinct types of a task's required scorers, in order. */
export function judgedBy(scorers: Array<{ type: ScorerType; required?: boolean }>): ScorerType[] {
  return [...new Set(scorers.filter((s) => s.required !== false).map((s) => s.type))];
}
