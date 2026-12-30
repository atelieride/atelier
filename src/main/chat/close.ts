// A panel or a menu of Claude Code's, closed from the chat: with Esc, as a person would. Never pressed where none is open:
// there it would stop Claude, or answer what Claude asks.
import type { Closed } from '@shared/chat/pending';
import { isAsking } from '../remote/dialog';
import { not, pause, type Hand, type Held } from './hand';

/** What was typed there just before does its work first: it may close it by itself. */
const TYPED_MS = 100;
/** One is gone 60 to 90 ms after its Esc. Some go back a level each time: what is still there after this long has another. */
const GOES_MS = 500, LOOK_MS = 20, MOST = 4;

export function closeMenu(hand: Hand, id: string): Promise<Closed> {
  return hand.with(id, async (h): Promise<Closed> => {
    await pause(TYPED_MS);
    for (let pressed = 0; ; pressed++) {
      // The checks wait on: nothing that Claude asks opens under the key.
      const held = await h.hold();
      if (held) return held;
      const asks = await h.screen().then(isAsking, () => null), box = await h.ask({ t: 'read' });
      if (box.ok) return { ok: true };
      const shut = h.because(box);
      if (box.why !== 'dialog' || shut !== 'menu' || pressed === MOST) return not(shut);
      // Nobody may have told of it, but it is there to be seen.
      if (asks !== false) return not(asks ? 'request' : 'silent');
      h.escape();
      if (await isGone(h)) return { ok: true };
    }
  });
}

async function isGone(h: Held): Promise<boolean> {
  for (const end = Date.now() + GOES_MS; Date.now() < end; await pause(LOOK_MS)) if ((await h.ask({ t: 'read' })).ok) return true;
  return false;
}
