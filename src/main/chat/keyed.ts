// An answer given at the terminal, with the digits of a dialog's options: for a request with no line of its own. Each key
// goes right after a look that shows the same request in front, and nobody typing there; and it did what it should once
// a look shows that request gone.
import type { Answer } from '@shared/chat/asks';
import { promptState } from '../remote/dialog';
import type { ScreenView } from '../remote/prompt';
import { typedRecentlyMs } from '../session-control/host';
import { typeOption } from '../session-control/typing';
import { not, pause, type Held, type Not, type Shut } from './hand';
import type { Request, Shown } from './request';
import { asksThere, choiceFor, frontOf, type Front } from './screen-asks';

export interface KeysDeps {
  screen(id: string): Promise<ScreenView>;
  /** Types there, as a person would. */
  key(id: string, data: string): void;
  /** When a window last typed there. */
  lastInput(id: string): number;
}

/** `told`: there can be no other; `known`: how many are known to ask. */
export interface Among { all: readonly Request[]; told: boolean; known: number }

export interface Wanted {
  r: Request;
  /** What its card showed, and the answer to that. */
  shown: Shown;
  a: Answer;
  /** All that may be in front by now, as frontOf takes them. */
  among(): Promise<Among>;
  /** The call it is about has come to something. */
  done(): Promise<boolean>;
  /** The first key goes. */
  begins(): void;
  /** What a person had typed there is put aside. */
  aside(): void;
}

/** What a person types is waited for this long, to be over. */
const LATE_MS = 5000, LOOK_MS = 50;
/** How long a key is waited for, at least and so many times more; and the dialog it answers, to be gone. */
const KEY_MS = 300, AGAIN = 5, GONE_MS = 1500;
/** Puts what is typed in Claude's box aside, or back. The dialog is drawn again within `ASIDE_MS`; just drawn it takes no key. */
const STASH = '\x13', ASIDE_MS = 2500, DRAWN_MS = 500;
/** The permission checks are held for five seconds: said again before they are over. */
const AGAIN_MS = 2000;

/** `h`: the terminal, where a bridge holds the checks; null: it has none. */
export async function answerThere(d: KeysDeps, id: string, w: Wanted, h: Held | null): Promise<{ ok: true } | Not<Shut | 'busy' | 'changed'>> {
  let heldAt = Date.now();
  // What came of a key a moment ago may not be drawn yet.
  for (const end = heldAt + LATE_MS; typedLately(d, id); await pause(LOOK_MS)) if (Date.now() >= end) return not('busy');
  const from = Date.now();
  // Claude Code tells of a request before it draws it: whatever is there is known only after that look. What is known may take a
  // while to come: the key goes for what is there then, if that is the same.
  const front = async (): Promise<Front | null> => {
    const view = await d.screen(id), { all, told, known } = await w.among(), was = frontOf(view, all, told, known), is = was && frontOf(await d.screen(id), all, told, known);
    return is && is.r === was.r && is.page === was.page && (is.of ?? 1) >= (was.of ?? 1) ? is : null;
  };
  const look = async (): Promise<Front | null> => { const f = await front().catch(() => null); return f?.r === w.r && d.lastInput(id) < from ? f : null; };

  /** What there is of it once its key has done what it does; null: nothing any more. */
  const after = async (was: Front): Promise<Front | null> => {
    let last = was, others = 0;
    for (const end = Date.now() + GONE_MS; Date.now() < end; await pause(LOOK_MS)) {
      if (h && h.live().status !== 'waiting') return null;
      const f = await front().catch(() => last);
      if (f?.r !== w.r) { if (++others > 1) return null; continue; }
      last = f;
      others = 0;
      if (f.page !== was.page) return f;
      // The same may be asked again right after it, or by another.
      if ((f.of !== null && was.of !== null && f.of < was.of) || await w.done().catch(() => false)) return null;
    }
    return last;
  };
  const aside = async (): Promise<Front | null> => {
    w.aside();
    d.key(id, STASH);
    for (const end = Date.now() + ASIDE_MS; Date.now() < end;) {
      await pause(LOOK_MS);
      const f = await look();
      if (f?.held === null && f.dialog.focused !== null) { await pause(DRAWN_MS); return look(); }
    }
    return null;
  };

  let f = await look();
  if (h && f?.held === 'stash') f = await aside();
  while (f?.held === null) {
    if (h && Date.now() - heldAt > AGAIN_MS) { heldAt = Date.now(); await h.hold(); }
    const shut = h?.shut(), c = choiceFor(f, w.a, w.shown), { page } = f;
    if (shut === 'gone' || shut === 'schedule') return not(shut);
    if (!c) break;
    let typed = false;
    const refused = await typeOption({
      // The same request is the same dialog, however much of it is above the screen. With a draft below it has no cursor, and gets no key.
      read: async () => { const now = await look(); return now?.page === page ? { ...now.dialog, rows: [], page: '' } : null; },
      type: (key) => { if (!typed) w.begins(); typed = true; d.key(id, key); },
      late: () => false, keyMs: KEY_MS, again: AGAIN
    }, c, '');
    if (refused) return not(typed ? 'silent' : 'changed');
    const next = await after(f);
    if (!next) return { ok: true };
    if (next.page === page) return not('silent');
    f = next;
  }
  return not('changed');
}

/** What was put aside is in Claude's box again, unless something else is: that key would take its place. */
export async function putBack(d: Pick<KeysDeps, 'lastInput'>, h: Held): Promise<{ ok: true } | Not<Shut | 'busy'>> {
  if (typedLately(d, h.id)) return not('busy');
  const box = await h.look();
  if (!box.ok) return box;
  if (typedLately(d, h.id)) return not('busy');
  const shut = box.text === '' ? h.type(STASH) : null;
  return shut === null ? { ok: true } : not(shut);
}

/** The same without a bridge, where the terminal shows that its box is empty, and nothing else. */
export async function putBackUnseen(d: KeysDeps, id: string): Promise<void> {
  const view = await d.screen(id);
  if (!typedLately(d, id) && !asksThere(view) && promptState(view) === 'empty') d.key(id, STASH);
}

/** A window's key may still be on its way, or not drawn. */
const typedLately = (d: Pick<KeysDeps, 'lastInput'>, id: string): boolean => Date.now() - d.lastInput(id) < typedRecentlyMs();
