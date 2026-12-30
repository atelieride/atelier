// The permission mode chosen in the chat. Claude Code has one key for it, which goes to the next: it is pressed once for
// each, and what each brought is what Claude Code says. The checks wait meanwhile: a mode on the way allows nothing.
import type { Moded } from '@shared/chat/pending';
import { inBox } from './box';
import { not, type Hand, type Held, type Not, type Shut } from './hand';

/** `left`: a draft that couldn't be put back in the box. */
export type ModeChange = Moded & { left?: string };

export const NEXT = '\u001b[Z';
/** Claude Code says the mode a key brought in 16 ms. Where it is slow it is waited for, as long as the checks are held: a mode on the way isn't the one to stay in. */
const MODE_MS = 4000;

/** `to` null: the next one, whichever it is. */
export function changeMode(hand: Hand, id: string, to: string | null): Promise<ModeChange> {
  return hand.with(id, async (h): Promise<ModeChange> => {
    const from = h.live().mode, done = await inBox(h, () => around(h, to));
    // What is in the box couldn't be put back there, or a person types it just now: it can stay, the key is none of its own.
    const end = done.ok || (done.why !== 'draft' && done.why !== 'changed') ? done as ModeChange : await around(h, to);
    return { ...end, ...(end.ok ? {} : { from }), ...(done.left === undefined ? {} : { left: done.left }) };
  });
}

/** From one mode to the next, as far as the one wanted, or the first again. */
async function around(h: Held, to: string | null): Promise<{ ok: true } | Not<Shut | 'not-offered'>> {
  const ear = h.listen(), seen = new Set<string | null>();
  try {
    for (;;) {
      const { mode } = h.live();
      if (to === null ? seen.size > 0 : mode === to) return { ok: true };
      if (seen.has(mode)) return not('not-offered');
      seen.add(mode);
      const shut = await h.hold();
      if (shut) return shut;
      const cant = h.type(NEXT);
      if (cant) return not(cant);
      if (!await ear.first((m) => m.t === 'mode' && m.mode !== mode, MODE_MS)) return not(h.shut() ?? 'silent');
    }
  } finally {
    ear.end();
  }
}
