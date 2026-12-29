// The lines opened and closed by hand: they stay as they were left, whatever the density shows, until the window closes.
import { useCallback, useSyncExternalStore } from 'react';

export class Opened {
  /** The last one touched at the end. */
  private readonly left = new Map<string, boolean>();
  private readonly told = new Map<string, Set<() => void>>();

  constructor(private readonly most = 4000) {}

  get(id: string): boolean | undefined { return this.left.get(id); }

  set(id: string, open: boolean): void {
    const was = this.left.get(id);
    this.left.delete(id);
    this.left.set(id, open);
    if (this.left.size > this.most) this.left.delete(this.left.keys().next().value!);
    if (was !== open) for (const cb of [...this.told.get(id) ?? []]) cb();
  }

  on(id: string, cb: () => void): () => void {
    const cbs = this.told.get(id) ?? new Set();
    this.told.set(id, cbs.add(cb));
    return () => { cbs.delete(cb); if (cbs.size === 0) this.told.delete(id); };
  }
}

export const opened = new Opened();

/** Whether the line is open: as the person left it, else as the density has it. */
export function useOpen(id: string, open: boolean): [boolean, (open: boolean) => void] {
  const hand = useSyncExternalStore(useCallback((cb) => opened.on(id, cb), [id]), () => opened.get(id));
  return [hand ?? open, useCallback((v) => opened.set(id, v), [id])];
}
