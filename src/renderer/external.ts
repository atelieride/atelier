import type { FolderInfo } from '@shared/folders';
import { isBelow } from '@shared/paths';
import { folderOf } from './folder-rel';
import { isUntitled } from './untitled';

/** The folders a tab's breadcrumb shows before its name (an outside file's absolute path has no empty first step). */
export function crumbDirs(rel: string): string[] {
  return rel.split('/').slice(0, -1).filter(Boolean);
}

/**
 * A file tab outside the window's folders: opened by a drop, Open File… or from macOS. Tabs hold real paths, so the
 * project's real root decides, and each extra folder by either of its spellings.
 */
export function isExternal(path: string, realRoot: string | null, folders: readonly FolderInfo[] = []): boolean {
  if (!realRoot || isUntitled(path)) return false;
  const root = realRoot.replace(/\/$/, '');
  return path !== root && !isBelow(root, path) && !folderOf(folders, path);
}

/** An outside file's tab hint: the folder holding it, from its `~` label. */
export function outsideDir(rel: string): string {
  const dirs = rel.split('/').slice(0, -1);
  return dirs.at(-1) || '/';
}
