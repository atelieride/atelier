// The conversation of a terminal whose Claude is over: what its chat goes on showing above the shell it left, and what is
// resumed there. Between two conversations of one Claude (a /clear) there is no session either, for as long as whatever it
// runs then takes: over is only what is sure to be. A message for the next one would start the last one again.
import { DraftTracker, typesSomething } from '@shared/drafts';
import type { OverSession, TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { isClaudeProcess, isShell } from '@shared/shells';

/** As it is kept: `empty`, nothing was said in it. */
export interface LastSession extends Omit<OverSession, 'comes' | 'sessionId'> { sessionId: string; empty?: true }

export interface LastDeps {
  on(): boolean;
  /** New sessions open with their chat in front. */
  first(): boolean;
  /** A terminal's program is taken for its shell for as long as no session is there (Windows). */
  guessed: boolean;
  book: { get(id: string): LastSession | undefined; set(id: string, s: LastSession | null): void };
  /** What is in front there is as of up to a second ago. */
  terminal(id: string): TerminalInfo | undefined;
  /** Whether nothing runs from a terminal's shell now; whether no Claude does. False where it can't be told. */
  alone(id: string): Promise<boolean>;
  left(id: string): Promise<boolean>;
  /** Whether a terminal's shell waits for the rest of a command: its prompt says that. */
  open(id: string): Promise<boolean>;
  /** Whether Claude's own prompt is on a terminal's screen: it asks nothing. */
  ready(id: string): Promise<boolean>;
  /** What `apply` says is another. */
  changed(): void;
  /** What waits to be sent in the first goes with its conversation to the second. */
  moves(from: string, to: string): void;
  /** The one that was being started there won't come. */
  nothing(id: string): void;
}

/** A terminal as the conversations are read: with its last session where its Claude is over. */
export type ChatTerminal = Pick<TerminalInfo, 'id' | 'projectRoot' | 'cwd'> & { session: Pick<SessionInfo, 'sessionId' | 'updatedAt' | 'cwd'> | null };

/** `between`: another session may come by itself; `comes`: a command that starts one there was given (null: a new one). */
export interface Last extends Omit<LastSession, 'sessionId'> { sessionId: string | null; is: 'between' | 'over' | 'comes' }

/**
 * A terminal without the session it had. `seen`: this Atelier saw it end, or nothing but its start was typed there. `other`:
 * something else than its shell was told to be in front since that session was there: a shell that is, now, is back. `look`:
 * when to look whether it is over, if nothing tells before; Infinity: something will.
 */
interface Gone { since: number; over: boolean; seen: boolean; other: boolean; look: number }

/** Another session is there within this, or something else than Claude in front is what comes after it; and, where its processes are looked at, how often. */
const BETWEEN_MS = 2000, AGAIN_MS = 1000, SELDOM_MS = 60_000;
/** To start it again: the Claude that is there leaves, the command is typed in its shell, and another begins; each within so long. */
const STEPS = { leaves: 10_000, types: 15_000, begins: 32_000 } as const;
/** One whose Claude is there and hasn't begun is looked at again after this. */
const STAYS_MS = 5000;
/** What is in front is told this late. A Claude that dies is noticed this late: what is typed meanwhile is the shell's. */
const TOLD_MS = 1500, NOTICED_MS = 3000;

/**
 * How far the start of a Claude is. `there`: that Claude was seen in front. `setUp`: its worktree is set up first, or was
 * just now: whether that went well only a Claude in front says. `unsaid`: nothing tells when that is over, as atelierds of
 * old don't. `every`: how long after a look the next one is.
 */
interface Coming { step: keyof typeof STEPS; until: number; there?: true; setUp?: 'now' | 'unsaid' | 'over'; every?: number }

export class LastSessions {
  readonly #gone = new Map<string, Gone>();
  /** Where a command that starts Claude was given. */
  readonly #comes = new Map<string, Coming>();
  /** Of those, the terminals made for a new session: there is nothing else to say of it. */
  readonly #new = new Map<string, { title: string; cwd: string }>();
  /** Those that open with their chat in front, and that no window has shown yet. */
  readonly #opens = new Set<string>();
  /** Those whose last conversation goes on in another terminal. */
  readonly #elsewhere = new Set<string>();
  /** The transcripts of conversations no session was there for yet. */
  readonly #paths = new Map<string, string>();
  /** What is written and not sent, or run, in each terminal; and when something was last typed there. */
  readonly #drafts = new DraftTracker();
  readonly #typed = new Map<string, number>();
  #all: readonly TerminalInfo[] = [];
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly d: LastDeps) {}

  /** Every list of terminals. */
  terminals(all: readonly TerminalInfo[]): void {
    if (!this.d.on()) return;
    const now = Date.now(), ids = new Set(all.map((t) => t.id)), live = new Set(all.flatMap((t) => t.session?.sessionId ?? []));
    for (const t of this.#all) if (!ids.has(t.id)) this.#forget(t.id);
    for (const t of all) {
      const s = t.session, comes = this.#comes.get(t.id);
      if (s) {
        if (comes && comes.step !== 'leaves') this.#comes.delete(t.id);
        for (const x of [this.#gone, this.#elsewhere, this.#paths, this.#new]) x.delete(t.id);
        this.d.book.set(t.id, { sessionId: s.sessionId, title: t.title, cwd: s.cwd ?? t.cwd, ...(s.lastMessageAt === null ? { empty: true } : {}) });
        continue;
      }
      if (comes?.step === 'begins') this.#starts(t, comes);
      const its = this.d.book.get(t.id);
      if (!its) continue;
      if (live.has(its.sessionId)) { this.#leaves(t.id); continue; }
      if (comes?.step === 'leaves') this.#step(t.id, 'types');
      const was = this.#all.find((x) => x.id === t.id), g = this.#gone.get(t.id) ?? { since: now, over: false, seen: !!was?.session, other: !was?.session || !isShell(was.foreground), look: now + BETWEEN_MS };
      if (!this.#gone.has(t.id)) {
        this.#gone.set(t.id, g);
        // What was in Claude's own field went with it.
        if (now - (this.#typed.get(t.id) ?? 0) > NOTICED_MS) this.#drafts.forget(t.id);
      }
      g.other ||= !isShell(t.foreground);
      if (!this.d.guessed && !g.over) this.#sees(g, t.foreground);
    }
    this.#all = all;
    this.#wait();
  }

  /** There is no Claude in this terminal any more, for sure. */
  ended(id: string): void {
    const g = this.#gone.get(id);
    if (!g || g.over) return;
    g.over = true;
    this.d.changed();
  }

  /** A command that starts Claude there was given. `its`: the conversation of a terminal made to go on with it. */
  comes(id: string, its?: LastSession & { path: string | null }): void {
    if (!this.d.on()) return;
    const now = Date.now(), before = its ? [...this.#gone.keys()].filter((x) => x !== id && this.d.book.get(x)?.sessionId === its.sessionId) : [];
    if (its) {
      const { path, ...last } = its;
      this.d.book.set(id, last);
      if (path !== null) this.#paths.set(id, path);
      this.#gone.set(id, { since: now, over: false, seen: true, other: false, look: now + BETWEEN_MS });
    }
    // A terminal made for it runs its command by itself.
    this.#step(id, its ? 'begins' : this.#gone.has(id) ? 'types' : 'leaves');
    for (const from of before) {
      this.d.moves(from, id);
      this.#leaves(from);
    }
    this.#wait();
    if (this.#gone.has(id)) this.d.changed();
  }

  /** A new session was started in a terminal made for it: with its chat in front, if that is how they open. `setUp`: once its worktree is set up. */
  begins(t: TerminalInfo, setUp = false): void {
    if (!this.opens(t.id)) return;
    this.#new.set(t.id, { title: t.title, cwd: t.cwd });
    this.#step(t.id, 'begins');
    if (t.settingUp || setUp) this.#comes.get(t.id)!.setUp = t.settingUp ? 'now' : 'unsaid';
    this.#wait();
    this.d.changed();
  }

  /** What is in this terminal, made just now, opens with its chat in front, if that is how they open. */
  opens(id: string): boolean {
    if (!this.d.on() || !this.d.first()) return false;
    this.#opens.add(id);
    return true;
  }

  /** A window shows its chat: from now on the person's own choice is what counts. */
  shown(id: string): void { if (this.#opens.delete(id)) this.d.changed(); }

  /** What was given there won't start it. */
  comesNot(id: string): void { if (this.#never(id)) this.d.changed(); }

  /** What becomes of the last session of a terminal that has none now, or was told to leave. */
  of(id: string): Last | null {
    const g = this.#gone.get(id), comes = this.#comes.get(id);
    if (comes?.setUp) return null;
    const its = this.#new.get(id);
    if (its) return { ...its, sessionId: null, is: 'comes' };
    const last = g || comes ? this.d.book.get(id) : undefined;
    return last ? { ...last, is: comes ? 'comes' : g!.over ? 'over' : 'between' } : null;
  }

  /** Where the transcript of a terminal's conversation is, when no session of it was there yet; null: there is none. */
  path(id: string): string | null | undefined { return this.#new.has(id) ? null : this.#paths.get(id); }

  as(t: TerminalInfo): ChatTerminal {
    const begins = this.#new.get(t.id);
    if (begins && !t.session) return { id: t.id, projectRoot: t.projectRoot, cwd: t.cwd, session: { sessionId: `new:${t.id}`, cwd: begins.cwd, updatedAt: 0 } };
    const its = t.session || !this.d.on() ? undefined : this.d.book.get(t.id);
    return its ? { id: t.id, projectRoot: t.projectRoot, cwd: t.cwd, session: { sessionId: its.sessionId, cwd: its.cwd, updatedAt: 0 } } : t;
  }

  /** The list as windows get it. */
  apply(list: TerminalInfo[]): TerminalInfo[] {
    if ([this.#gone, this.#elsewhere, this.#new, this.#opens].every((x) => x.size === 0)) return list;
    return list.map((t) => (this.#opens.has(t.id) ? { ...this.#told(t), opens: 'chat' } : this.#told(t)));
  }
  #told(t: TerminalInfo): TerminalInfo {
    if (t.session) return t;
    if (this.#elsewhere.has(t.id)) return { ...t, over: null };
    const last = this.of(t.id);
    return last && last.is !== 'between' ? { ...t, over: { sessionId: last.sessionId, title: last.title, cwd: last.cwd, ...(last.is === 'comes' ? { comes: true } : {}) } } : t;
  }

  /** What goes into a terminal, from anybody. */
  typed(id: string, data: string): void {
    if (!this.d.on()) return;
    this.#drafts.note(id, data);
    if (typesSomething(data)) this.#typed.set(id, Date.now());
    const comes = this.#comes.get(id);
    if (comes?.step === 'types' && data.includes('\r')) { this.#step(id, 'begins'); this.#wait(); }
    // An answer to what it asked, maybe.
    if (comes?.every) { Object.assign(comes, { every: undefined, until: Math.min(comes.until, Date.now() + STAYS_MS) }); this.#wait(); }
  }

  /** Whether the shell Claude left waits for a command, with nothing written on its line. */
  async free(id: string): Promise<boolean> {
    const g = this.#gone.get(id), typed = this.#typed.get(id) ?? 0;
    if (!g?.seen) return false;
    // What a command just given there runs isn't in front yet, as far as it is told.
    const late = typed >= g.since ? typed + TOLD_MS - Date.now() : 0;
    if (late > 0) await new Promise<void>((r) => { setTimeout(r, late).unref?.(); });
    const free = () => {
      const t = this.d.terminal(id);
      return this.#gone.get(id) === g && !!t && !t.session && isShell(t.foreground) && !this.#drafts.has(id);
    };
    // Its own prompt was there as Claude left; after what somebody typed another may be, for the rest of that.
    return free() && (typed < g.since || (!await this.d.open(id).catch(() => true) && free())) && (!this.d.guessed || (await this.d.alone(id) && free()));
  }

  /** The chat is turned off: what comes after isn't heard of, and these may not be the last ones any more. */
  off(): void {
    for (const t of this.#all) { this.d.book.set(t.id, null); this.#forget(t.id); }
    this.#all = [];
    this.#wait();
  }

  /** What is in front of a terminal says whether its Claude is over: not while it is Claude, whatever it is at. */
  #sees(g: Gone, front: string): void {
    const now = Date.now();
    g.over = !isClaudeProcess(front) && ((g.other && isShell(front)) || now >= g.since + BETWEEN_MS);
    g.look = isClaudeProcess(front) ? Infinity : g.since + BETWEEN_MS;
  }

  /** Its processes say it, where its shell is always said to be in front. */
  async #looks(id: string, g: Gone): Promise<void> {
    const left = await this.d.left(id);
    if (this.#gone.get(id) !== g || g.over) return;
    if (left) { this.ended(id); return; }
    // Twice as long after each look.
    const now = Date.now();
    g.look = now + Math.min(now - g.since - AGAIN_MS, SELDOM_MS);
    this.#wait();
  }

  #step(id: string, step: keyof typeof STEPS): void { this.#comes.set(id, { step, until: Date.now() + STEPS[step] }); }

  /** What is in front of a terminal says how the start there goes: its time begins once its worktree is there, and a Claude that has gone won't begin. */
  #starts(t: TerminalInfo, c: Coming): void {
    if (t.settingUp) return;
    if (isClaudeProcess(t.foreground)) { if (c.setUp) this.#step(t.id, 'begins'); this.#comes.get(t.id)!.there = true; }
    else if (c.setUp) { if (c.setUp === 'now') Object.assign(c, { setUp: 'over', until: Date.now() + STEPS.begins }); }
    else if (c.there && isShell(t.foreground)) this.#never(t.id);
  }

  /**
   * It hasn't begun in its time. While its Claude is there it may ask something first: whether to trust a folder, an account.
   * One that is at its prompt has begun, and tells nobody: its hooks are off. Before Claude, what runs there sets its worktree up.
   */
  async #late(id: string, c: Coming): Promise<void> {
    const t = this.d.terminal(id), there = async () => (this.d.guessed ? !await this.d.left(id) : isClaudeProcess(t!.foreground));
    const waits = !!t && (!!t.settingUp || (await there() ? !await this.d.ready(id).catch(() => false) : c.setUp === 'unsaid' && !await this.d.alone(id)));
    if (this.#comes.get(id) !== c) return;
    if (waits) c.until = Date.now() + (c.every = Math.min(2 * (c.every ?? STAYS_MS / 2), SELDOM_MS)); else this.comesNot(id);
    this.#wait();
  }

  /** Nothing begins there any more. */
  #never(id: string): boolean {
    if (this.#new.delete(id)) this.#opens.delete(id);
    if (!this.#comes.delete(id)) return false;
    this.d.nothing(id);
    return true;
  }

  /** Its conversation is another terminal's from now on, also once that one ends too. */
  #leaves(id: string): void {
    this.#forget(id);
    this.d.book.set(id, null);
    this.#elsewhere.add(id);
  }

  #forget(id: string): void {
    for (const x of [this.#gone, this.#comes, this.#new, this.#opens, this.#elsewhere, this.#paths, this.#typed]) x.delete(id);
    this.#drafts.forget(id);
  }

  /** For the first of those that may still have another session, or that is given up. */
  #wait(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    const next = Math.min(...[...this.#gone.values()].filter((g) => !g.over).map((g) => g.look), ...[...this.#comes.values()].map((c) => c.until));
    if (next === Infinity) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      const now = Date.now();
      let changes = false;
      for (const [id, g] of this.#gone) {
        if (g.over || now < g.look) continue;
        g.look = Infinity;
        if (this.d.guessed) void this.#looks(id, g).catch(() => {}); else changes = g.over = true;
      }
      for (const [id, c] of this.#comes) {
        if (now < c.until) continue;
        if (c.step !== 'begins') { changes = this.#never(id) || changes; continue; }
        c.until = Infinity;
        void this.#late(id, c).catch(() => { c.until = Date.now() + STAYS_MS; this.#wait(); });
      }
      if (changes) this.d.changed();
      this.#wait();
    }, next - Date.now());
    this.#timer.unref?.();
  }
}
