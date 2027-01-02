// A part of the conversation comes in sight, whatever it is behind: for a search, and for whoever goes to one from elsewhere.
import { flushSync } from 'react-dom';
import { called, callUp, opened } from '../opened';
import type { There } from './finder';
import { bring, noRoom, rectOf, uncover } from './sight';
import { wayTo, type From } from './way';

/** Opens what it is behind, and has it drawn at once. `also`: what else changes with that. Gives back the name its part has there. */
export function openTo({ turn, item, hit }: Pick<There, 'turn' | 'item' | 'hit'>, { turns, density, alive }: Pick<From, 'turns' | 'density' | 'alive'>, also?: () => void): string {
  const up = called.get(turn.id), way = wayTo(hit, { turns, turn, item, density, alive, ...(up ? { called: up } : {}) });
  flushSync(() => {
    for (const [name, open] of way.open) opened.set(name, open);
    if (way.calls) callUp(turn.id, way.calls);
    also?.();
  });
  return way.at;
}

export interface Sought {
  /** Where its words begin on the page, as it is drawn then. */
  first: () => StaticRange | undefined;
  /** What is gone to in place of the words; undefined: nothing. */
  instead: () => Element | null | undefined;
  /** What lies over the page, for it not to be behind. */
  over: Element | null;
  /** What scrolls around the words, up to this, is moved to them. */
  end: Element;
}

/** Puts the page there, and holds it there. In sight already, the page stays as it is. */
export function toSight(page: HTMLElement, put: (to: (page: HTMLElement) => void) => void, { first, instead, over, end }: Sought): void {
  let moved = false;
  noRoom(page);
  put((el) => {
    const words = first();
    if (words) uncover(words, end);
    const where = () => instead()?.getBoundingClientRect() ?? (words && rectOf(words));
    if (where()) moved = bring(el, where as () => DOMRect, over, moved) || moved;
  });
}
