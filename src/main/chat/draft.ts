// What a person has written in the terminal's own box, for the chat's field.
import type { Draft } from '@shared/chat/pending';
import { isShell, standsFor } from './box';
import type { Hand } from './hand';

/** `take`: it is out of the terminal's box then. Null: there is none, or nobody can tell now. */
export async function draft(hand: Hand, id: string, take: boolean): Promise<Draft | null> {
  const there = await hand.with(id, async (h): Promise<Draft | null> => {
    const box = await h.look();
    if (!box.ok || box.text.trim() === '') return null;
    if (standsFor(box.text)) return { text: null, shell: false };
    const shell = await isShell(h);
    if (shell === null) return null;
    // They go on typing it there.
    if (take && h.mixed) return null;
    // Rather in both places than in none.
    if (take) await h.ask({ t: 'fill', text: '' });
    return { text: box.text, shell };
  });
  return there && 'why' in there ? null : there;
}
