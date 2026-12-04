import { HermesEventSchema, type HermesEvent } from '@evals/shared';

export type ParsedLine = { kind: 'event'; event: HermesEvent } | { kind: 'unknown'; raw: string };

const MAX_RAW_CHARS = 10_000;

/** Parses one stdout line. Anything that is not a known event is kept as `unknown`, never dropped. */
export function parseEventLine(line: string): ParsedLine | null {
  const text = line.trim();
  if (!text) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { kind: 'unknown', raw: text.slice(0, MAX_RAW_CHARS) };
  }
  const parsed = HermesEventSchema.safeParse(json);
  return parsed.success
    ? { kind: 'event', event: parsed.data }
    : { kind: 'unknown', raw: text.slice(0, MAX_RAW_CHARS) };
}
