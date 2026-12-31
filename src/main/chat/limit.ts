// Claude Code's wait at a usage limit. It goes on by itself once the limit is over, unless Esc is pressed in its empty box:
// so say the rows below that, and nothing else tells that it waits.
import type { Unwaited } from '@shared/chat/asks';
import { promptBox } from '../remote/dialog';
import { ESC } from '../session-control/typing';
import { inBox } from './box';
import { not, pause, type Hand, type Held, type Not, type Shut } from './hand';

/** Blanks left out: a narrow terminal breaks a row anywhere. */
const WAITS = /Continuing(?:automatically|shortly).{0,80}·esctocancel/i;
/** How long those rows may still be there after the key. */
const GONE_MS = 1500, LOOK_MS = 50;

/** Whether Claude waits for its limit to be over, as its screen has it. */
export function isWaiting(lines: readonly string[]): boolean {
  const box = promptBox(lines);
  return box !== null && WAITS.test(lines.slice(box.to + 1).join('').replace(/\s+/g, ''));
}

/** Whether those rows go, after the key. Of a screen that can't be read nobody knows. */
export async function isCalledOff(look: () => Promise<{ lines: readonly string[] }>): Promise<boolean> {
  for (const end = Date.now() + GONE_MS; Date.now() < end; await pause(LOOK_MS)) if (await look().then((s) => !isWaiting(s.lines), () => false)) return true;
  return false;
}

/** Claude won't go on by itself. `left`: what a person had in the box, where it couldn't be put back. */
export function unwait(hand: Hand, id: string): Promise<Unwaited & { left?: string }> {
  return hand.with(id, async (h): Promise<Unwaited & { left?: string }> => {
    const idle = await doesNot(h);
    if (idle) return idle;
    return inBox(h, async (): Promise<Unwaited> => {
      const empty = await h.ask({ t: 'fill', text: '' });
      if (!empty.ok) return not(h.because(empty));
      const by = await doesNot(h) ?? h.type(ESC);
      if (by) return typeof by === 'string' ? not(by) : by;
      return await isCalledOff(() => h.screen()) ? { ok: true } : not('silent');
    });
  });
}
/** Null: it waits, with nothing begun. Of a Claude that works an Esc stops what it is at. */
async function doesNot(h: Held): Promise<Not<Shut | 'idle'> | null> {
  const there = await h.screen().then((s) => isWaiting(s.lines), () => null), { turn, status } = h.live(), shut = h.shut();
  if (shut) return not(shut);
  return there === null ? not('silent') : there && turn === null && status === 'idle' ? null : not('idle');
}
