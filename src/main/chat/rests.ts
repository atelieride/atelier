// Since when nobody is at work on a terminal's conversation. A turn that nothing closed by then was cut short with its
// session: Claude Code writes that of it only once the conversation is taken up again, with a prompt.
import type { LiveState } from '@shared/chat/live';
import type { TerminalInfo } from '@shared/protocol';
import { isWaiting } from '@shared/session-view';

export interface RestsDeps {
  terminal(id: string): Pick<TerminalInfo, 'session' | 'asleep'> | undefined;
  live(id: string): Pick<LiveState, 'bridge' | 'status' | 'turn'>;
}

/** What a turn that is over comes to is written within this. */
const WRITTEN_MS = 2000;

export class Rests {
  /** From the first time it was asked and nobody was. */
  readonly #since = new Map<string, number>();

  constructor(private readonly d: RestsDeps) {}

  /** null: somebody is, or it may not all be written yet. */
  since(id: string): number | null {
    const t = this.d.terminal(id), s = t?.asleep ? null : t?.session, { bridge, status, turn } = this.d.live(id);
    const works = s && (bridge === 'on' ? status !== 'idle' || turn !== null : s.state === 'running' || isWaiting(s) || !!s.compacting);
    if (!t || works) { this.#since.delete(id); return null; }
    const now = Date.now(), since = this.#since.get(id) ?? now;
    if (!s) { this.#since.delete(id); return now; }
    this.#since.set(id, since);
    return now - since >= WRITTEN_MS ? since : null;
  }
}
