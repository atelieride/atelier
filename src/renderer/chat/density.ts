// How much of Claude's work the chat shows: one choice for all the windows, kept for the next time.
import { useSyncExternalStore } from 'react';
import type { ChatItem } from '@shared/chat/types';
import type { ChatRow, Density } from '@shared/chat/work';

const KEY = 'atelier.chat.density';
export const DENSITIES: readonly Density[] = ['calm', 'normal', 'all'];

export class DensityStore {
  private now: Density;
  private readonly told = new Set<() => void>();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) { this.now = this.read(); }

  readonly get = (): Density => this.now;
  readonly on = (cb: () => void): (() => void) => { this.told.add(cb); return () => { this.told.delete(cb); }; };

  set(to: Density): void {
    this.change(to);
    try { this.storage?.setItem(KEY, to); } catch { /* it holds in this window */ }
  }

  /** Another window wrote to the storage; null: all of it. */
  heard(key: string | null): void { if (key === null || key === KEY) this.change(this.read()); }

  private change(to: Density): void {
    if (to === this.now) return;
    this.now = to;
    for (const cb of [...this.told]) cb();
  }

  private read(): Density {
    let saved: string | null = null;
    try { saved = this.storage?.getItem(KEY) ?? null; } catch { /* none */ }
    return DENSITIES.find((d) => d === saved) ?? 'normal';
  }
}

function windowStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
export const density = new DensityStore(windowStorage());
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => density.heard(e.key));

export const useDensity = (): Density => useSyncExternalStore(density.on, density.get);

const stepsOf = (r: ChatRow): readonly ChatItem[] => (r.r === 'item' ? [r.item] : r.items);

/**
 * The line that takes the place of `line` when a turn's lines go from `was` to `now`: the one that holds the same steps,
 * else the next there is; null: none after it. `items`: the turn's, in their order.
 */
export function sameLine(was: readonly ChatRow[], now: readonly ChatRow[], items: readonly ChatItem[], line: string): string | null {
  const row = was.find((r) => r.id === line);
  if (!row) return null;
  const held = new Set(stepsOf(row).map((i) => i.id)), order = new Map(items.map((i, n) => [i.id, n]));
  const from = order.get(stepsOf(row)[0]!.id)!;
  return now.find((r) => stepsOf(r).some((i) => held.has(i.id) || order.get(i.id)! > from))?.id ?? null;
}
