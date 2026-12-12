// Which folders a project window holds: the folder it was opened on (its primary folder, the window's identity and every
// terminal's project root) and the extra folders added to it. Every check of "is this path in the window" in main asks
// here which of its folders holds the path, then runs the single-folder check (fs/files.ts, fs/write.ts) against that
// folder. A window with no extra folder gets its primary folder back without a disk access, so it behaves exactly as a
// single-folder window. No Electron here.
import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, toOut } from './cpath';
import { insideProject, terminalCwd } from './fs/files';
import { isInside, samePath, trimOneSep } from '@shared/paths';

/** An extra folder of a window: its absolute path and its color (1…12, the workspace colors). */
export interface ScopeFolder { path: string; color: number }

/** What a check needs to know about a window's folders, by its primary folder. */
export interface Scope {
  /** The window's folder holding `path` (where fs/write acts on it), else `primary`. */
  rootFor(primary: string, path: string): string;
  /** The real path of `path` when it lies in the window's folder holding it (insideProject's answer there), else null. */
  inside(primary: string, path: string): string | null;
  /** Where a new terminal may start in the folder holding `cwd` (terminalCwd's answer there), else null. */
  cwdIn(primary: string, cwd: string): string | null;
  /** The window's folder `root` names (the primary or an extra one), spelled as main keeps it; null for any other. */
  match(primary: string, root: string): string | null;
  /** Every folder of the window, the primary first. */
  roots(primary: string): string[];
}

const same = (a: string, b: string) => samePath(trimOneSep(a), trimOneSep(b));

/** A window that holds only its primary folder. */
export const SINGLE_ROOT: Scope = {
  rootFor: (primary) => primary,
  inside: (primary, p) => insideProject(primary, p),
  cwdIn: (primary, cwd) => terminalCwd(primary, cwd),
  match: (primary, root) => (same(primary, root) ? primary : null),
  roots: (primary) => [primary]
};

function realOrNull(p: string): string | null {
  try { return toOut(realpathSync(p)); } catch { return null; }
}

/** The extra folders of every project window, keyed by its primary folder. */
export class WindowScope implements Scope {
  private readonly folders = new Map<string, readonly ScopeFolder[]>();
  /**
   * Each window's folders' real paths, read when the folders are set (and on refresh): placing a path then reads only
   * the path's own folder. A missing folder (null) is read again each time, so a volume mounted again is found.
   */
  private readonly reals = new Map<string, Map<string, string | null>>();
  private readonly listeners = new Set<(primary: string) => void>();

  /** `real`: a path's real path, null when it is missing (the disk's, links resolved, by default). */
  constructor(private readonly real: (p: string) => string | null = realOrNull) {}

  extras(primary: string): readonly ScopeFolder[] {
    return this.folders.get(primary) ?? [];
  }

  roots(primary: string): string[] {
    return [primary, ...this.extras(primary).map((f) => f.path)];
  }

  /** The window's extra folders, as given (whoever adds one checks it first); listeners hear only a change. */
  set(primary: string, extras: readonly ScopeFolder[]): void {
    const now = this.extras(primary);
    if (now.length === extras.length && now.every((f, i) => f.path === extras[i]!.path && f.color === extras[i]!.color)) return;
    if (extras.length) this.folders.set(primary, extras.map((f) => ({ ...f })));
    else this.folders.delete(primary);
    this.refresh(primary);
    this.tell(primary);
  }

  /** Reads the window's folders' real paths again (a folder replaced on the disk, a volume mounted). */
  refresh(primary: string): void {
    const extras = this.folders.get(primary);
    if (!extras?.length) { this.reals.delete(primary); return; }
    this.reals.set(primary, new Map([primary, ...extras.map((f) => f.path)].map((p) => [p, this.real(p)])));
  }

  /** Something about the window's folders changed on the disk (a volume mounted): real paths read again, listeners told. */
  changed(primary: string): void {
    this.refresh(primary);
    this.tell(primary);
  }

  /** The window's extra folders are gone (listeners hear it when it had some). */
  forget(primary: string): void {
    this.reals.delete(primary);
    if (this.folders.delete(primary)) this.tell(primary);
  }

  /** A folder's real path, from the cache; a missing one is read again (and kept once found). */
  private realOf(primary: string, folder: string): string | null {
    const known = this.reals.get(primary);
    const hit = known?.get(folder);
    if (hit !== undefined && hit !== null) return hit;
    const r = this.real(folder);
    if (known) known.set(folder, r);
    return r;
  }

  onChange(fn: (primary: string) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  /**
   * The window's folder holding `path`: the deepest whose real path holds the path's entry (its folder's real path and
   * its own name, as fs/write.ts acts on it: a link belongs to the folder it sits in, whatever it leads to); one of the
   * folders named as it is kept is itself. None: the primary folder.
   */
  rootFor(primary: string, path: string): string {
    const extras = this.folders.get(primary);
    if (!extras?.length) return primary;
    const abs = resolve(path);
    const roots = [primary, ...extras.map((f) => f.path)];
    const named = roots.find((root) => same(root, abs));
    if (named !== undefined) return named;
    const entry = this.entryOf(abs);
    let best = primary;
    let depth = -1;
    for (const root of roots) {
      const r = this.realOf(primary, root);
      // No real folder above it at all: by its spelling, against either spelling of the folder.
      const holds = entry !== null ? r !== null && isInside(r, entry) : isInside(trimOneSep(root), abs) || (r !== null && isInside(r, abs));
      const d = (r ?? root).length;
      if (holds && d > depth) { best = root; depth = d; }
    }
    return best;
  }

  inside(primary: string, path: string): string | null {
    return insideProject(this.rootFor(primary, path), path);
  }

  cwdIn(primary: string, cwd: string): string | null {
    return terminalCwd(this.rootFor(primary, cwd), cwd);
  }

  match(primary: string, root: string): string | null {
    if (same(primary, root)) return primary;
    return this.extras(primary).find((f) => same(f.path, root))?.path ?? null;
  }

  /**
   * Where `abs` sits on the disk without following its last name: the real path of its nearest folder that exists, then
   * the names below it (a file about to be made, a deleted file's tab, a new folder's file).
   */
  private entryOf(abs: string): string | null {
    const rest = [basename(abs)];
    let dir = dirname(abs);
    for (;;) {
      const real = this.real(dir);
      if (real !== null) return join(real, ...rest);
      const up = dirname(dir);
      if (up === dir) return null;
      rest.unshift(basename(dir));
      dir = up;
    }
  }

  private tell(primary: string): void {
    for (const fn of [...this.listeners]) fn(primary);
  }
}
