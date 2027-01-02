// A stretch of a part's text, where the page has it drawn now.
import type { Around } from '@shared/chat/mentions';
import { oneLine } from '@shared/companion/text';
import type { ChatItem } from '@shared/chat/types';
import { Drawn } from './drawn';

/** `around`: the words that were there. Where they aren't any more, all of the row is what was meant. */
export function stretchOf(page: HTMLElement, turn: string, item: ChatItem | null, at: string, { from, to, around }: { from: number; to: number; around: Around }): { ranges: () => readonly StaticRange[]; row: () => Element | null } {
  const its = () => page.querySelector(`[data-turn="${CSS.escape(turn)}"]`), part = () => its()?.querySelector(item ? `[data-part="${CSS.escape(at)}"]` : '.chat-bub') ?? null;
  const said = oneLine(around.text.slice(around.from, around.to));
  const words = (): Drawn | null => { const el = part(), drawn = el && new Drawn(el); return drawn && oneLine(drawn.text.slice(from, to)) === said ? drawn : null; };
  const row = () => part()?.closest('[data-row]') ?? its();
  return {
    ranges: () => {
      const drawn = words();
      if (drawn) return drawn.on({ from, to });
      const el = part(), all = el && new Drawn(el);
      return all?.text ? all.on({ from: 0, to: all.text.length }) : [];
    },
    row: () => (words() ? null : row())
  };
}
