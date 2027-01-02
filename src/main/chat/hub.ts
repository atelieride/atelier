// The conversations that windows look at: one follower for each terminal, shared by the windows that show it, and the
// thread that reads them all. Main never takes a transcript apart: it says when to read and passes on what came of it. What
// a session's bridge tells goes with it, in the order it all happened.
import type { Answered } from '@shared/chat/asks';
import type { FromBridge, Hello } from '@shared/chat/bridge';
import type { Changed } from '@shared/chat/did';
import type { ChatSearch, Found } from '@shared/chat/find';
import type { LiveEvent, LiveState } from '@shared/chat/live';
import type { ChatMarks } from '@shared/chat/marks';
import type { Mentioned } from '@shared/chat/mentions';
import type { Pending } from '@shared/chat/pending';
import type { Queued } from '@shared/chat/queue';
import type { ChatEvent, ChatItem, ChatPage, ChatPatch, ChatView } from '@shared/chat/types';
import { realHubFs } from '../background-fs';
import { reasonOf } from '../session-control/host';
import type { ChatTerminal } from './last';
import { gathered, Lives, type LivesDeps } from './lives';
import type { PendingMessages } from './pending';
import type { Asks, Was } from './asks';
import type { Call } from './file';
import type { ChatAnswers, ChatAsk, ChatMessage, ChatReply } from './reads';

export interface ChatWorker {
  postMessage(m: ChatMessage): void;
  on(ev: 'message' | 'error' | 'exit', cb: (x: unknown) => void): void;
  terminate(): Promise<number>;
}

export interface ChatDeps extends Pick<LivesDeps, 'without' | 'screen'> {
  /** The chat's setting; and that of the list of what a conversation names. */
  on(): boolean;
  lists(): boolean;
  terminal(id: string): ChatTerminal | undefined;
  /** Where the transcript of the terminal's session is now. */
  transcriptOf(t: ChatTerminal): string | null;
  /** The files seen to change while a command of the terminal's session ran. */
  changed(t: ChatTerminal): readonly Changed[];
  /** The messages that wait there. */
  pending: Pick<PendingMessages, 'of' | 'read' | 'rested' | 'undone'>;
  /** What Claude asks there. `heard`: a window shows it now. */
  asks: Pick<Asks, 'of' | 'heard'>;
  /** The calls of a session that were answered from here: the same list until there is one more. */
  answered(session: string): readonly Answered[];
  /** Since when nobody is at work on the terminal's conversation; null: somebody is. */
  rests(terminalId: string): number | null;
  home: string | null;
  /** A new thread (the one bundled next to the main process). */
  spawn: () => ChatWorker;
  emit(wcId: number, e: ChatEvent): void;
  /** A session's bridge told something, or went: `live` has it. */
  heard(terminalId: string): void;
  /** A window shows its conversation. */
  opened(terminalId: string): void;
  watch?(file: string, onChange: () => void): () => void;
  log?(message: string): void;
}

/** Changes come in bursts: one read for what comes within this. */
const GATHER_MS = 50;
/** Read all the same, for what nothing told. */
const POLL_MS = 2000;
/** A file expected any moment is looked for this often, for this long. */
const SOON_MS = 250, SOON_FOR = 5000;
/** The conversation before leaves its place to a new one with nothing in it yet after this. */
const LEAVE_MS = 500;
/** Claude Code writes the last of a conversation a moment after it went on in another: it is looked for this often, for so long. */
const END_MS = 50, END_FOR = 500;
/** Claude's words come in many small pieces: those that come within this are told together. */
const PIECES_MS = 8;
/** Whoever lists what it names is told this often at most that there may be more. */
const LIST_MS = 500;
/** Kept after the last window has left. */
const LINGER_MS = 60_000;
/** A thread that dies twice in this time isn't started again before as long has passed. */
const REST_MS = 60_000;
/** One that takes this long over an answer is stuck. */
const ANSWER_MS = 30_000;

const NONE = '[]';

class Failed extends Error { constructor(readonly missing: boolean, why: string) { super(why); } }
/** The thread died with the question, or nobody waits for its answer any more. */
class Gone extends Error {}

interface Follower {
  readonly id: string;
  t: ChatTerminal;
  /** The windows that show it; `ready` once they have their view: they are told what comes after it. */
  readonly windows: Map<number, { ready: boolean }>;
  /** The windows that list what it names, whether they show it or not; when they were last told that there may be more, and about to be. */
  readonly lists: Set<number>;
  listedAt: number;
  listing: ReturnType<typeof setTimeout> | null;
  /** The conversation as windows know it: the session it began with. */
  key: string;
  /** The session whose transcript is read, or awaited (since when). */
  session: string;
  since: number;
  /** The thread has it open. */
  open: boolean;
  failed: boolean;
  /** When that session was last heard of; and the one before it, while its file isn't open. */
  heard: number;
  after: number | null;
  seq: number;
  /** Where the file was at the last read. */
  path: string | null;
  /** A command is in Claude Code's own line, as far as that was read. */
  command: boolean;
  /** The files seen to change the thread knows of. */
  told: string;
  /** The answered calls it knows of. */
  answered?: readonly Answered[];
  watched: string | null;
  unwatch: () => void;
  /** The last read under way or done; `queued`: one more has yet to begin. */
  last: Promise<void>;
  queued: number;
  readAt: number;
  /** When something last said that there is more. */
  news: number;
  /** What its session's bridge told, not passed on yet. */
  pieces: LiveEvent[];
  passOn: ReturnType<typeof setTimeout> | null;
  due: ReturnType<typeof setTimeout> | null;
  poll: ReturnType<typeof setTimeout> | null;
  linger: ReturnType<typeof setTimeout> | null;
  gone: boolean;
}

export class ChatHub {
  private readonly followers = new Map<string, Follower>();
  private worker: ChatWorker | null = null;
  private readonly waiting = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void; late: ReturnType<typeof setTimeout> }>();
  private asks = 0;
  private diedAt = -Infinity;
  private notBefore = 0;
  private readonly lives: Lives;

  constructor(private readonly d: ChatDeps) {
    this.lives = new Lives({ without: (id) => d.without(id), screen: (id) => d.screen(id), told: (id, events) => this.heard(id, events) });
  }

  /** A terminal's bridge is there, or isn't any more (null). */
  bridge(terminalId: string, hello: Hello | null): void { if (!hello) this.lives.gone(terminalId); }
  said(terminalId: string, messages: readonly FromBridge[]): void { this.lives.said(terminalId, messages); }
  /** What a terminal's bridge told so far; without one, why. */
  live(terminalId: string): LiveState { return this.lives.of(terminalId); }
  /** What waits in a terminal is another, and nothing that was read says so. */
  waits(terminalId: string): void {
    const f = this.followers.get(terminalId);
    if (!f) return;
    this.passOn(f);
    this.tell(f, { terminalId, e: 'pending', key: f.key, seq: ++f.seq, pending: this.d.pending.of(terminalId) });
  }
  /** What Claude asks in a terminal is another. `was`: the one that has just gone. */
  asked(terminalId: string, was?: Was): void {
    const f = this.followers.get(terminalId);
    if (!f) return;
    this.passOn(f);
    this.tell(f, { terminalId, e: 'asks', key: f.key, seq: ++f.seq, asks: this.d.asks.of(terminalId), ...(was ? { was } : {}) });
    // Its call's row says so from now on, while it runs.
    if (was?.in === 'chat') this.kick(f);
  }

  /** Every list of terminals: other sessions in them, news of those there, and terminals that closed. */
  terminals(list: readonly ChatTerminal[]): void {
    const byId = new Map(list.map((t) => [t.id, t]));
    this.lives.terminals(new Set(byId.keys()));
    for (const f of [...this.followers.values()]) {
      const t = byId.get(f.id), was = f.t.session, is = t?.session;
      if (!t) { this.drop(f); continue; }
      f.t = t;
      if (!is) continue;
      const another = is.sessionId !== f.session;
      if (!another) f.heard = is.updatedAt;
      if (!another && was?.sessionId === is.sessionId && was.updatedAt === is.updatedAt) continue;
      f.news = Date.now();
      // Another session is followed at once even with nobody there: only now is it known what /clear left behind.
      if (another || this.wanted(f)) this.kick(f);
    }
  }

  /**
   * A window shows a terminal's conversation: its last turns (from the one it comes back to, `from`), then every change
   * is told. null: there is none.
   */
  async open(wcId: number, terminalId: string, from?: string): Promise<ChatView | null> {
    const t = this.d.on() ? this.d.terminal(terminalId) : undefined;
    const f = this.followers.get(terminalId) ?? (t?.session ? this.follow(t, t.session) : null);
    if (!t || !f) return null;
    this.d.opened(terminalId);
    const window = { ready: false };
    f.windows.set(wcId, window);
    this.stays(f);
    await this.read(f);
    const { page, went } = await this.last(f, from);
    if (went) this.waits(terminalId); else this.passOn(f);
    if (f.windows.get(wcId) !== window) return null;
    window.ready = true;
    this.d.asks.heard(terminalId);
    return this.view(f, page);
  }

  /** The window no longer shows it. No terminal: the window has gone, or loads another page. */
  close(wcId: number, terminalId?: string): void {
    for (const f of [...this.followers.values()]) {
      if (terminalId !== undefined && f.id !== terminalId) continue;
      const listed = terminalId === undefined && f.lists.delete(wcId);
      if ((f.windows.delete(wcId) || listed) && !this.wanted(f)) this.leave(f);
    }
  }

  /**
   * The files and links a terminal's conversation names, or what is new of them since `next`: from now on the window is told
   * when there may be more. That doesn't show the conversation to anybody. Null: there is none.
   */
  async mentioned(wcId: number, terminalId: string, next?: string): Promise<Mentioned | null> {
    const t = this.d.on() && this.d.lists() ? this.d.terminal(terminalId) : undefined;
    const f = t && (this.followers.get(terminalId) ?? (t.session ? this.follow(t, t.session) : null));
    if (!f) { this.mentionedClose(wcId, terminalId); return null; }
    const followed = this.wanted(f);
    f.lists.add(wcId);
    this.stays(f);
    if (!followed || !f.open) await this.read(f);
    if (!f.lists.has(wcId)) return null;
    // Not now: what the window has of this conversation is still so.
    const none: Mentioned = { key: f.key, rows: [], next: next ?? '', done: true, ...(f.failed ? { unreadable: true } : {}) };
    if (!f.open) return none;
    // What the only one that lists it was about to be told of is in its answer.
    if (f.lists.size === 1) this.quiet(f);
    const key = f.key, its = await this.ask(f, { ask: 'mentioned', ...(next === undefined ? {} : { next }) }).catch(() => null);
    // Another conversation came meanwhile, or the thread died: that is told as soon as it is read.
    return its && f.key === key ? { key, ...its } : none;
  }

  /** The window lists it no longer. */
  mentionedClose(wcId: number, terminalId: string): void {
    const f = this.followers.get(terminalId);
    if (f?.lists.delete(wcId) && !this.wanted(f)) this.leave(f);
  }

  older(wcId: number, terminalId: string, key: string, before: string): Promise<ChatPage | null> {
    return this.page(wcId, terminalId, key, { ask: 'older', before });
  }

  /** The turns after one that ends a page apart from the last ones. */
  newer(wcId: number, terminalId: string, key: string, after: string): Promise<ChatPage | null> {
    return this.page(wcId, terminalId, key, { ask: 'newer', after });
  }

  /** A turn, wherever it is, and those around it. */
  around(wcId: number, terminalId: string, key: string, turn: string, row?: string): Promise<ChatPage | null> {
    return this.page(wcId, terminalId, key, { ask: 'around', turn, ...(row === undefined ? {} : { row }) });
  }

  /** A row with nothing cut. */
  whole(wcId: number, terminalId: string, key: string, item: string): Promise<ChatItem | null> {
    return this.of(wcId, terminalId, key, { ask: 'whole', item });
  }

  /** Whether a window shows a terminal's conversation. */
  shows(terminalId: string): boolean { return (this.followers.get(terminalId)?.windows.size ?? 0) > 0; }

  /** Claude's calls there that have no result yet, as they were made; none where nobody reads the conversation. */
  async calls(terminalId: string): Promise<readonly Call[]> {
    const f = this.followers.get(terminalId);
    return f?.open ? this.ask(f, { ask: 'calls' }) : [];
  }

  /** More of the rows that say what a window looks for. */
  find(wcId: number, terminalId: string, key: string, search: ChatSearch): Promise<Found | null> {
    return this.of(wcId, terminalId, key, { ask: 'find', window: wcId, search });
  }

  /** A picture of a prompt, as a data URL. */
  async image(wcId: number, terminalId: string, key: string, image: string): Promise<string | null> {
    const found = await this.of(wcId, terminalId, key, { ask: 'image', image });
    return found && `data:${found.mime};base64,${found.data}`;
  }

  /** The prompts of all of it, then which of them changed files, a little at a time (`next`): nothing is looked for that nobody asks. */
  marks(wcId: number, terminalId: string, key: string, next?: string): Promise<ChatMarks | null> {
    return this.of(wcId, terminalId, key, { ask: 'marks', ...(next === undefined ? {} : { next }) });
  }

  /** Nothing is read any more, nor kept: Atelier quits, or the chat is turned off. */
  dispose(): void {
    for (const f of [...this.followers.values()]) this.drop(f);
    this.lives.clear();
  }

  // --- One conversation --------------------------------------------------------------------------------------------

  /** Some window follows it. */
  private wanted(f: Follower): boolean { return f.windows.size > 0 || f.lists.size > 0; }

  private stays(f: Follower): void {
    if (f.linger) clearTimeout(f.linger);
    f.linger = null;
  }

  private follow(t: ChatTerminal, s: { sessionId: string; updatedAt: number }): Follower {
    const now = Date.now();
    const f: Follower = {
      id: t.id, t, windows: new Map(), lists: new Set(), listedAt: -Infinity, listing: null, key: s.sessionId, session: s.sessionId, since: now, open: false, failed: false, heard: s.updatedAt, after: null, seq: 0,
      path: null, command: false, told: NONE, watched: null, unwatch: () => {}, last: Promise.resolve(), queued: 0, readAt: -Infinity, news: now, pieces: [], passOn: null, due: null, poll: null, linger: null, gone: false
    };
    this.followers.set(t.id, f);
    this.lives.watch(t.id);
    return f;
  }

  private async page(wcId: number, terminalId: string, key: string, m: Extract<ChatAsk, { ask: 'older' | 'newer' | 'around' }>): Promise<ChatPage | null> {
    const page = await this.of(wcId, terminalId, key, m), f = this.followers.get(terminalId);
    // What those turns did elsewhere comes after them.
    if (page && f) this.kick(f);
    return page;
  }

  /** A question about it from one of the windows that have it. */
  private async of<A extends ChatAsk>(wcId: number, terminalId: string, key: string, m: A): Promise<ChatAnswers[A['ask']] | null> {
    const f = this.followers.get(terminalId);
    return f?.windows.get(wcId)?.ready && f.key === key && f.open ? this.ask(f, m).catch(() => null) : null;
  }

  /** There is something to read. */
  private kick(f: Follower): void {
    if (f.due || f.queued > 0) return;
    const wait = f.readAt + GATHER_MS - Date.now();
    if (wait <= 0) void this.read(f); else f.due = setTimeout(() => { f.due = null; void this.read(f); }, wait);
  }

  /** Reads what there is now, after what is being read. */
  private read(f: Follower): Promise<void> {
    f.queued++;
    return f.last = f.last.then(async () => {
      f.queued--;
      f.readAt = Date.now();
      if (!f.gone) await this.once(f).catch((e) => { if (!(e instanceof Gone)) this.d.log?.(`chat: terminal ${f.id}: ${reasonOf(e)}`); });
      this.arm(f);
    });
  }

  private async once(f: Follower): Promise<void> {
    if (f.open && this.left(f)) await this.end(f);
    const s = f.t.session;
    if (s && s.sessionId !== f.session) {
      if (f.open) f.after = f.heard;
      Object.assign(f, { session: s.sessionId, heard: s.updatedAt, since: Date.now(), open: false, failed: false, path: null });
    }
    if (s) f.path = this.d.transcriptOf(f.t);
    if (f.path === null) return;
    if (f.open) {
      const changed = this.d.changed(f.t), told = JSON.stringify(changed), rested = this.d.pending.rested(f.id), rests = this.d.rests(f.id), answered = this.d.answered(f.session);
      const grown = await this.ask(f, { ask: 'grown', path: f.path, ...(told === f.told ? {} : { changed }), ...(rested === null ? {} : { rested }), ...(rests === null ? {} : { rests }), ...(answered === f.answered ? {} : { answered }) });
      Object.assign(f, { told, answered });
      if ('patches' in grown) {
        this.grew(f, grown.patches, grown.line);
        if (grown.more && f.windows.size > 0) this.kick(f);
        return;
      }
      f.open = false;
      f.news = Date.now();
    }
    await this.begin(f, f.path);
  }

  /** Another conversation has this one's place. */
  private left(f: Follower): boolean { return !!f.t.session && f.t.session.sessionId !== f.session; }

  /**
   * The last written in it then, which nobody reads later, tells what went in there. If a command in line led elsewhere, that it
   * left the line is written with it.
   */
  private async end(f: Follower): Promise<void> {
    for (const until = Date.now() + END_FOR; ;) {
      const grown = await this.ask(f, { ask: 'grown', path: f.path! });
      if ('patches' in grown) this.grew(f, grown.patches, grown.line);
      if (!f.command || Date.now() >= until) return;
      await new Promise((r) => { setTimeout(r, END_MS); });
    }
  }

  /** What waits there hears of what was read; `afresh`: its file was only just opened. */
  private became(f: Follower, turns: Parameters<PendingMessages['read']>[1], line?: Queued[], afresh?: true): Pending[] | null {
    if (line) f.command = line.some((q) => !q.gone && q.text === null);
    return this.d.pending.read(f.id, turns, line, this.left(f) ? 'before' : afresh ? 'afresh' : undefined);
  }

  /** Opens the transcript of the session there is now. */
  private async begin(f: Follower, path: string): Promise<void> {
    let goesOn: ChatPatch[] | null, line: Queued[];
    const rests = this.d.rests(f.id);
    try {
      ({ goesOn, line } = await this.ask(f, { ask: 'open', path, root: f.t.projectRoot, home: this.d.home, ...(f.after === null ? {} : { after: f.after }), ...(rests === null ? {} : { rests }), answered: f.answered = this.d.answered(f.session) }));
    } catch (e) {
      if (!(e instanceof Failed)) throw e;
      if (!e.missing) this.unreadable(f, e.message);
      // Nothing said in it yet. Right after /clear its file may be a moment late.
      else if (f.key !== f.session && Date.now() - f.since >= LEAVE_MS) await this.another(f);
      return;
    }
    Object.assign(f, { open: true, failed: false, after: null, told: NONE });
    this.lists(f);
    this.unwatch(f);
    if (goesOn && f.key !== f.session) this.grew(f, goesOn, line, true);
    else {
      this.became(f, [], line, true);
      await (f.key === f.session ? this.show(f) : this.another(f));
    }
    // The names of what began long before the last turns come after them.
    this.kick(f);
  }

  /** Its last turns; and whether a message that waited here is found in them (`went`): it may have gone in while nobody read. */
  private async last(f: Follower, from?: string): Promise<{ page: ChatPage | null; went: boolean }> {
    const page = f.open ? await this.ask(f, { ask: 'last', ...(from === undefined ? {} : { from }) }).catch(() => null) : null;
    return { page, went: page !== null && this.became(f, page.turns.map((turn) => ({ turn, items: turn.items }))) !== null };
  }

  /** All of it, as it is once `page` is here. What was told till then is in it: the thread answers in order. */
  private view(f: Follower, page: ChatPage | null): ChatView {
    const live = this.lives.of(f.id), undone = live.undone ?? this.d.pending.undone(f.id);
    return { key: f.key, seq: f.seq, live: { ...live, undone }, pending: this.d.pending.of(f.id), asks: this.d.asks.of(f.id), ...(page ?? { turns: [], older: false }), ...(f.failed ? { unreadable: true } : {}) };
  }

  /** The conversation there is another. */
  private another(f: Follower): Promise<void> {
    f.key = f.session;
    this.lives.another(f.id);
    return this.show(f);
  }

  private async show(f: Follower): Promise<void> {
    if (![...f.windows.values()].some((w) => w.ready)) return;
    const { page } = await this.last(f);
    this.passOn(f);
    // After whatever was told while its page was read: a window takes nothing with a number it has had.
    f.seq++;
    this.tell(f, { terminalId: f.id, e: 'view', view: this.view(f, page) });
  }

  /** `line`: what is in Claude Code's own now, and what left it. */
  private grew(f: Follower, patches: ChatPatch[], line?: Queued[], afresh?: true): void {
    const pending = this.became(f, patches, line, afresh);
    if (patches.length > 0) this.lists(f);
    if (patches.length === 0 && !pending) return;
    this.passOn(f);
    this.tell(f, { terminalId: f.id, e: 'grown', key: f.key, seq: ++f.seq, patches, ...(pending ? { pending } : {}) });
  }

  private unreadable(f: Follower, why: string): void {
    if (f.failed) return;
    f.failed = true;
    this.lists(f);
    this.d.log?.(`chat: terminal ${f.id}: its transcript can't be read (${why})`);
    if (f.key !== f.session) void this.another(f); else this.tell(f, { terminalId: f.id, e: 'unreadable', key: f.key, seq: ++f.seq });
  }

  /** A bridge told something: whoever has the conversation is told a moment later, or before the rows that come meanwhile. */
  private heard(id: string, events: readonly LiveEvent[]): void {
    this.d.heard(id);
    const f = this.followers.get(id);
    if (!f) return;
    f.pieces.push(...events);
    f.passOn ??= setTimeout(() => this.passOn(f), PIECES_MS);
  }

  private passOn(f: Follower): void {
    f.passOn = null;
    if (f.pieces.length === 0) return;
    const events = gathered(f.pieces);
    f.pieces = [];
    this.tell(f, { terminalId: f.id, e: 'live', key: f.key, seq: ++f.seq, events });
  }

  private tell(f: Follower, e: ChatEvent): void {
    for (const [wcId, w] of f.windows) if (w.ready) this.d.emit(wcId, e);
  }

  /** What it names may be more now, or another conversation's. */
  private lists(f: Follower): void {
    if (f.listing || f.lists.size === 0) return;
    f.listing = setTimeout(() => {
      f.listing = null;
      f.listedAt = Date.now();
      for (const wcId of f.lists) this.d.emit(wcId, { terminalId: f.id, e: 'mentioned' });
    }, Math.max(0, f.listedAt + LIST_MS - Date.now()));
  }

  private quiet(f: Follower): void {
    if (f.listing) clearTimeout(f.listing);
    f.listing = null;
  }

  /** What will say that there is more: the file itself, and time. */
  private arm(f: Follower): void {
    if (f.poll) clearTimeout(f.poll);
    f.poll = null;
    if (!this.wanted(f)) return;
    if (f.open && f.watched !== f.path) {
      this.unwatch(f);
      f.watched = f.path;
      f.unwatch = (this.d.watch ?? realHubFs.watch)(f.path!, () => this.kick(f));
    }
    f.poll = setTimeout(() => void this.read(f), !f.open && Date.now() - f.news < SOON_FOR ? SOON_MS : POLL_MS);
  }

  private unwatch(f: Follower): void {
    f.unwatch();
    f.unwatch = () => {};
    f.watched = null;
  }

  /** Nobody looks: nothing is read any more, and what was is kept for a while. */
  private leave(f: Follower): void {
    this.unwatch(f);
    this.quiet(f);
    for (const timer of [f.due, f.poll]) if (timer) clearTimeout(timer);
    f.due = f.poll = null;
    f.linger = setTimeout(() => this.drop(f), LINGER_MS);
    f.linger.unref?.();
  }

  private drop(f: Follower): void {
    f.windows.clear();
    f.lists.clear();
    this.leave(f);
    clearTimeout(f.linger!);
    f.gone = true;
    this.followers.delete(f.id);
    if (this.followers.size > 0) { void this.ask(f, { ask: 'close' }).catch(() => undefined); return; }
    const w = this.worker;
    this.worker = null;
    this.forget();
    void w?.terminate().catch(() => undefined);
  }

  // --- The thread --------------------------------------------------------------------------------------------------

  private ask<A extends ChatAsk>(f: Follower, m: A): Promise<ChatAnswers[A['ask']]> {
    return new Promise((resolve, reject) => {
      if (f.gone && m.ask !== 'close') { reject(new Gone()); return; }
      if (!this.worker && Date.now() < this.notBefore) { reject(new Failed(false, 'the reader stopped twice in a row')); return; }
      const id = ++this.asks, w = this.worker ??= this.start();
      const late = setTimeout(() => { this.died(w, new Error('it gave no answer')); void w.terminate().catch(() => undefined); }, ANSWER_MS);
      late.unref?.();
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, late });
      w.postMessage({ id, chat: f.id, ...m });
    });
  }

  private start(): ChatWorker {
    const w = this.d.spawn();
    w.on('message', (x) => {
      const r = x as ChatReply, asked = this.waiting.get(r.id);
      if (!asked) return;
      this.waiting.delete(r.id);
      clearTimeout(asked.late);
      if ('failed' in r) asked.reject(new Failed(r.failed === 'missing', r.why)); else asked.resolve(r.value);
    });
    for (const ev of ['error', 'exit'] as const) w.on(ev, (e) => this.died(w, e));
    return w;
  }

  private died(w: ChatWorker, e: unknown): void {
    if (this.worker !== w) return;
    this.worker = null;
    const now = Date.now();
    this.notBefore = now - this.diedAt < REST_MS ? now + REST_MS : 0;
    this.diedAt = now;
    this.d.log?.(`chat: the reader stopped (${reasonOf(e)})`);
    for (const f of this.followers.values()) { f.open = false; if (this.wanted(f)) void this.read(f); }
    this.forget();
  }

  private forget(): void {
    const asked = [...this.waiting.values()];
    this.waiting.clear();
    for (const a of asked) { clearTimeout(a.late); a.reject(new Gone()); }
  }
}
