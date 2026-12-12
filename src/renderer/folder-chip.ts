// The chip a thing in one of the window's extra folders wears: rows, workspace heads, results and repositories. The
// window's own folder and places outside the window carry none, so a single-folder window looks as it always did.
import type { FolderInfo } from '@shared/folders';
import { folderOf } from './folder-rel';

export interface FolderChipOf {
  name: string;
  /** The name of the folder holding it, when another extra folder has the same name; null otherwise. */
  parent: string | null;
  /** The folder's color, 1…12 (`--ws-N`). */
  color: number;
  /** The folder as the window keeps it (the chip's tooltip). */
  path: string;
}

const lastSegment = (path: string): string => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** The chip for `path`: the extra folder holding it, or null for the window's own folder, a place outside and none. */
export function folderChip(folders: readonly FolderInfo[], path: string | null | undefined): FolderChipOf | null {
  if (!path) return null;
  const folder = folderOf(folders, path);
  if (!folder) return null;
  const twin = folders.some((f) => f !== folder && f.name === folder.name);
  const holder = folder.path.replace(/[\\/]+$/, '').split(/[\\/]/).slice(0, -1).join('/');
  return { name: folder.name, parent: twin && holder ? lastSegment(holder) : null, color: folder.color, path: folder.path };
}
