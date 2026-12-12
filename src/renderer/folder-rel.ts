// Where a path lies among a window's folders: the primary folder (the project) or one of its extra folders, and the
// path relative to the folder holding it. Every place that names a file by its path inside the project goes through
// relIn, so an extra folder's file gets the same treatment as one of the primary's.
import type { FolderInfo } from '@shared/folders';
import type { ProjectInfo } from '@shared/api';
import { isBelow, samePath, toCanonical, trimOneSep } from '@shared/paths';

/** `path` relative to `root` ('' for the root itself), or null when it lies elsewhere. Forward slashes. */
function under(root: string, path: string): string | null {
  const r = trimOneSep(root);
  if (samePath(r, path)) return '';
  return isBelow(r, path) ? toCanonical(path.slice(r.length + 1)) : null;
}

/**
 * The folder of the window holding `path` and the path relative to it: the primary folder first (by the window's
 * spelling of it, then by its real path, which the tree and git give), then the extra folders, the deepest first, each
 * by its spelling then its real path. `root` is the folder as it matched (root + '/' + rel spells `path`); `folder`,
 * for an extra folder. Null when the path lies in none of them.
 */
export function relIn(project: Pick<ProjectInfo, 'root' | 'realRoot'>, folders: readonly FolderInfo[], path: string): { root: string; rel: string; folder?: FolderInfo } | null {
  for (const root of [project.root, project.realRoot]) {
    const rel = under(root, path);
    if (rel !== null) return { root: trimOneSep(root), rel };
  }
  for (const folder of deepestFirst(folders)) {
    for (const root of [folder.path, folder.realPath]) {
      const rel = under(root, path);
      if (rel !== null) return { root: trimOneSep(root), rel, folder };
    }
  }
  return null;
}

/** The extra folder holding `path` (the folder itself included), by its spelling or its real path; null for none. */
export function folderOf(folders: readonly FolderInfo[], path: string): FolderInfo | null {
  for (const folder of deepestFirst(folders)) {
    if (under(folder.path, path) !== null || under(folder.realPath, path) !== null) return folder;
  }
  return null;
}

/**
 * How a path in an extra folder reads to the user: the folder's name, then the path inside it ("n8n", "n8n/sub");
 * null for a path in no extra folder.
 */
export function folderLabel(folders: readonly FolderInfo[], path: string): string | null {
  const folder = folderOf(folders, path);
  if (!folder) return null;
  const rel = under(folder.path, path) ?? under(folder.realPath, path) ?? '';
  return rel ? `${folder.name}/${rel}` : folder.name;
}

function deepestFirst(folders: readonly FolderInfo[]): readonly FolderInfo[] {
  return folders.length < 2 ? folders : [...folders].sort((a, b) => b.path.length - a.path.length);
}
