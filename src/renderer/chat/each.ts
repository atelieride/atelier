// Something kept for each of many: a line, a terminal. Whoever draws one hears of that one alone.
import { useCallback, useSyncExternalStore } from 'react';

export class Each<T> {
  /** The one touched last at the end. */
  private readonly now = new Map<string, T>();
  private readonly told = new Map<string, Set<() => void>>();

  /** `most`: past this many, the ones touched longest ago are forgotten. */
  constructor(private readonly most = Infinity) {}

  readonly get = (id: string): T | undefined => this.now.get(id);
  ids(): string[] { return [...this.now.keys()]; }

  set(id: string, to: T | undefined): void {
    const was = this.now.get(id);
    this.now.delete(id);
    if (to !== undefined) this.now.set(id, to);
    if (this.now.size > this.most) this.now.delete(this.now.keys().next().value!);
    if (was !== to) for (const cb of [...this.told.get(id) ?? []]) cb();
  }

  on(id: string, cb: () => void): () => void {
    const cbs = this.told.get(id) ?? new Set();
    this.told.set(id, cbs.add(cb));
    return () => { cbs.delete(cb); if (cbs.size === 0 && this.told.get(id) === cbs) this.told.delete(id); };
  }
}

export const useEach = <T>(each: Pick<Each<T>, 'get' | 'on'>, id: string): T | undefined => useSyncExternalStore(useCallback((cb) => each.on(id, cb), [each, id]), () => each.get(id));
