import { stat } from 'node:fs/promises';
import { realOutAsync } from '../cpath';
import { homeLabel } from '@shared/files';
import { isCleanAbsPath, isGitDirName, splitPath, trimTrailingSep } from '@shared/paths';
import { candidateTries, relOf } from './files';
import { SINGLE_ROOT, type Scope } from '../window-scope';
import { MAX_PATH_BYTES } from './grants';

/**
 * Any file a terminal link names outside the project and Claude's temp folder opens read-only on ⌘-click:
 * the checks main makes at a ⌘-hover and again at the click. Async, so a network volume that no
 * longer answers can't freeze the main process. Only the one path asked for is resolved and stat'ed.
 */

/**
 * `~/…` under the home folder (the page sends the canonical form: `~/` on Windows too), the rest as written: the
 * clean-path check must still see a `..`.
 */
export function expandHome(p: string, home: string): string {
  return p.startsWith('~/') ? `${trimTrailingSep(home)}/${p.slice(2)}` : p;
}

/**
 * The real path and label of a regular file outside the project, or null: a clean absolute path (once `~` is
 * expanded) of at most 4096 bytes, no `.git` part as written or once links are followed, never a folder, socket or
 * FIFO (reading one would block). A file of the project (a link from outside into it: the project resolver never
 * touches a path written outside) is answered as the project's, `project: true`, to open with no grant.
 */
export async function checkOutsideFile(root: string, path: string, home: string, scope: Scope = SINGLE_ROOT): Promise<{ path: string; rel: string; project?: true } | null> {
  const at = await placeAt(expandHome(path, home));
  if (!at || at.folder) return null;
  const inside = scope.inside(root, at.path);
  if (inside !== null) return { path: inside, rel: relOf(scope.rootFor(root, inside), inside), project: true };
  return { path: at.path, rel: homeLabel(at.path, home) };
}

const inGitDir = (p: string) => splitPath(p).some((c) => isGitDirName(c));

/** The real path of a folder or a regular file, under the rules of checkOutsideFile; null for anything else. */
export async function placeAt(abs: string): Promise<{ path: string; folder: boolean } | null> {
  if (!isCleanAbsPath(abs) || Buffer.byteLength(abs) > MAX_PATH_BYTES || inGitDir(abs)) return null;
  try {
    // The native realpath: links resolved, APFS spelling kept (one file is one grant); a Windows mapped drive kept.
    const real = await realOutAsync(abs);
    if (inGitDir(real)) return null;
    const s = await stat(real);
    return s.isFile() || s.isDirectory() ? { path: real, folder: s.isDirectory() } : null;
  } catch {
    return null;
  }
}

/**
 * The folder or file a right-click in a terminal is about, in the project or anywhere else: a relative path from the
 * folder the terminal is in (`cwd`), then from the window's folder that holds it; absolute and `~/` ones as written.
 * Asked only at that right-click, never at a hover: it touches the disk wherever the path leads.
 */
export async function findPrinted(root: string, candidate: string, cwd: string, home: string, scope: Scope = SINGLE_ROOT): Promise<{ path: string; folder: boolean } | null> {
  for (const t of candidateTries(expandHome(candidate, home), cwd, scope.rootFor(root, cwd))) {
    const at = await placeAt(trimTrailingSep(t));
    if (at) return at;
  }
  return null;
}
