import { readFile } from 'node:fs/promises';
import type { ScorerOf } from '@evals/shared';
import { check, preview, type ScoreCheck, type TrialOutcome } from '../types.js';
import { MAX_WORKSPACE_FILE_BYTES, resolveWorkspaceFile } from './workspace-file.js';

export async function scoreFile(def: ScorerOf<'file'>, outcome: TrialOutcome): Promise<ScoreCheck> {
  const file = await resolveWorkspaceFile(outcome.workspaceDir, def.path);
  if (!file.ok) return check(false, file.reason);
  if (def.equals === undefined && def.matches === undefined) {
    return check(true, `${def.path} exists.`);
  }
  if (file.size > MAX_WORKSPACE_FILE_BYTES) return check(false, `${def.path} is larger than 1 MB; not compared.`);

  const raw = await readFile(file.target, 'utf8');
  const content = def.trim ? raw.trim() : raw;
  if (def.equals !== undefined) {
    const expected = def.trim ? def.equals.trim() : def.equals;
    if (content !== expected) {
      return check(false, `${def.path} does not equal the expected text; it contains "${preview(content)}".`);
    }
  }
  if (def.matches !== undefined && !new RegExp(def.matches).test(content)) {
    return check(false, `${def.path} does not match /${def.matches}/.`);
  }
  return check(true, `${def.path} has the expected content.`);
}
