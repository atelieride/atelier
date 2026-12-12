// Each project window's extra folders, as main keeps them: saved in ui-state.json by the window's primary folder, put
// into the window scope (which every check of "is this path in the window" asks), and told to the window's pages. A
// folder joins only through a gesture main saw (its open panel, its question after a Finder drop, a move), checked by
// window-folders.ts against real paths. No Electron here.
import { randomBytes } from 'node:crypto';
import { basename } from './cpath';
import { sameFolder, type AddRefusal, type AddResult, type FolderEntry, type FolderInfo } from '@shared/folders';
import { toCanonical, trimOneSep } from '@shared/paths';
import { checkAdd, pickFolderColor, type AddCheck } from './window-folders';
import type { WindowScope } from './window-scope';

/** How long a removed folder can be put back with Undo. */
export const UNDO_MS = 60_000;

export interface WindowFoldersDeps {
  /** ui-state.json's folders, every window's. */
  stored(): Record<string, FolderEntry[]>;
  store(map: Record<string, FolderEntry[]>): void;
  scope: WindowScope;
  /** A path's real path, null when it is missing. */
  real(p: string): string | null;
  isDir(p: string): boolean;
  /** The user's home folder, real. */
  home: string;
  /** The color the window wears. */
  windowColor(primary: string): number;
  /** Tells the window's pages its folders now. */
  emit(primary: string, list: FolderInfo[]): void;
  /**
   * A folder the user removed from the window: what kept its files (saved tabs, pop-outs) lets them go now. Not on a
   * window close (they come back with it) nor when a new folder absorbs it (its files are still the window's).
   */
  dropped?(primary: string, folder: { path: string; real: string | null }): void;
  now?(): number;
}

interface Removed { primary: string; entry: FolderEntry; at: number }

/** The name a folder shows: its last name, or the path for a disk's root. */
const nameOf = (p: string): string => basename(p) || p;
/** A folder's spelling as kept: canonical, without a trailing separator. */
const spelled = (p: string): string => trimOneSep(toCanonical(p)) || toCanonical(p);

export class WindowFolders {
  private readonly removed = new Map<string, Removed>();
  /** Each window's missing folders as last told (its pages, the scope's listeners). */
  private readonly gone = new Map<string, string>();

  constructor(private readonly d: WindowFoldersDeps) {}

  /**
   * The window's saved folders into the scope, before its page loads. A folder no longer a folder, or one that is now
   * inside the window's own folder, holds it or is another of its folders by its real path, is dropped (and the list
   * saved); a missing one stays, shown as missing until its volume is back.
   */
  restore(primary: string): void {
    const saved = this.d.stored()[primary] ?? [];
    const primaryReal = this.d.real(primary) ?? primary;
    const kept: { path: string; real: string | null; color: number }[] = [];
    for (const e of saved) {
      const real = this.d.real(e.path);
      if (real !== null) {
        if (!this.d.isDir(e.path)) continue;
        const check = checkAdd({ primaryReal, extras: kept, real, home: this.d.home });
        if (!check.ok || check.absorbed.length) continue;
      }
      kept.push({ path: e.path, real, color: e.color });
    }
    if (kept.length !== saved.length) this.save(primary, kept);
    this.d.scope.set(primary, kept.map(({ path, color }) => ({ path, color })));
    this.d.scope.refresh(primary);
    this.gone.set(primary, this.missingNow(primary));
  }

  /**
   * A window came forward: a folder missing until now (a volume mounted) or gone since (unmounted) is told to its pages
   * and to the scope's listeners (Source Control, Changes, ⌘K, Find in Files). True when something changed.
   */
  recheck(primary: string): boolean {
    const now = this.missingNow(primary);
    if (now === (this.gone.get(primary) ?? '')) return false;
    this.gone.set(primary, now);
    this.d.scope.changed(primary);
    this.d.emit(primary, this.info(primary));
    return true;
  }

  private missingNow(primary: string): string {
    return this.d.scope.extras(primary).filter((f) => this.d.real(f.path) === null).map((f) => f.path).join('\n');
  }

  /** The window's extra folders for its pages, in the order they were added. */
  info(primary: string): FolderInfo[] {
    return this.d.scope.extras(primary).map((f) => {
      const real = this.d.real(f.path);
      return { path: f.path, realPath: real ?? f.path, name: nameOf(f.path), color: f.color, ...(real === null ? { missing: true as const } : {}) };
    });
  }

  /** Why `path` couldn't join the window now, null when it could: add's check with nothing changed. */
  refusal(primary: string, path: string): AddRefusal | null {
    const check = this.check(primary, path, this.extrasNow(primary));
    return check.ok ? null : check.reason;
  }

  /** The names of the window's extra folders adding `path` would take in (they lie inside it); nothing changes. */
  absorbs(primary: string, path: string): string[] {
    const check = this.check(primary, path, this.extrasNow(primary));
    return check.ok ? check.absorbed.map(nameOf) : [];
  }

  /** Adds `path` to the window after checking it; the extra folders inside it leave (it holds them now). */
  add(primary: string, path: string, color?: number): AddResult {
    const extras = this.extrasNow(primary);
    const check = this.check(primary, path, extras);
    if (!check.ok) return { ok: false, reason: check.reason, ...(check.inside !== undefined ? { inside: nameOf(check.inside) } : {}) };
    const stay = extras.filter((e) => !check.absorbed.includes(e.path));
    const own = spelled(path);
    const entry = { path: own, color: color ?? pickFolderColor(this.d.windowColor(primary), stay.map((e) => e.color)) };
    this.change(primary, [...stay, entry]);
    const folder = this.info(primary).find((f) => f.path === own)!;
    return { ok: true, folder, absorbed: check.absorbed.map(nameOf) };
  }

  /** Takes an extra folder out of the window at once; Undo puts it back for UNDO_MS. */
  remove(primary: string, path: string): { ok: true; undo: string } | { ok: false } {
    const extras = this.d.scope.extras(primary);
    const gone = extras.find((f) => sameFolder(f.path, path));
    if (!gone) return { ok: false };
    this.change(primary, extras.filter((f) => f !== gone));
    this.d.dropped?.(primary, { path: gone.path, real: this.d.real(gone.path) });
    this.prune();
    const token = randomBytes(18).toString('base64url');
    this.removed.set(token, { primary, entry: { path: gone.path, color: gone.color }, at: this.now() });
    return { ok: true, undo: token };
  }

  /** A closed window's saved list loses `path` (what used it moved to another window meanwhile): no event, no Undo. */
  dropSaved(primary: string, path: string): void {
    const saved = this.d.stored()[primary] ?? [];
    const left = saved.filter((f) => !sameFolder(f.path, path));
    if (left.length !== saved.length) this.save(primary, left);
  }

  /** Puts back a folder removed with `token`, with its color (once, for its window, within UNDO_MS). */
  undo(primary: string, token: string): AddResult | null {
    const r = this.removed.get(token);
    this.removed.delete(token);
    if (!r || r.primary !== primary || this.now() - r.at > UNDO_MS) return null;
    return this.add(primary, r.entry.path, r.entry.color);
  }

  recolor(primary: string, path: string, color: number): boolean {
    const extras = this.d.scope.extras(primary);
    const f = extras.find((x) => sameFolder(x.path, path));
    if (!f) return false;
    this.change(primary, extras.map((x) => (x === f ? { path: x.path, color } : x)));
    return true;
  }

  /** The window closed: its folders leave the scope; ui-state keeps them for the next time it opens. */
  forget(primary: string): void {
    this.gone.delete(primary);
    this.d.scope.forget(primary);
  }

  private extrasNow(primary: string): { path: string; real: string | null; color: number }[] {
    return this.d.scope.extras(primary).map((f) => ({ path: f.path, real: this.d.real(f.path), color: f.color }));
  }

  private check(primary: string, path: string, extras: { path: string; real: string | null }[]): AddCheck {
    const real = this.d.isDir(path) ? this.d.real(path) : null;
    return checkAdd({ primaryReal: this.d.real(primary) ?? primary, extras, real, home: this.d.home, spelled: { primary, path: spelled(path) } });
  }

  private change(primary: string, list: readonly FolderEntry[]): void {
    this.save(primary, list);
    this.d.scope.set(primary, list.map(({ path, color }) => ({ path, color })));
    this.gone.set(primary, this.missingNow(primary));
    this.d.emit(primary, this.info(primary));
  }

  private save(primary: string, list: readonly FolderEntry[]): void {
    const map = { ...this.d.stored() };
    if (list.length) map[primary] = list.map(({ path, color }) => ({ path, color }));
    else delete map[primary];
    this.d.store(map);
  }

  private prune(): void {
    const now = this.now();
    for (const [k, r] of this.removed) if (now - r.at > UNDO_MS) this.removed.delete(k);
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }
}
