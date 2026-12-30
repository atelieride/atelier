// What the field's menu chooses from, as main told it last: the commands of each session, the files of the window.
import type { Commands } from '@shared/chat/commands';
import { Each } from './each';

/** Of so many terminals at most. */
const MOST = 50;

export class Asked<T> {
  readonly #told = new Each<T>(MOST);
  readonly #last = new Each<{ at: number }>(MOST);

  /** `freshMs`: how long an answer is good for. */
  constructor(private readonly main: (id: string) => Promise<T | null>, private readonly freshMs = 0) {}

  readonly of = (id: string): T | undefined => this.#told.get(id);
  readonly on = (id: string, cb: () => void): () => void => this.#told.on(id, cb);

  /** What there is stays until there is an answer, the last question's. */
  ask(id: string): void {
    const was = this.#last.get(id), mine = { at: Date.now() };
    if (was && mine.at - was.at < this.freshMs) return;
    this.#last.set(id, mine);
    this.main(id).catch(() => null).then((its) => {
      if (this.#last.get(id) !== mine) return;
      if (its === null) this.#last.set(id, undefined); else this.#told.set(id, its);
    });
  }
}

export const commands = new Asked<Commands>((id) => window.atelier.chat.commands(id));

interface Entry { path: string; rel: string; root?: string }
export interface Files { files: readonly Entry[]; folders: readonly Entry[] }
/** Main reads them again after as long. */
const FRESH_MS = 15_000;
export const files = new Asked<Files>(async () => { const [all, folders] = await Promise.all([window.atelier.files.index(), window.atelier.files.folders()]); return { files: all, folders }; }, FRESH_MS);
