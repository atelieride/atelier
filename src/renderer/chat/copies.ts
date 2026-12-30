// What was copied last out of a chat's field, as it stood there. The clipboard has it whole, as text, for any program;
// pasted in a chat's field it is again what it was: a word for each long paste, the person's own words theirs. The
// clipboard doesn't say so itself: a web page could write that as well, and Claude would take its text for the person's.
import { windowStorage } from './draft';
import { isLong, savedPastes, standingIn, whole, type Stood } from './pastes';

const KEY = 'atelier.chat.copied';

export class Copies {
  private last: Stood & { all: string } | null = null;

  constructor(private readonly storage: Pick<Storage, 'setItem' | 'removeItem'> | null) {}

  /** It is copied from a field with those pastes. What the clipboard has for it. */
  take(text: string, pastes: Stood['pastes']): string {
    const its = { text, pastes: standingIn(text, pastes) };
    this.last = { ...its, all: whole(text, pastes).text };
    // The other windows hear it, and nothing of it stays there.
    try { this.storage?.setItem(KEY, JSON.stringify(its)); this.storage?.removeItem(KEY); } catch { /* there it is pasted as from anywhere else */ }
    return this.last.all;
  }

  /** What the clipboard has, as it stood in a field. Null: it is from elsewhere, or too long to stand there as it is. */
  find(all: string): Stood | null {
    const its = this.last;
    return its && its.all === all && !isLong(its.text) ? { text: its.text, pastes: its.pastes } : null;
  }

  /** Another window wrote to the storage. */
  heard(key: string | null, raw: string | null): void {
    if (key !== KEY || raw === null) return;
    try {
      const { text, pastes: saved } = JSON.parse(raw) as { text: string; pastes: unknown }, pastes = savedPastes(saved);
      this.last = { text, pastes, all: whole(text, pastes).text };
    } catch { /* none of ours: it has no text */ }
  }
}

export const copies = new Copies(windowStorage());
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('storage', (e) => copies.heard(e.key, e.newValue));
