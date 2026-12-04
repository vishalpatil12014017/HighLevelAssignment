import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { SnapshotConfig } from '@evals/shared';

/** Hermes config for one trial profile. JSON is valid YAML, so no YAML library is needed. */
export function profileConfig(config: SnapshotConfig, timeoutSec: number): Record<string, unknown> {
  const agent: Record<string, unknown> = { run_budget_seconds: timeoutSec };
  if (config.settings.maxTurns !== undefined) agent.max_turns = config.settings.maxTurns;
  if (config.settings.reasoning !== undefined) agent.reasoning_effort = config.settings.reasoning;
  return {
    model: { provider: config.provider, default: config.model },
    auth: { adopt_external_logins: false },
    memory: { memory_enabled: config.memoryEnabled, user_profile_enabled: config.memoryEnabled },
    agent,
    telemetry: { shared_metrics: { enabled: false, send: false } },
    updates: { check: false },
  };
}

/** Writes (or refreshes) a profile: its config, the one API key it needs, and its custom skills. */
export async function writeProfile(
  dir: string,
  config: SnapshotConfig,
  timeoutSec: number,
  keyLine: string,
  skillsDir: string,
): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'config.yaml'), `${JSON.stringify(profileConfig(config, timeoutSec), null, 2)}\n`);
  await writeFile(path.join(dir, '.env'), `${keyLine}\n`, { mode: 0o600 });
  for (const skill of config.skills) {
    const target = path.join(dir, 'skills', skill);
    if (await exists(target)) continue;
    await cp(path.join(skillsDir, skill), target, { recursive: true });
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}
