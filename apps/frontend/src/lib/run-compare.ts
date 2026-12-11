import type { RunSummary } from '@/api/types';

/** Runs that can serve as a baseline for `runId`: the experiment's other completed runs, newest first. */
export function baselineChoices(runs: RunSummary[], runId: string): RunSummary[] {
  return runs.filter((r) => r.id !== runId && r.status === 'completed');
}

/**
 * The default baseline for `runId`: the newest completed run that started before it (`runs` is
 * newest first, as the API returns it). Undefined for the oldest run, or when `runId` is unknown.
 */
export function defaultBaselineId(runs: RunSummary[], runId: string): string | undefined {
  const index = runs.findIndex((r) => r.id === runId);
  if (index < 0) return undefined;
  return runs.slice(index + 1).find((r) => r.status === 'completed')?.id;
}
