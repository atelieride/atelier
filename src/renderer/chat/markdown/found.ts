// Which of the names in the conversation are files of the project: only those become something to click. Everyone who names
// the same one shares one question; one that isn't there may be made later, and is asked about again when the project
// changes.
import { useCallback, useSyncExternalStore } from 'react';
import { useApp } from '../../store';

export interface Found { path: string; rel: string }

const MOST = 1000;
/** Many files change together: one look for all of them. */
const SOON = 1000;

interface Name { cwd: string; path: string; found: Found | null; asking: boolean; watchers: Set<() => void> }

export class Files {
  readonly #names = new Map<string, Name>();
  #soon = false;

  constructor(private readonly resolve: (path: string, cwd: string) => Promise<Found | null>, private readonly later: (fn: () => void) => void) {}

  get(cwd: string, path: string): Found | null {
    return this.#names.get(key(cwd, path))?.found ?? null;
  }

  /** Asks for a file and tells `cb` when it is found. */
  watch(cwd: string, path: string, cb: () => void): () => void {
    const k = key(cwd, path), n = this.#names.get(k) ?? { cwd, path, found: null, asking: false, watchers: new Set() };
    // The last looked at is the last to be forgotten.
    this.#names.delete(k);
    this.#names.set(k, n);
    if (this.#names.size > MOST) this.#names.delete(this.#names.keys().next().value!);
    n.watchers.add(cb);
    this.#ask(n);
    return () => { n.watchers.delete(cb); };
  }

  /** Something in the project has changed: a file that wasn't there may be. */
  changed(): void {
    if (this.#soon || !this.#missing().length) return;
    this.#soon = true;
    this.later(() => {
      this.#soon = false;
      for (const n of this.#missing()) this.#ask(n);
    });
  }

  #missing(): Name[] {
    return [...this.#names.values()].filter((n) => !n.found && n.watchers.size > 0);
  }

  #ask(n: Name): void {
    if (n.found || n.asking) return;
    n.asking = true;
    void this.resolve(n.path, n.cwd).catch(() => null).then((found) => {
      n.asking = false;
      n.found = found;
      if (found) for (const cb of n.watchers) cb();
    });
  }
}

const key = (cwd: string, path: string) => `${cwd}\u0000${path}`;

let files: Files | null = null;
function all(): Files {
  if (files) return files;
  const made = files = new Files((path, cwd) => window.atelier.files.resolve(path, cwd), (fn) => setTimeout(fn, SOON));
  // The project's changes are read again a moment after its files change.
  useApp.subscribe((s, was) => { if (s.repos !== was.repos) made.changed(); });
  return made;
}

/** The file a name stands for, once it is known to be there. Nothing is asked before it is `wanted`. */
export function useFound(path: string | null, cwd: string, wanted: boolean): Found | null {
  const watch = useCallback((cb: () => void) => (path !== null && wanted ? all().watch(cwd, path, cb) : () => {}), [path, cwd, wanted]);
  return useSyncExternalStore(watch, () => (path === null ? null : all().get(cwd, path)));
}
