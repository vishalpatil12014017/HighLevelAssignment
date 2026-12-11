import type { AppConfig } from '../config/app-config.js';
import { PROVIDER_NAMES } from '../providers/providers.js';

/** Configured keys shorter than this are not matched by value (a placeholder like "not-needed" would mangle text). */
const MIN_EXACT_KEY_CHARS = 8;
const REDACTED = '[redacted]';

/**
 * Key shapes that are not in this app's config (another provider's key, a rotated key).
 * Order matters: "Bearer <token>" first, so the header pattern below leaves the word Bearer alone.
 */
const PATTERNS: Array<[RegExp, string]> = [
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1${REDACTED}`],
  [/\b(sk-)[A-Za-z0-9_-]{16,}/g, `$1${REDACTED}`],
  [
    /\b(api[_-]?key|x-api-key|authorization|access[_-]?token|token|secret|password)(["']?\s*[:=]\s*["']?)(?!\[redacted\]|Bearer\b)[^\s"',;]+/gi,
    `$1$2${REDACTED}`,
  ],
  [/(\/\/)[^\s/:@]+:[^\s/@]+@/g, `$1${REDACTED}@`],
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
 * value, and common key shapes by pattern. Applied to stderr and to the trial's error message.
 */
export function redactorFor(config: AppConfig): (text: string) => string {
  const values = PROVIDER_NAMES.map((p) => config.apiKey(p))
    .filter((v): v is string => !!v && v.length >= MIN_EXACT_KEY_CHARS)
    .sort((a, b) => b.length - a.length);
  return (text) => {
    let out = values.reduce((acc, v) => acc.split(v).join(REDACTED), text);
    for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
    return out;
  };
}
