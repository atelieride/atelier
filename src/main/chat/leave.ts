// Claude Code ended from the chat, for Atelier to start it again: by its own command, at once or not at all. Left in line,
// it would end a session that nobody starts again any more; and typed while Claude works, it cuts the turn short.
import type { Ended } from '@shared/chat/pending';
import { inBox } from './box';
import { not, type Hand } from './hand';
import { into, type Outgoing } from './send';

export const EXIT: Outgoing = { text: '/exit', as: 'command', images: [] };

/** `isAtWork`: whether it is at something that would be cut. `left`: what a person had in its box. */
export function leave(hand: Hand, id: string, isAtWork: () => boolean): Promise<Ended & { left?: string }> {
  return hand.with(id, async (h): Promise<Ended & { left?: string }> => {
    if (isAtWork()) return not('working');
    const r = await inBox(h, (box) => into(h, box, EXIT)), left = r.left === undefined ? {} : { left: r.left };
    return r.ok ? { ok: true, ...left } : { ...not(r.why), ...left };
  });
}
