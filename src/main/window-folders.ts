// What a folder must be to join a project window as an extra folder, and the color it gets. Pure: the caller resolves
// real paths (links followed) before asking, so every check here compares what the disk holds.
import { MAX_EXTRA_FOLDERS, type AddRefusal } from '@shared/folders';
import { isGitDirName, isInside, samePath, splitPath, toCanonical, trimTrailingSep } from '@shared/paths';
import { PROJECT_COLOR_COUNT } from '@shared/project-color';

/**
 * A folder offered to a window. `real`: its real path, or null when it is no folder (or no longer there).
 * `extras`: the window's extra folders as it names them and their real paths (null: missing now). `home`: the user's
 * home folder, real.
 */
export interface AddCandidate {
  primaryReal: string; extras: { path: string; real: string | null }[]; real: string | null; home: string;
  /** The window's folder and the one offered as the window spells them (ui-state keeps spellings, and checks them). */
  spelled?: { primary: string; path: string };
}

export type AddCheck = { ok: true; absorbed: string[] } | { ok: false; reason: AddRefusal; inside?: string };

/** Compared without trailing separators: a disk root (`/`, `C:/`) then holds every path on its disk. */
const cmp = (p: string): string => trimTrailingSep(toCanonical(p));
const holds = (folder: string, p: string): boolean => isInside(cmp(folder), cmp(p));

/**
 * Whether `c.real` may join the window, and the extra folders it would absorb (inside it, by the path the window names
 * them by): never the disk itself, the home folder itself or a folder in `.git`; never a folder already in the window
 * or one holding the window's own folder; at most MAX_EXTRA_FOLDERS extra folders once those it absorbs leave.
 */
export function checkAdd(c: AddCandidate): AddCheck {
  if (c.real === null) return { ok: false, reason: 'not-a-folder' };
  const real = cmp(c.real);
  const names = splitPath(real).filter((s) => s !== '');
  if (names.length === 0 || /^[A-Za-z]:$/.test(real)) return { ok: false, reason: 'disk-root' };
  if (samePath(real, cmp(c.home))) return { ok: false, reason: 'home' };
  if (names.some((s) => isGitDirName(s))) return { ok: false, reason: 'in-git' };
  if (holds(c.primaryReal, real)) return { ok: false, reason: 'inside-window', inside: c.primaryReal };
  const holder = c.extras.find((e) => (e.real !== null && holds(e.real, real)) || samePath(cmp(e.path), real));
  if (holder) return { ok: false, reason: 'inside-window', inside: holder.path };
  if (holds(real, c.primaryReal)) return { ok: false, reason: 'holds-primary' };
  // By spelling as well (a link sits in the folder holding it): what ui-state keeps must load again as it was added.
  const s = c.spelled;
  if (s && holds(s.primary, s.path)) return { ok: false, reason: 'inside-window', inside: s.primary };
  const spelledIn = s ? c.extras.find((e) => holds(e.path, s.path)) : undefined;
  if (spelledIn) return { ok: false, reason: 'inside-window', inside: spelledIn.path };
  if (s && holds(s.path, s.primary)) return { ok: false, reason: 'holds-primary' };
  const absorbed = c.extras.filter((e) => (e.real !== null && holds(real, e.real)) || (s !== undefined && holds(s.path, e.path))).map((e) => e.path);
  if (c.extras.length - absorbed.length >= MAX_EXTRA_FOLDERS) return { ok: false, reason: 'too-many' };
  return { ok: true, absorbed };
}

/**
 * A new extra folder's color: the lowest-numbered one neither the window nor its folders wear (neighbouring numbers
 * are hues far apart, as workspaces pick theirs), else the least worn, the lowest number on a tie.
 */
export function pickFolderColor(windowColor: number, worn: readonly number[]): number {
  const count = new Array<number>(PROJECT_COLOR_COUNT + 1).fill(0);
  for (const c of [windowColor, ...worn]) if (c >= 1 && c <= PROJECT_COLOR_COUNT) count[c]!++;
  let best = 1;
  for (let c = 2; c <= PROJECT_COLOR_COUNT; c++) if (count[c]! < count[best]!) best = c;
  return best;
}
