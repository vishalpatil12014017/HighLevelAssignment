import type { FixtureFile, HermesEvent } from '@evals/shared';
import type { ProviderName } from '../providers/providers.js';

/** What a finished trial left behind: everything a scorer may look at. */
export interface TrialOutcome {
  /** The task prompt (the judge needs it for context). */
  prompt: string;
  /** Final answer from the `result` event; '' when there is none. */
  finalText: string;
  /** All Hermes events of the trial, in order. */
  events: HermesEvent[];
  /** Absolute path of the trial workspace. */
  workspaceDir: string;
  /** The task's fixture files as defined (not as the agent may have left them). */
  fixtures: FixtureFile[];
  /** What the trial used; the same numbers that are stored on the trial. */
  usage: TrialUsage;
}

export interface TrialUsage {
  /** Input (cached included) and output tokens; null when the agent reported no result (crash, timeout). */
  tokens: { input: number; output: number } | null;
  /** The agent's reported run time, or wall-clock time since the trial started when it reported none. */
  durationMs: number;
}

export interface ScoringContext {
  judge: { provider: ProviderName; model: string };
}

/** One scorer's verdict, before its name and `required` flag are attached. */
export interface ScoreCheck {
  passed: boolean;
  value: number;
  reason: string;
  details?: Record<string, unknown>;
}

export function check(passed: boolean, reason: string, details?: Record<string, unknown>): ScoreCheck {
  return { passed, value: passed ? 1 : 0, reason, ...(details ? { details } : {}) };
}

/** Short single-line preview of text for reasons shown in the UI. */
export function preview(text: string, max = 200): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}
