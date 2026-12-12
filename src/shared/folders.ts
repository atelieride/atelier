// A project window's extra folders: folders shown and reached in the window besides the one it was opened on (its
// primary folder, the window's identity). Main keeps them in ui-state.json by primary folder; this module holds the
// shapes both sides use and the pure check of what the file may hold. Pure: no Node.
import { isAbsPath, isInside, samePath, toCanonical, trimOneSep } from './paths';
import { PROJECT_COLOR_COUNT } from './project-color';

/** The most extra folders a window holds besides its own. */
export const MAX_EXTRA_FOLDERS = 10;
/** The most windows whose extra folders ui-state.json keeps (as many as project colors). */
const MAX_WINDOWS = 300;
const MAX_PATH = 4096;

/** An extra folder as ui-state.json keeps it: its path as the window names it, and its color (1…12). */
export interface FolderEntry { path: string; color: number }

/** An extra folder as a window's page sees it. `missing`: listed, but not on the disk now (an unmounted volume). */
export interface FolderInfo { path: string; realPath: string; name: string; color: number; missing?: true }

/** Why a folder can't be added to a window. */
export type AddRefusal = 'inside-window' | 'holds-primary' | 'in-git' | 'disk-root' | 'home' | 'not-a-folder' | 'too-many';

/**
 * An add's answer to the page: the folder added and the names of the extra folders it absorbed (they were inside it),
 * or why not. `inside`: the window's folder already holding it, by name.
 */
export type AddResult = { ok: true; folder: FolderInfo; absorbed: string[] } | { ok: false; reason: AddRefusal; inside?: string };

/** A folder dropped on Files, asked about in the window: main holds the folder behind `token`. */
export interface FolderDropAsk { token: string; name: string; path: string; window: string }

/** What a drop's question may answer. */
export type DropChoice = 'add' | 'own-window' | 'cancel';

const isColor = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= PROJECT_COLOR_COUNT;
const isFolder = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_PATH && !v.includes('\u0000') && isAbsPath(v);
/** The folder's spelling as stored: canonical, no trailing separator (except a disk root's own). */
const spell = (p: string): string => {
  const c = toCanonical(p);
  const t = trimOneSep(c);
  return t === '' || /^[A-Za-z]:$/.test(t) ? c : t;
};
/** The form folders are compared in: a disk root loses its separator too, so that it holds every path on its disk. */
const cmp = (p: string): string => trimOneSep(toCanonical(p));
/** One folder holds the other, or they are the same. */
const overlaps = (a: string, b: string): boolean => isInside(cmp(a), cmp(b)) || isInside(cmp(b), cmp(a));

/**
 * ui-state.json's `folders`, whatever the file holds, to what a window may have: absolute folders with a color from 1
 * to 12, at most MAX_EXTRA_FOLDERS a window, none the window's own folder, inside it or holding it, and none the same
 * as, inside or holding one kept before it. A bad entry is dropped alone. By spelling only: main checks real paths
 * again before a folder reaches the window.
 */
export function normalizeFolders(raw: unknown): Record<string, FolderEntry[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, FolderEntry[]> = {};
  for (const [key, list] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_WINDOWS) break;
    if (!isFolder(key) || !Array.isArray(list)) continue;
    const primary = spell(key);
    const kept: FolderEntry[] = [];
    for (const e of list as unknown[]) {
      if (kept.length >= MAX_EXTRA_FOLDERS) break;
      if (!e || typeof e !== 'object') continue;
      const { path, color } = e as { path?: unknown; color?: unknown };
      if (!isFolder(path) || !isColor(color)) continue;
      const p = spell(path);
      if (overlaps(primary, p) || kept.some((k) => overlaps(k.path, p))) continue;
      kept.push({ path: p, color });
    }
    if (kept.length) out[primary] = kept;
  }
  return out;
}

/** The same folder, by spelling (canonical, either separator and any case on Windows, trailing separator ignored). */
export function sameFolder(a: string, b: string): boolean {
  return samePath(cmp(a), cmp(b));
}
