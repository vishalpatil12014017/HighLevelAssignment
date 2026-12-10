/**
 * Reads the optional cost-cap field: empty means no cap. The server checks it again; this only
 * gives the message before the request is sent.
 */
export function parseCapInput(text: string): { ok: true; maxCostUsd?: number } | { ok: false; message: string } {
  const trimmed = text.trim();
  if (trimmed === '') return { ok: true };
  const digits = /^\$?\s*(\d+(?:\.\d*)?|\.\d+)$/.exec(trimmed)?.[1];
  const value = Number(digits);
  return digits !== undefined && Number.isFinite(value) && value > 0
    ? { ok: true, maxCostUsd: value }
    : { ok: false, message: 'Enter an amount in US dollars above 0, or leave it empty for no cap.' };
}

// Classes for native form controls, matching the shadcn-vue Input.
export const selectClass =
  'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';

export const textareaClass =
  'min-h-24 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30';

/** Hermes toolsets a configuration can enable (see `hermes chat --list-toolsets`). */
export const TOOLSETS = [
  { name: 'file', description: 'read, write, patch and search files' },
  { name: 'terminal', description: 'run shell commands' },
  { name: 'memory', description: 'persistent memory across sessions' },
  { name: 'web', description: 'web search and page extraction' },
  { name: 'search', description: 'web search only' },
  { name: 'browser', description: 'drive a real browser' },
  { name: 'todo', description: 'plan multi-step work' },
  { name: 'skills', description: 'list and read skills' },
  { name: 'session_search', description: 'search past conversations' },
] as const;

export const REASONING_LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
