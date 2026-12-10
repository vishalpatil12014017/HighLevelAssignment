import type { RunSnapshot } from '@evals/shared';
import type { TrialJob } from './trial-executor.js';

export interface TrialRow {
  id: string;
  taskId: string;
  agentConfigId: string;
  repetition: number;
}

export interface Lane {
  jobs: TrialJob[];
  /** Profile shared by every job in the lane (sequence scope), deleted after the lane. */
  sharedProfile: string | null;
}

/**
 * Lanes run in parallel; the trials inside one lane run in order.
 * - 'trial' scope: one lane per trial, each with its own fresh profile.
 * - 'sequence' scope: one lane per config × repetition; its tasks run in suite order and share
 *   one profile, so memory can carry over from task to task.
 * Lanes are interleaved by repetition, task and config so all configs progress at the same pace.
 */
export function buildLanes(runId: string, snapshot: RunSnapshot, trials: TrialRow[]): Lane[] {
  const tasks = new Map(snapshot.tasks.map((t) => [t.id, t]));
  const configIndex = new Map(snapshot.configs.map((c, i) => [c.id, i]));
  const jobs = trials
    .map((row) => {
      const task = tasks.get(row.taskId);
      const index = configIndex.get(row.agentConfigId);
      const config = index === undefined ? undefined : snapshot.configs[index];
      if (!task || !config || index === undefined) {
        throw new Error(`Trial ${row.id} refers to a task or config missing from the run snapshot`);
      }
      return { row, task, config, index };
    })
    .sort((a, b) => a.row.repetition - b.row.repetition || a.task.position - b.task.position || a.index - b.index);

  if (snapshot.experiment.profileScope === 'trial') {
    return jobs.map(({ row, task, config }) => ({
      sharedProfile: null,
      jobs: [
        {
          runId,
          trialId: row.id,
          task,
          config,
          repetition: row.repetition,
          profileName: `t-${row.id}`,
          ownsProfile: true,
        },
      ],
    }));
  }

  const lanes = new Map<string, Lane>();
  for (const { row, task, config, index } of jobs) {
    const profileName = `s-${runId}-c${index}-r${row.repetition}`;
    const lane = lanes.get(profileName) ?? { sharedProfile: profileName, jobs: [] };
    lane.jobs.push({
      runId,
      trialId: row.id,
      task,
      config,
      repetition: row.repetition,
      profileName,
      ownsProfile: false,
    });
    lanes.set(profileName, lane);
  }
  return [...lanes.values()];
}

/**
 * Runs `worker` over `items` with at most `size` running at once. If one fails, no further item
 * starts, and the first error is thrown only once the items already running have finished, so
 * the caller never cleans up under a trial that is still running.
 */
export async function runPool<T>(items: T[], size: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const failure: { error?: unknown; failed: boolean } = { failed: false };
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (!failure.failed && next < items.length) {
      const item = items[next++] as T;
      try {
        await worker(item);
      } catch (error) {
        if (!failure.failed) Object.assign(failure, { failed: true, error });
      }
    }
  });
  await Promise.all(workers);
  if (failure.failed) throw failure.error;
}
