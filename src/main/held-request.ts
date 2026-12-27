// A request Claude makes while a message sits unsent in its prompt takes no keys: they go on with the message, and the
// dialog says so on a row of its own. No hook tells: it is on the screen only. So the screen is read once a request is
// drawn where something was typed and not sent, and again whenever more is typed there, and the list says which
// requests wait for that message.
import { DraftTracker, typesSomething } from '@shared/drafts';
import type { TerminalInfo } from '@shared/protocol';
import { isWaiting } from '@shared/session-view';
import { heldByMessage } from './remote/prompt';

/** The dialog is on the screen this soon after its hook. */
const DRAWN_MS = 500;
/** The keys are in the prompt, and the dialog follows them, this soon after the last one. */
const TYPED_MS = 400;

interface Request { key: string; held: boolean; timer: ReturnType<typeof setTimeout> | null; look: number }

export class HeldRequests {
  private readonly requests = new Map<string, Request>();
  private readonly drafts = new DraftTracker();

  constructor(private readonly o: {
    /** A terminal's screen, as text rows. */
    screen(id: string): Promise<string[]>;
    /** What `apply` says changed. */
    changed(): void;
  }) {}

  /** The sessions as they are now: one that starts to wait, or for something else, is looked at if a message may be there. */
  listed(list: readonly TerminalInfo[]): void {
    const ids = new Set(list.map((t) => t.id));
    for (const id of this.drafts.ids()) if (!ids.has(id)) this.drafts.forget(id);
    const waiting = new Map(list.flatMap((t) => (!t.asleep && isWaiting(t.session) ? [[t.id, `${t.session!.sessionId} ${t.session!.activity}`] as const] : [])));
    for (const [id, r] of [...this.requests]) if (waiting.get(id) !== r.key) this.forget(id);
    for (const [id, key] of waiting) {
      if (this.requests.has(id)) continue;
      this.requests.set(id, { key, held: false, timer: null, look: 0 });
      if (this.drafts.has(id)) this.lookIn(id, DRAWN_MS);
    }
  }

  /** What a terminal is sent. */
  input(id: string, data: string): void {
    const r = this.requests.get(id);
    this.drafts.note(id, data, !!r && !r.held);
    // Text, or a control key that edits the prompt (Ctrl+U, Ctrl+S…); not a report of the terminal's.
    if (r && (typesSomething(data) || data < '\x1b')) this.lookIn(id, TYPED_MS);
  }

  /** The list, with the requests a message holds up marked. */
  apply(list: TerminalInfo[]): TerminalInfo[] {
    if (![...this.requests.values()].some((r) => r.held)) return list;
    return list.map((t) => (t.session && this.requests.get(t.id)?.held ? { ...t, session: { ...t.session, held: true } } : t));
  }

  private forget(id: string): void {
    const r = this.requests.get(id);
    if (r?.timer) clearTimeout(r.timer);
    this.requests.delete(id);
  }

  private lookIn(id: string, ms: number): void {
    const r = this.requests.get(id)!;
    if (r.timer) clearTimeout(r.timer);
    r.timer = setTimeout(() => { r.timer = null; void this.look(id, r); }, ms);
    r.timer.unref?.();
  }

  private async look(id: string, r: Request): Promise<void> {
    const mine = ++r.look;
    let held: boolean;
    // No screen to read (atelierd gone, the terminal closed): as it was.
    try { held = heldByMessage(await this.o.screen(id)); } catch { return; }
    if (this.requests.get(id) !== r || r.look !== mine || r.held === held) return;
    r.held = held;
    this.o.changed();
  }
}
