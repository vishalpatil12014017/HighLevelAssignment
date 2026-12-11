import type { AppConfig } from '../config/app-config.js';
import { PROVIDER_NAMES } from '../providers/providers.js';

/** Configured keys shorter than this are not matched by value (a placeholder like "not-needed" would mangle text). */
const MIN_EXACT_KEY_CHARS = 8;
const REDACTED = '[redacted]';

/**
 * Key shapes that are not in this app's config (another provider's key, a rotated key).
 * Order matters: "Bearer <token>" first, so the patterns below leave the word Bearer alone.
 */
const PATTERNS: Array<[RegExp, string]> = [
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED}`],
  [/\b(sk-)[A-Za-z0-9_-]{16,}/g, `$1${REDACTED}`],
  // Authorization: <scheme> <credential>, keeping the scheme (Basic, token, Bearer).
  [
    /(authorization["']?\s*[:=]\s*["']?)(?!(?:(?:basic|token|bearer)\s+)?\[redacted\])((?:(?:basic|token|bearer)\s+)?)[^\s"',;]+/gi,
    `$1$2${REDACTED}`,
  ],
  // NAME=value and "name": "value" for key-like names, also inside longer names (GROQ_API_KEY, DB_PASSWORD).
  [
    /(?<![A-Za-z0-9])([A-Za-z0-9_-]*(?:api[_-]?key|access[_-]?token|token|secret|password|passwd)["']?\s*[:=]\s*["']?)(?!\[redacted\]|Bearer\b)[^\s"',;]+/gi,
    `$1${REDACTED}`,
  ],
  // ?key=... in URLs.
  [/([?&]key=)[^&\s"']+/gi, `$1${REDACTED}`],
  // user:password@ or token@ in URLs.
  [/(\/\/)[^\s/:@]+(?::[^\s/@]*)?@/g, `$1${REDACTED}@`],
];

// eslint-disable-next-line no-control-regex -- ANSI escape sequences: CSI, OSC (ended by BEL or ST), and two-byte escapes
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;
// eslint-disable-next-line no-control-regex -- C0 controls and DEL, except tab and newline
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;

/** Removes terminal colour codes and control characters (keeps tab and newline). */
export function stripControl(text: string): string {
  return text.replace(ANSI, '').replace(CONTROL, '');
}

/**
 * A function that masks secrets in text before it is stored: every configured provider key by
 * value, then (unless `patterns` is false) common key shapes. Stderr and trial errors get both;
 * the agent's own stored output gets the exact keys only, so its code and text are not rewritten.
 */
export function redactorFor(config: AppConfig, { patterns = true } = {}): (text: string) => string {
  const values = PROVIDER_NAMES.map((p) => config.apiKey(p))
    .filter((v): v is string => !!v && v.length >= MIN_EXACT_KEY_CHARS)
    .sort((a, b) => b.length - a.length);
  return (text) => {
    let out = values.reduce((acc, v) => acc.split(v).join(REDACTED), text);
    if (patterns) for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
    return out;
  };
}

/** Applies `redact` to every string inside a JSON value (an event payload, a scorer's details). */
export function redactDeep<T>(value: T, redact: (text: string) => string): T {
  if (typeof value === 'string') return redact(value) as T;
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v, redact)])) as T;
  }
  return value;
}
