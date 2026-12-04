import { homedir } from 'node:os';

/**
 * Replaces the user's home folder with "~" in a message, e.g. "/Users/ana/.agent-evals" ->
 * "~/.agent-evals", so results can be shared (screenshots, reports) without the account name.
 */
export function withHomeAsTilde<T extends string | null | undefined>(text: T, home: string = homedir()): T {
  if (!text || !home || home === '/') return text;
  return text.split(home).join('~') as T;
}
