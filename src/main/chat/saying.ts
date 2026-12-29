// What each session is at, for its bar and its row in the sidebar: the words of the line above the chat's field, in place
// of atelierd's. Only in the lists made for windows: whoever else reads them finds atelierd's own.
import { atelierdWords } from '@shared/chat/atelierd-words';
import { doing } from '@shared/chat/doing';
import type { LiveState } from '@shared/chat/live';
import { plainly } from '@shared/chat/step-words';
import type { TerminalInfo } from '@shared/protocol';
import { redactSecrets } from '@shared/session';

export interface SayingDeps {
  /** The chat is on. */
  on(): boolean;
  /** What the session's bridge told so far. */
  live(terminalId: string): LiveState;
  /** The words changed by themselves: the windows need the list again. */
  changed(): void;
}

/** Lists sent for their words alone come no closer than this to the one before. */
const EVERY_MS = 250;
const MOST = 120;

/** One line to show wherever somebody may be looking on: nothing invisible in it, no keys. */
function shown(words: string): string {
  const line = redactSecrets(words.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim());
  return line.length > MOST ? `${line.slice(0, MOST - 1).trimEnd()}…` : line;
}

export class Saying {
  /** What was last said of the sessions at work. */
  #said = new Map<string, string>();
  #at = -Infinity;
  #timer: { due: number; stop: ReturnType<typeof setTimeout> } | null = null;

  constructor(private readonly d: SayingDeps) {}

  /** A list of all the terminals, as windows get it. */
  apply(list: TerminalInfo[]): TerminalInfo[] {
    const was = this.#said, now = Date.now();
    this.#said = new Map();
    this.#at = now;
    if (!this.d.on()) return list;
    return list.map((t) => {
      const s = t.session;
      if (s?.state !== 'running' || s.compacting) return t;
      const live = this.d.live(t.id), is = doing(live, now);
      // Between turns the bridge has nothing to say: atelierd hears of it a moment later.
      const words = is ? shown(plainly(is.words)) : live.bridge === 'on' ? was.get(t.id) ?? atelierdWords(null) : shown(atelierdWords(s.activity));
      this.#said.set(t.id, words);
      if (is?.until) this.#wake(is.until);
      return { ...t, session: { ...s, activity: words } };
    });
  }

  /** A session's bridge told something. */
  told(id: string): void {
    const was = this.#said.get(id), is = was === undefined ? null : doing(this.d.live(id), Date.now());
    if (!is) return;
    if (shown(plainly(is.words)) !== was) this.#wake(Date.now()); else if (is.until) this.#wake(is.until);
  }

  /** The words are others at a time, or may be: the list is sent then. */
  #wake(at: number): void {
    const due = Math.max(at, this.#at + EVERY_MS);
    if (this.#timer && this.#timer.due <= due) return;
    if (this.#timer) clearTimeout(this.#timer.stop);
    const go = () => { this.#timer = null; this.d.changed(); };
    if (due <= Date.now()) { this.#timer = null; go(); return; }
    this.#timer = { due, stop: setTimeout(go, due - Date.now()) };
    this.#timer.stop.unref?.();
  }
}
