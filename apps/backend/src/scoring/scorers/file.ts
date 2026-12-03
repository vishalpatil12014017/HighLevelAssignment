import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ScorerOf } from '@evals/shared';
import { check, preview, type ScoreCheck, type TrialOutcome } from '../types.js';

const MAX_BYTES = 1_000_000;

export async function scoreFile(def: ScorerOf<'file'>, outcome: TrialOutcome): Promise<ScoreCheck> {
  const root = await realpath(outcome.workspaceDir);
  let target: string;
  try {
    // realpath follows symlinks, so a link pointing outside the workspace is caught below.
    target = await realpath(path.join(root, def.path));
  } catch {
    return check(false, `${def.path} does not exist.`);
  }
  if (target !== root && !target.startsWith(root + path.sep)) {
    return check(false, `${def.path} points outside the workspace.`);
  }

  const info = await stat(target);
  if (!info.isFile()) return check(false, `${def.path} is not a file.`);
  if (def.equals === undefined && def.matches === undefined) {
    return check(true, `${def.path} exists.`);
  }
  if (info.size > MAX_BYTES) return check(false, `${def.path} is larger than 1 MB; not compared.`);

  const raw = await readFile(target, 'utf8');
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
