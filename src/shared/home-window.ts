// Remove › Move to …: the window an extra folder's things go to when the folder leaves a window. Pure.
import { isBelow, samePath, trimOneSep } from './paths';

/**
 * The open project window whose own folder holds `folder` (that folder or one above it), the deepest when several do;
 * another window's extra folders never count. Null when none does: the folder opens in a window of its own.
 */
export function homeWindowFor<W extends { root: string }>(folder: string, windows: readonly W[]): W | null {
  const holding = windows.filter((w) => samePath(w.root, folder) || isBelow(trimOneSep(w.root), folder));
  return holding.sort((a, b) => trimOneSep(b.root).length - trimOneSep(a.root).length)[0] ?? null;
}
