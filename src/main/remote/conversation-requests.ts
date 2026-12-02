// What a phone asks of Claude sessions' conversations, with no terminal attached: following one as data (the entries
// ConversationBook reads from its transcript), the newest page first, then what Claude Code adds or changes as it
// writes, coalesced; an older page on request. Reading the dialog at the bottom of a session's screen, and choosing
// one of its options with Claude Code's own keys, each typed right after a fresh read of the screen that still shows
// that dialog ready for it. A prompt goes through PromptOutbox. Interrupting Claude, closing a menu: each key likewise
// right after a read showing the screen ready for it, never through an attach (the terminal keeps the computer's
// size). Only sessions the state lists, Claude sessions only, at most MAX_FOLLOWED followed at once
// per phone. A followed session counts as open on the phone's badge in the windows.
import { chunks as entryChunks, pageOf } from '@shared/conversation/pages';
import type { Entry } from '@shared/conversation/types';
import type { TerminalInfo } from '@shared/protocol';
import { waitKind, waitTarget } from '@shared/session-view';
import { isClaudeProcess } from '@shared/shells';
import type { ConversationBook, ConversationSnapshot } from './conversations';
import { menuToClose, readDialog, type DialogWait, type ScreenDialog } from './dialog';
import type { DeviceMessage, ErrorCode, HostMessage } from './messages';
import { IMAGE_GONE, type PhoneImages } from './images';
import { FILE_TOOLS, shows } from './prompt';
import type { RemoteTerminals } from './remote-hub';
import { waitOf } from './rows';
import { answering, typing } from '../session-control/control';
import {
  ANSWER_FIRST, GONE, NOT_CLAUDE, NOT_REACHED, TYPED,
  type ConversationHost, type ConversationTiming, type Refusal
} from '../session-control/host';
import { answered, sessionOf, waits, type PromptOutbox } from '../session-control/outbox';
import { CHANGED, ESC, IN_TERMINAL, NOT_WORKING, typedLately, typeChoice, typeStop } from '../session-control/typing';

/** Sessions one phone follows at once, at most. */
export const MAX_FOLLOWED = 16;
/**
 * A terminal with no Claude session while Claude is still in front of it (`/clear` ends one session and then starts
 * the next) stays followed this long, for the next session.
 */
export const SESSION_GAP_MS = 5000;
const UNREADABLE = 'The conversation can\'t be read. Open the terminal.';
const ANSWERED = 'This request was answered already';

const NO_MENU: Refusal = { code: 'invalid', message: 'No menu to close.' };

const codeOf = (e: unknown) => (typeof e === 'object' && e !== null && 'code' in e ? String((e as { code: unknown }).code) : null);
/** An error for the log: its code when it has one (fs errors' messages hold paths), else its message. */
const reasonOf = (e: unknown) => codeOf(e) ?? (e instanceof Error ? e.message : 'error');

export type ConversationRequest = Extract<DeviceMessage, { t: 'follow' | 'unfollow' | 'say' | 'stop' | 'escape' | 'dialog' | 'choose' }>;

/** One followed session: what its phone holds of it, and the reads that send to it. */
interface Followed {
  readonly id: string;
  /** Ends the book's calls for it. */
  stop: () => void;
  /** The follow answered last with a page: a transcript that stops reading while followed answers it. */
  rid: number;
  /** Follows not answered yet, oldest first: each gets the newest page, or why not. */
  asked: number[];
  /**
   * The key the phone holds and the book's seq its entries are as of; null until the first page went. A seq counts
   * changes within the book's reading of the session, which this subscription keeps going: a follow made anew (after
   * an unfollow, or by a phone back) starts from its own page, never from a seq of before.
   */
  sent: { key: string; seq: number } | null;
  /** The phone was told the transcript can't be read (once, until it reads again). */
  failed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** Running while the terminal has no Claude session but Claude is in front: the follow ends when it fires. */
  gap: ReturnType<typeof setTimeout> | null;
  /** When the last read for a send began: the next one waits for chatMs after it. */
  at: number;
  /** One read at a time: a change during one sets `again`. */
  busy: boolean;
  again: boolean;
  gone: boolean;
}

/** One phone's conversations. */
export class PhoneConversations {
  private readonly recs = new Map<string, Followed>();
  private disposed = false;

  constructor(private readonly o: {
    send(m: HostMessage): void;
    host: ConversationHost;
    terms: RemoteTerminals;
    book: ConversationBook;
    timing: ConversationTiming;
    /** Every phone's prompts, and this phone's paired id they go as. */
    outbox: PromptOutbox;
    device: string;
    /** The images this phone's channel handed over, which its prompts name (and use up once sent or waiting). */
    images: Pick<PhoneImages, 'take' | 'giveBack' | 'use'>;
  }) {}

  /** The sessions followed now. */
  get followed(): ReadonlySet<string> { return new Set(this.recs.keys()); }

  handle(m: ConversationRequest): void {
    switch (m.t) {
      case 'follow': this.follow(m); return;
      case 'unfollow': {
        const rec = this.recs.get(m.id);
        if (!rec) return;
        // The phone stopped it: its follows still waiting need no answer.
        this.drop(rec, null);
        this.o.host.statusChanged();
        return;
      }
      case 'dialog': this.dialog(m); return;
      case 'choose': this.choose(m); return;
      case 'say': this.say(m); return;
      case 'stop':
        // A screen that can't be read may hide a request: the terminal tells.
        this.typeInto(m.rid, m.id, 'an interrupt', (type) => typeStop(this.typingContext, m.id, type), () => ANSWER_FIRST);
        return;
      case 'escape':
        this.typeInto(m.rid, m.id, 'a menu\'s Esc', (type) => this.typeEscape(m.id, type), () => NO_MENU);
    }
  }

  /**
   * Typing into a Claude session the state lists that answers no wait (an interrupt, a menu closed), one
   * typing or answer at a time per terminal, every phone's: `run` reads the screen before each key and types it with
   * `type`. Answered with its refusal, or `ok` once its last key went; when it throws, `failed` says what to answer
   * (whether a key was typed by then).
   */
  private typeInto(rid: number, id: string, what: string, run: (type: (key: string) => void) => Promise<Refusal | null>, failed: (typed: boolean) => Refusal): void {
    if (!this.claudeSession(rid, id)) return;
    void typing(this.o, id, what, run, failed).then((refusal) => {
      if (refusal) this.error(rid, refusal.code, refusal.message);
      else this.send({ t: 'ok', rid });
    }).catch((e: unknown) => this.o.host.log(`conversations: ${what} in terminal ${id}: ${reasonOf(e)}`));
  }

  /**
   * A prompt, through the outbox: answered `ok` once sent, `ok` with `queued` once it waits on this computer for
   * Claude to be idle (it goes then, the phone there or not), else why not. Its images are their files from the
   * start: each must be one this channel handed over for this terminal and still names, taken by this prompt while it
   * is on its way (named again meanwhile, by a tap twice or a paste, they are busy). Sent or waiting, they are used
   * up; refused, they are given back for a retry.
   */
  private say(m: Extract<ConversationRequest, { t: 'say' }>): void {
    const { rid, id } = m;
    if (!this.claudeSession(rid, id)) return;
    const refs = m.images ?? [];
    const images = refs.length > 0 ? this.o.images.take(refs, id) : [];
    if (!images) { this.error(rid, 'invalid', IMAGE_GONE); return; }
    if (!Array.isArray(images)) { this.error(rid, images.code, images.message); return; }
    this.o.outbox.say({ kind: 'phone', device: this.o.device }, id, m.text, images).then((r) => {
      if (r === 'sent' || r === 'queued') this.o.images.use(refs);
      else this.o.images.giveBack(refs);
      if (r === 'sent') this.send({ t: 'ok', rid });
      else if (r === 'queued') this.send({ t: 'ok', rid, queued: true });
      else this.error(rid, r.code, r.message);
    }, (e: unknown) => {
      this.o.images.giveBack(refs);
      this.o.host.log(`conversations: a prompt in terminal ${id}: ${reasonOf(e)}`);
      this.error(rid, NOT_REACHED.code, NOT_REACHED.message);
    }).catch((e: unknown) => this.o.host.log(`conversations: a prompt in terminal ${id}: ${reasonOf(e)}`));
  }

  private answered(t: TerminalInfo): boolean { return answered(this.o.host, t); }
  private waits(t: TerminalInfo): boolean { return waits(this.o.host, t); }

  /** What the shared typing code needs of this phone's side. */
  private get typingContext() {
    return { host: this.o.host, terms: this.o.terms, timing: this.o.timing, alive: () => !this.disposed };
  }

  /**
   * Esc on a menu at the bottom of the screen (a slash command's) while the session waits for nothing: it closes it.
   * Never on a request's dialog drawn before its hook came, nor on one Esc exits Claude Code from (the trust dialog),
   * nor right after a window typed there (its own Esc may have closed the menu already).
   */
  private async typeEscape(id: string, type: (key: string) => void): Promise<Refusal | null> {
    const view = await this.o.terms.screenView(id);
    const t = this.sessionOf(id);
    if ('code' in t) return t;
    // The phone gone (no key, nothing answered), or a wait: its dialog is no menu.
    if (this.disposed || waitKind(t.session)) return NO_MENU;
    const menu = menuToClose(view);
    if (menu === 'exits') return { code: 'invalid', message: IN_TERMINAL };
    if (menu !== 'menu') return NO_MENU;
    if (typedLately(this.o, id)) return TYPED;
    type(ESC);
    return null;
  }

  private sessionOf(id: string): TerminalInfo | Refusal { return sessionOf(this.o.host, id); }

  /** Terminal `id` when the state lists it as a Claude session; otherwise null, and `rid` is told why. */
  private claudeSession(rid: number, id: string): TerminalInfo | null {
    const t = this.sessionOf(id);
    if ('code' in t) { this.error(rid, t.code, t.message); return null; }
    return t;
  }

  /**
   * The dialog at the bottom of the session's screen, read for the wait the session is in. Its `ask` is the session's
   * plus the dialog's page (a menu has none); `entry` the one running call it is about, when exactly one fits. None on
   * screen while a phone's answer to that wait is under way in Claude: answered already.
   */
  private dialog(m: Extract<ConversationRequest, { t: 'dialog' }>): void {
    const { rid, id } = m;
    if (!this.claudeSession(rid, id)) return;
    const read = async () => {
      const view = await this.o.terms.screenView(id);
      // The session as it is now, with the screen just read.
      const t = this.claudeSession(rid, id);
      if (!t) return;
      const d = readDialog(view, waitOf(t.session));
      if (!d) {
        if (!readDialog(view, null) && this.answered(t)) this.error(rid, 'busy', ANSWERED);
        else this.error(rid, 'invalid', IN_TERMINAL);
        return;
      }
      const wait = d.kind === 'menu' ? null : d.kind;
      const ask = wait ? this.o.host.asks.keyOf(t) : null;
      const entry = wait ? await this.entryOf(t, wait, d) : null;
      // Named fields only: the reader's own (the cursor, what a field holds as typed) stay on this computer.
      this.send({
        t: 'dialog', rid, id, ...(ask ? { ask: `${ask}.${d.page}` } : {}), kind: d.kind, rows: [...d.rows],
        options: d.options.map(({ n, label, field, amend }) => ({ n, label, ...(field ? { field } : {}), ...(amend ? { amend } : {}) })),
        ...(d.several ? { several: true as const } : {}), ...(entry !== null ? { entry } : {}), ...(d.trust ? { trust: true as const } : {})
      });
    };
    read().catch((e: unknown) => {
      this.o.host.log(`conversations: the dialog of terminal ${id} couldn't be read (${reasonOf(e)})`);
      this.error(rid, 'invalid', IN_TERMINAL);
    }).catch((e: unknown) => this.o.host.log(`conversations: the dialog of terminal ${id}: ${reasonOf(e)}`));
  }

  /**
   * The entry a dialog is about, when exactly one running call fits it: the question, the plan's ExitPlanMode, or for a
   * permission the call of the tool the session's hook names whose request the dialog asks for: a file by its name on
   * the dialog's subject rows (its path, its question), never in the diff or content it shows; a command as a whole,
   * the whole of one its target cuts short. Parallel calls ask in turn and a hook may name another one than the dialog
   * drawn: the dialog decides, a subagent's own request (never a running call) matches none, and a hook for another
   * tool leaves the dialog without its entry. None too when the conversation can't be read (or isn't written yet).
   */
  private async entryOf(t: TerminalInfo, wait: DialogWait, d: ScreenDialog): Promise<number | null> {
    let running: ConversationSnapshot['running'];
    try { running = (await this.o.book.read(t)).running; } catch (e) {
      this.o.host.log(`conversations: the dialog of terminal ${t.id} goes without its entry (${reasonOf(e)})`);
      return null;
    }
    const target = waitTarget(t.session?.activity);
    const tool = target?.split(' ', 1)[0] ?? null;
    const fits = running.filter((r) => (wait === 'question' ? r.k === 'question'
      : wait === 'plan' ? r.k === 'tool' && r.tool === 'ExitPlanMode'
        : r.k === 'tool' && r.tool === tool && (FILE_TOOLS.has(r.tool)
          ? shows(d.subject, r.waitTarget)
          : shows(d.rows, r.command !== undefined ? `${r.tool} ${r.command}` : r.waitTarget))));
    return fits.length === 1 ? fits[0]!.n : null;
  }

  /**
   * Option `n` of the dialog a `dialog` answer showed with `ask`: only while the session's ask is still the part before
   * its `.`, once per dialog page and never once the row answered that wait, one answer at a time per terminal (the
   * row's Allow/Deny included).
   */
  private choose(m: Extract<ConversationRequest, { t: 'choose' }>): void {
    const { rid, id } = m;
    const t = this.claudeSession(rid, id);
    if (!t) return;
    const dot = m.ask.indexOf('.');
    const to = { ask: m.ask.slice(0, dot), page: m.ask.slice(dot + 1) };
    if (this.o.host.asks.keyOf(t) !== to.ask) { this.error(rid, 'busy', CHANGED); return; }
    void answering(this.o, id, to, (type) => typeChoice(this.typingContext, id, m, to.ask, to.page, type)).then((refusal) => {
      if (refusal) this.error(rid, refusal.code, refusal.message);
      else this.send({ t: 'ok', rid });
    }).catch((e: unknown) => this.o.host.log(`conversations: a choice in terminal ${id}: ${reasonOf(e)}`));
  }

  /**
   * Every terminal list: a followed session no longer in it, or one Claude has left (no session, and the shell or
   * another program in front), is followed no more. With no session but Claude still in front (between `/clear`'s end
   * and its next session), it stays followed for SESSION_GAP_MS. Nothing is sent of a follow that ends: the phone keeps
   * what it shows, and learns the rest from the session's row.
   */
  terminalsChanged(list: readonly TerminalInfo[]): void {
    const byId = new Map(list.map((t) => [t.id, t]));
    let left = false;
    for (const rec of [...this.recs.values()]) {
      const t = byId.get(rec.id);
      if (this.o.host.claude(rec.id)) { this.endGap(rec); continue; }
      if (!t) this.drop(rec, { code: 'not-found', message: GONE });
      else if (!isClaudeProcess(t.foreground)) this.drop(rec, { code: 'invalid', message: NOT_CLAUDE });
      else { this.startGap(rec); continue; }
      left = true;
    }
    if (left) this.o.host.statusChanged();
  }

  private startGap(rec: Followed): void {
    if (rec.gap) return;
    rec.gap = setTimeout(() => {
      rec.gap = null;
      if (rec.gone || this.o.host.claude(rec.id)) return;
      this.drop(rec, { code: 'invalid', message: NOT_CLAUDE });
      this.o.host.statusChanged();
    }, SESSION_GAP_MS);
    rec.gap.unref?.();
  }

  private endGap(rec: Followed): void {
    if (rec.gap) clearTimeout(rec.gap);
    rec.gap = null;
  }

  dispose(): void {
    this.disposed = true;
    for (const rec of [...this.recs.values()]) this.drop(rec, null);
  }

  private follow(m: Extract<ConversationRequest, { t: 'follow' }>): void {
    const { rid, id } = m;
    const t = this.claudeSession(rid, id);
    if (!t) return;
    if (m.before !== undefined) {
      // A page older than what the phone shows: read, nothing followed by it.
      const before = m.before;
      this.o.book.read(t).then(
        (snap) => this.sendPage(id, snap, pageOf(snap.entries, before), rid),
        () => this.error(rid, 'failed', UNREADABLE)
      ).catch((e: unknown) => {
        this.o.host.log(`conversations: an older page of terminal ${id} didn't go (${reasonOf(e)})`);
        this.error(rid, 'failed', UNREADABLE);
      });
      return;
    }
    let rec = this.recs.get(id);
    if (!rec) {
      if (this.recs.size >= MAX_FOLLOWED) { this.error(rid, 'busy', 'Too many conversations open.'); return; }
      const r: Followed = { id, stop: () => {}, rid, asked: [], sent: null, failed: false, timer: null, gap: null, at: 0, busy: false, again: false, gone: false };
      r.stop = this.o.book.subscribe(t, () => this.schedule(r));
      this.recs.set(id, r);
      this.o.host.statusChanged();
      rec = r;
    }
    rec.asked.push(rid);
    this.run(rec);
  }

  /** A change: the next send at most chatMs after the last one began. */
  private schedule(rec: Followed): void {
    if (rec.gone || rec.timer) return;
    rec.timer = setTimeout(() => { rec.timer = null; this.run(rec); }, Math.max(0, rec.at + this.o.timing.chatMs - Date.now()));
    rec.timer.unref?.();
  }

  private run(rec: Followed): void {
    void this.pump(rec).catch((e: unknown) => this.o.host.log(`conversations: terminal ${rec.id}: ${reasonOf(e)}`));
  }

  /** Reads the conversation and sends what the phone lacks: the newest page to the follows waiting, else the changes. */
  private async pump(rec: Followed): Promise<void> {
    if (rec.busy) { rec.again = true; return; }
    rec.busy = true;
    try {
      do {
        rec.again = false;
        rec.at = Date.now();
        // The follows this read answers (those that come during it wait for the next one).
        const n = rec.asked.length;
        try {
          // Always the terminal as listed now: the book follows its session by it.
          const t = this.o.host.terminal(rec.id);
          if (!t) { this.drop(rec, { code: 'not-found', message: GONE }); this.o.host.statusChanged(); return; }
          let snap: ConversationSnapshot;
          try { snap = await this.o.book.read(t); } catch {
            if (!rec.gone) this.unreadable(rec, rec.asked.splice(0, n));
            continue;
          }
          if (rec.gone) return;
          // Waiting until answered: a page that can't go leaves them to be told so.
          if (n > 0) { this.answer(rec, snap, rec.asked.slice(0, n)); rec.asked.splice(0, n); } else this.changes(rec, snap);
        } catch (e) {
          // Never silence for a follow: those this read was for are refused as an unreadable one is.
          this.o.host.log(`conversations: terminal ${rec.id}: ${reasonOf(e)}`);
          const asked = rec.asked.splice(0, n);
          if (asked.length > 0 && !rec.gone) this.unreadable(rec, asked);
        }
      } while (!rec.gone && (rec.again || rec.asked.length > 0));
    } finally {
      rec.busy = false;
    }
  }

  /** The follows waiting get the newest page; the phone holds it from now on. */
  private answer(rec: Followed, snap: ConversationSnapshot, asked: number[]): void {
    const page = pageOf(snap.entries);
    for (const rid of asked) this.sendPage(rec.id, snap, page, rid);
    // One answer per follow: a later failure is told to one already answered, never to one still waiting.
    rec.rid = asked.at(-1) ?? rec.rid;
    rec.sent = { key: snap.key, seq: snap.seq };
    rec.failed = false;
  }

  /** What changed since the phone's last message, as the conversation is now. */
  private changes(rec: Followed, snap: ConversationSnapshot): void {
    const sent = rec.sent;
    // The page that answers the follow is still to come: it holds it all.
    if (!sent) return;
    if (snap.key !== sent.key) {
      // Another conversation: its newest page, which replaces everything the phone holds.
      this.sendPage(rec.id, snap, pageOf(snap.entries));
    } else if (rec.failed && !snap.pending) {
      // Read again after the phone was told it can't be: the newest page, and what changed older than it.
      const page = pageOf(snap.entries);
      const first = page.entries[0]?.n ?? Infinity;
      this.sendEntries(rec.id, snap, [...snap.entries.filter((e) => e.n < first && snap.versionOf(e.n) > sent.seq), ...page.entries]);
    } else {
      // Under the key the phone holds (still pending: nothing, its entries come once the transcript is written).
      this.sendEntries(rec.id, snap, snap.entries.filter((e) => snap.versionOf(e.n) > sent.seq));
    }
    rec.sent = { key: snap.key, seq: snap.seq };
    rec.failed = false;
  }

  /**
   * The transcript can't be read. Follows asking for it are told, and the session isn't followed (a phone never
   * unfollows a refused follow): every follow still waiting is told too. A session only followed, no follow asking,
   * stays followed and is told once, answering its last follow; its entries come again once it reads.
   */
  private unreadable(rec: Followed, asked: number[]): void {
    for (const rid of asked) this.error(rid, 'failed', UNREADABLE);
    if (asked.length > 0) {
      this.drop(rec, { code: 'failed', message: UNREADABLE });
      this.o.host.statusChanged();
      return;
    }
    if (!rec.failed) this.error(rec.rid, 'failed', UNREADABLE);
    rec.failed = true;
  }

  /** A page (the answer to `rid`, or live): `start` when it holds entry 1, `pending` while there is no transcript. */
  private sendPage(id: string, snap: ConversationSnapshot, page: { entries: Entry[]; start: boolean }, rid?: number): void {
    this.send({
      t: 'chat', id, ...(rid !== undefined ? { rid } : {}), conversation: snap.key, entries: page.entries,
      ...(page.start ? { start: true as const } : {}), ...(snap.pending ? { pending: true as const } : {})
    });
  }

  /** Entries added or changed, in order of `n`, in as many messages as their size takes. */
  private sendEntries(id: string, snap: ConversationSnapshot, entries: Entry[]): void {
    for (const part of entryChunks(entries)) this.send({ t: 'chat', id, conversation: snap.key, entries: part });
  }

  private error(rid: number, code: ErrorCode, message: string): void {
    this.send({ t: 'error', rid, code, message });
  }

  private send(m: HostMessage): void {
    if (!this.disposed) this.o.send(m);
  }

  /** Followed no more; the follows still waiting are told why (none when the phone stopped it or is gone). */
  private drop(rec: Followed, why: { code: ErrorCode; message: string } | null): void {
    if (why) for (const rid of rec.asked) this.error(rid, why.code, why.message);
    rec.asked = [];
    rec.gone = true;
    if (rec.timer) clearTimeout(rec.timer);
    rec.timer = null;
    this.endGap(rec);
    rec.stop();
    if (this.recs.get(rec.id) === rec) this.recs.delete(rec.id);
  }
}
