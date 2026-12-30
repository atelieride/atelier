// The window's files as one session names them: from the folder it is in, and in the copy of the repository that is its
// own. Pure.
import type { FolderInfo } from '@shared/folders';
import type { RepoStatus } from '@shared/git';
import { isBelow, isInside, toCanonical } from '@shared/paths';
import type { TerminalInfo } from '@shared/protocol';
import { folderLabel, folderOf, relIn } from '../folder-rel';
import { mentionOf as written, mentionTarget } from '../mention';
import { realPath, treeOf } from '../worktrees';

/** Where a session is. `worktree`: the linked one it works in, and the repository it is of, whose files stand for its own. */
export interface Here {
  cwd: string;
  project: { root: string; realRoot: string };
  folders: readonly FolderInfo[];
  worktree: { root: string; of: string } | null;
}

/** What a window has of it. */
export interface Shown { project: Here['project'] | null; folders: readonly FolderInfo[]; repos: readonly RepoStatus[]; terminals: readonly Pick<TerminalInfo, 'id' | 'cwd' | 'session'>[] }

/** Where that terminal's session is; null: it is gone, or the window has no project yet. */
export function hereOf(id: string, { project, folders, repos, terminals }: Shown): Here | null {
  const t = terminals.find((x) => x.id === id);
  if (!project || !t) return null;
  const cwd = t.session?.cwd ?? t.cwd, its = treeOf(repos, realPath(cwd, project, folders));
  return { cwd, project, folders, worktree: its?.worktreeOf ? { root: its.root, of: its.worktreeOf } : null };
}

/** A file, or a folder. `text`: what it is called. `far`: Claude knows it by its whole path alone. */
export interface Place { text: string; path: string; dir: boolean; far?: true }

/** What each file of the window is there; null for one of no folder of its. `very`: that one, and not the worktree's own in its place. */
export function placing({ cwd: at, project, folders, worktree }: Here, very = false): (path: string, dir: boolean) => Place | null {
  const roots = [[project.root, project.realRoot], [project.realRoot, project.realRoot], ...folders.flatMap((f) => [[f.path, f.realPath], [f.realPath, f.realPath]])];
  const where = toCanonical(at), its = roots.find(([as]) => isInside(as!, where)), cwd = its ? its[1]! + where.slice(its[0]!.length) : where;
  // From its own folder up to the top of what it works on.
  const top = worktree?.root ?? its?.[1], above: [folder: string, as: string][] = [[`${cwd}/`, '']];
  if (top !== undefined && isBelow(top, cwd)) {
    for (let up = cwd, as = '../'; up.length > top.length; as += '../') { up = up.slice(0, up.lastIndexOf('/')); above.push([`${up}/`, as]); }
  }
  return (given, dir) => {
    const path = worktree && !very && given.startsWith(`${worktree.of}/`) && !given.startsWith(`${worktree.root}/`) ? worktree.root + given.slice(worktree.of.length) : given;
    for (const [folder, as] of above) if (path.startsWith(folder)) return { text: as + path.slice(folder.length), path, dir };
    const text = folderLabel(folders, path) ?? relIn(project, [], path)?.rel;
    return text ? { text, path, dir, far: true } : null;
  };
}

/** What is written for Claude to read it. */
export function mentionOf({ text, path, dir, far }: Place, { project, folders }: Here): string {
  const f = far && folderOf(folders, path), its = far ? mentionTarget(path, f ? f.path : project.root, f ? f.realPath : project.realRoot) : text;
  return written(dir ? `${its}/` : its);
}
