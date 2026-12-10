import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

/** Files larger than this are not read by scorers. */
export const MAX_WORKSPACE_FILE_BYTES = 1_000_000;

export type WorkspaceFile = { ok: true; target: string; size: number } | { ok: false; reason: string };

/**
 * Finds a file the agent left in its workspace. realpath follows symlinks, so a link that points
 * outside the workspace (e.g. at the task's answer key) is refused rather than read.
 */
export async function resolveWorkspaceFile(workspaceDir: string, relPath: string): Promise<WorkspaceFile> {
  const root = await realpath(workspaceDir);
  let target: string;
  try {
    target = await realpath(path.join(root, relPath));
  } catch {
    return { ok: false, reason: `${relPath} does not exist.` };
  }
  if (target !== root && !target.startsWith(root + path.sep)) {
    return { ok: false, reason: `${relPath} points outside the workspace.` };
  }
  const info = await stat(target);
  if (!info.isFile()) return { ok: false, reason: `${relPath} is not a file.` };
  return { ok: true, target, size: info.size };
}

/** Reads a workspace file as text, within the same limits as above. */
export async function readWorkspaceFile(
  workspaceDir: string,
  relPath: string,
): Promise<{ ok: true; content: string } | { ok: false; reason: string }> {
  const file = await resolveWorkspaceFile(workspaceDir, relPath);
  if (!file.ok) return file;
  if (file.size > MAX_WORKSPACE_FILE_BYTES) return { ok: false, reason: `${relPath} is larger than 1 MB; not read.` };
  return { ok: true, content: await readFile(file.target, 'utf8') };
}
