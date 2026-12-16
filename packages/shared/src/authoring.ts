import { z } from 'zod';
import type { TaskFileSchema } from './catalog.js';

/** Limits on AI task drafts: the request message and the starting files a draft may contain. */
export const DRAFT_LIMITS = {
  messageChars: 8000,
  fixtures: 5,
  /** Characters per drafted starting file. */
  fixtureChars: 20_000,
} as const;

/** Body of POST /api/tasks/draft: a plain-language description and the model that drafts the task. */
export const DraftTaskRequestSchema = z.strictObject({
  message: z.string().trim().min(1, 'describe the task').max(DRAFT_LIMITS.messageChars),
  provider: z.string().min(1),
  model: z.string().trim().min(1).max(200),
});

export type DraftTaskRequest = z.input<typeof DraftTaskRequestSchema>;

/**
 * A drafted task, in the shape of POST /api/tasks's `task` and `fixtures`. It is a suggestion:
 * when `problems` is not empty, parts of it do not pass validation yet and must be fixed in the form.
 */
export interface TaskDraft {
  task: z.input<typeof TaskFileSchema>;
  fixtures: Array<{ path: string; content: string }>;
}

/** Response of POST /api/tasks/draft. Nothing is saved: the draft only fills the New task form. */
export interface TaskDraftResponse {
  draft: TaskDraft;
  /** What the model wants the author to check, e.g. assumptions behind an expected answer. */
  notes: string[];
  /** Validation problems still present after one repair attempt; empty when the draft is valid. */
  problems: string[];
  usage: { inputTokens: number; outputTokens: number; costUsd: number | null };
  /** The model that answered (may differ from the request after a provider-side fallback). */
  model: string;
}
