import {
  Ban,
  CircleCheck,
  CircleHelp,
  CircleX,
  Clock,
  LoaderCircle,
  Minus,
  ShieldX,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Circle,
} from '@lucide/vue';
import type { Component } from 'vue';

export interface StatusLook {
  label: string;
  icon: Component;
  /** CSS color for the icon only; text stays in the normal text color. */
  color: string;
  spin?: boolean;
}

const muted = 'var(--color-muted-foreground)';

/** Trial and run statuses: always an icon *and* a word, never color alone. */
export const STATUS: Record<string, StatusLook> = {
  queued: { label: 'Queued', icon: Circle, color: muted },
  running: { label: 'Running', icon: LoaderCircle, color: 'var(--series-1)', spin: true },
  passed: { label: 'Passed', icon: CircleCheck, color: 'var(--status-good)' },
  failed: { label: 'Failed', icon: CircleX, color: 'var(--status-critical)' },
  error: { label: 'Error', icon: TriangleAlert, color: 'var(--status-serious)' },
  timeout: { label: 'Timeout', icon: Clock, color: 'var(--status-warning)' },
  // The agent reached the evaluation's own files (e.g. a task's expected answer): excluded from results.
  invalid: { label: 'Invalid', icon: ShieldX, color: 'var(--status-serious)' },
  cancelled: { label: 'Cancelled', icon: Ban, color: muted },
  completed: { label: 'Completed', icon: CircleCheck, color: 'var(--status-good)' },
};

export function statusLook(status: string): StatusLook {
  return STATUS[status] ?? { label: status, icon: CircleHelp, color: muted };
}

export const VERDICT: Record<string, StatusLook> = {
  better: { label: 'Better', icon: TrendingUp, color: 'var(--status-good)' },
  worse: { label: 'Worse', icon: TrendingDown, color: 'var(--status-critical)' },
  no_significant_difference: { label: 'No significant difference', icon: Minus, color: muted },
  insufficient_data: { label: 'Not enough data', icon: CircleHelp, color: muted },
  // Cross-run regression gate (a later run of the same experiment against an earlier one).
  regressed: { label: 'Regressed', icon: TrendingDown, color: 'var(--status-critical)' },
  improved: { label: 'Improved', icon: TrendingUp, color: 'var(--status-good)' },
  no_significant_change: { label: 'No significant change', icon: Minus, color: muted },
};

/** Series color for a config by its position (A = 1, B = 2, ...). Follows the entity, never its rank. */
export function seriesColor(index: number): string {
  return `var(--series-${(index % 4) + 1})`;
}
