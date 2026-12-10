import type { HermesEvent } from '@evals/shared';

const EXCERPT_CHARS = 160;

/**
 * Looks for signs that the agent reached the evaluation's own files — the repository with the
 * task definitions (and their expected answers), or other trials' Hermes profiles. Tool inputs
 * and tool outputs are both checked, so a search that *lists* such files counts too.
 *
 * Returns a short excerpt naming the path, or null when the trial is clean. Detection, not
 * prevention: there is no OS sandbox (see D13), so this keeps a leak from silently counting.
 */
export function findIntegrityViolation(
  events: HermesEvent[],
  protectedRoots: string[],
  allowedPrefixes: string[],
): string | null {
  for (const event of events) {
    const text =
      event.type === 'tool_use'
        ? JSON.stringify(event.input ?? '')
        : event.type === 'tool_result'
          ? event.output
          : null;
    if (!text) continue;
    for (const root of protectedRoots) {
      let index = text.indexOf(root);
      while (index !== -1) {
        const rest = text.slice(index);
        if (!allowedPrefixes.some((allowed) => startsWithPath(rest, allowed))) {
          const tool = 'name' in event ? event.name : event.type;
          return `${tool}: ${rest.slice(0, EXCERPT_CHARS)}`;
        }
        index = text.indexOf(root, index + 1);
      }
    }
  }
  return null;
}

/**
 * `rest` starts with the path `allowed` itself, not with a longer name that merely shares its
 * prefix: `profiles/s-x-c0-r1` allows `.../s-x-c0-r1/memory` but not `.../s-x-c0-r10/memory`.
 */
function startsWithPath(rest: string, allowed: string): boolean {
  return rest.startsWith(allowed) && !/[\w.-]/.test(rest.charAt(allowed.length));
}
