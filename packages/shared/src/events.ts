import { z } from 'zod';

export const TokenUsageSchema = z.object({
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  total: z.number().int().nonnegative().optional(),
  cache_read: z.number().int().nonnegative().default(0),
  cache_write: z.number().int().nonnegative().default(0),
});

/** Events printed by `hermes chat --format stream-json` (verified in the Step 1 spike). */
export const HermesEventSchema = z.discriminatedUnion('type', [
  z.looseObject({
    type: z.literal('system'),
    subtype: z.string().optional(),
    model: z.string().optional(),
    timestamp: z.number(),
  }),
  z.looseObject({ type: z.literal('text'), text: z.string(), timestamp: z.number() }),
  z.looseObject({
    type: z.literal('tool_use'),
    name: z.string(),
    tool_call_id: z.string(),
    input: z.unknown(),
    timestamp: z.number(),
  }),
  z.looseObject({
    type: z.literal('tool_result'),
    name: z.string(),
    tool_call_id: z.string(),
    output: z.string(),
    timestamp: z.number(),
  }),
  z.looseObject({
    type: z.literal('result'),
    session_id: z.string(),
    exit_code: z.number().int(),
    text: z.string(),
    tokens: TokenUsageSchema,
    duration_ms: z.number(),
    error: z.string().optional(),
    timestamp: z.number(),
  }),
]);

export type HermesEvent = z.output<typeof HermesEventSchema>;
export type HermesEventOf<T extends HermesEvent['type']> = Extract<HermesEvent, { type: T }>;

/**
 * Every `TrialEvent.type` the runner stores: the Hermes stdout events, `stderr` (Hermes' standard
 * error, capped and redacted) and `unknown` (a stdout line that is not a known event). Stderr is
 * never a `HermesEvent`, so it never reaches scoring, the integrity check or the judge.
 */
export const STORED_EVENT_TYPES = ['system', 'text', 'tool_use', 'tool_result', 'result', 'stderr', 'unknown'] as const;
export type StoredEventType = (typeof STORED_EVENT_TYPES)[number];

/** Payload of a `stderr` row. `dropped` is set only on the last row, when the per-trial cap was reached. */
export interface StderrPayload {
  text: string;
  dropped?: number;
}
