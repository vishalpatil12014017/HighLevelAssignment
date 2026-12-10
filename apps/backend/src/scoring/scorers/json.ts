import { isDeepStrictEqual } from 'node:util';
import type { ScorerOf } from '@evals/shared';
import { preview, type ScoreCheck, type TrialOutcome } from '../types.js';
import { readWorkspaceFile } from './workspace-file.js';

/**
 * The final answer (or a workspace file) parses as JSON and has the required keys, types and values.
 * Partial credit: value = checks passed / checks run, so "3 of 4 fields right" scores 0.75.
 */
export async function scoreJson(def: ScorerOf<'json'>, outcome: TrialOutcome): Promise<ScoreCheck> {
  const source = def.path ?? 'the final answer';
  let text = outcome.finalText;
  if (def.path) {
    const file = await readWorkspaceFile(outcome.workspaceDir, def.path);
    if (!file.ok) return { passed: false, value: 0, reason: file.reason };
    text = file.content;
  }

  let data: unknown;
  try {
    data = JSON.parse(stripCodeFence(text));
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return { passed: false, value: 0, reason: `${source} is not valid JSON (${why}): "${preview(text, 120)}".` };
  }

  const failures: string[] = [];
  let checks = 0;
  for (const key of def.requiredKeys) {
    checks++;
    if (!lookup(data, key).found) failures.push(`missing ${key}`);
  }
  for (const [key, type] of Object.entries(def.types)) {
    checks++;
    const at = lookup(data, key);
    if (!at.found) failures.push(`missing ${key} (expected ${type})`);
    else if (jsonType(at.value) !== type) failures.push(`${key} is ${jsonType(at.value)}, expected ${type}`);
  }
  for (const [key, expected] of Object.entries(def.equals)) {
    checks++;
    const at = lookup(data, key);
    if (!at.found) failures.push(`missing ${key}`);
    else if (!isDeepStrictEqual(at.value, expected)) {
      failures.push(
        `${key} is ${preview(JSON.stringify(at.value), 60)}, expected ${preview(JSON.stringify(expected), 60)}`,
      );
    }
  }

  if (checks === 0) return { passed: true, value: 1, reason: `${source} is valid JSON.` };
  const passedChecks = checks - failures.length;
  return {
    passed: failures.length === 0,
    value: passedChecks / checks,
    reason:
      failures.length === 0
        ? `${source} is valid JSON and all ${checks} check(s) pass.`
        : `${source}: ${passedChecks} of ${checks} check(s) pass; ${failures.join('; ')}.`,
    details: { checks, failures },
  };
}

/**
 * Models often wrap JSON in a markdown fence (```json ... ```); accept exactly one around the whole answer.
 * Plain string checks, not a regex: the answer is agent-controlled and unbounded, and a regex with
 * overlapping whitespace groups backtracks cubically on "```" followed by thousands of blank lines.
 */
export function stripCodeFence(text: string): string {
  const t = text.trim();
  if (!t.startsWith('```') || !t.endsWith('```')) return t;
  const open = t.indexOf('\n');
  const close = t.lastIndexOf('\n');
  if (open === -1 || close < open) return t;
  // Opening line: ``` plus an optional language tag; closing line: ``` alone.
  if (!/^[a-zA-Z]*$/.test(t.slice(3, open).trim()) || t.slice(close + 1).trim() !== '```') return t;
  return t.slice(open + 1, close).trim();
}

/** Follows a dot path through objects and arrays; own properties only, so nothing is read from prototypes. */
export function lookup(data: unknown, dotPath: string): { found: boolean; value?: unknown } {
  let current: unknown = data;
  for (const key of dotPath.split('.')) {
    if (Array.isArray(current) && /^(0|[1-9]\d*)$/.test(key) && Number(key) < current.length) {
      current = current[Number(key)];
    } else if (
      current !== null &&
      typeof current === 'object' &&
      !Array.isArray(current) &&
      Object.hasOwn(current, key)
    ) {
      current = (current as Record<string, unknown>)[key];
    } else {
      return { found: false };
    }
  }
  return { found: true, value: current };
}

export function jsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
