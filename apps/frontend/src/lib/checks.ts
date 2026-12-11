/** How a check is shown: a judge skipped because a required check failed was not run, not failed. */
export type CheckState = 'passed' | 'failed' | 'not_run';

export function checkState(score: { passed: boolean; details?: Record<string, unknown> | null }): CheckState {
  if (score.details?.skipped === true) return 'not_run';
  return score.passed ? 'passed' : 'failed';
}
