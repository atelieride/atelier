// The messages written in the chat, each from when it is handed over until the conversation has it, or it is the person's
// again. One that can go in goes: with Claude at work into Claude Code's own line. One that can't waits here and says for
// what, those written after it behind it, and goes by itself when that is over. What somebody stopped, and what didn't go
// in when it was its turn, stays until the person sends it or takes it back: nothing is sent twice, and nothing is lost.
import { randomUUID } from 'node:crypto';
import type { Unwaited } from '@shared/chat/asks';
import type { Hello } from '@shared/chat/bridge';
import { named, waitsForTheEnd, type Commands } from '@shared/chat/commands';
import type { LiveState } from '@shared/chat/live';
import { MOST_LOOKS, MOST_WAITING, MOST_WAITING_TEXT, type Ended, type Halted, type Moded, type NotSent, type Pending, type Said, type Taken, type WaitsFor, type Written } from '@shared/chat/pending';
import type { Queued } from '@shared/chat/queue';
import { commandOf, folded, partsOf, prepared } from '@shared/chat/text';
import type { ChatPatch, ChatPrompt } from '@shared/chat/types';
import type { TerminalInfo } from '@shared/protocol';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { agentsInBackground, waitKind } from '@shared/session-view';
import { asTold, byName, isAnswer, isLeave, isPrompt, isTold, outgoing, type Told } from './became';
import { isDue, not, type Hand, type Not, type Shut } from './hand';
import type { Last } from './last';
import { EXIT, leave } from './leave';
import { unwait } from './limit';
import { changeMode } from './mode';
import type { Orders } from './orders';
import { send, type Outgoing, type Sent } from './send';
import { stop, takeBack, type Known, type Theirs } from './stop';

/** Typing where no bridge tells what comes of it: by what the screen shows. 'working': Claude is, and nothing goes in line there. */
export interface Unseen {
  say(id: string, m: Outgoing): Promise<{ ok: true } | Not<NotSent | 'working'>>;
  stop(id: string): Promise<{ ok: true } | Not<Shut | 'busy' | 'draft' | 'idle'>>;
  /** The next permission mode, which only its screen tells. */
  next(id: string): Promise<Moded>;
  unwait(id: string): Promise<Unwaited>;
}

/**
 * A message that waits, as it is kept for after a restart. `since`: when it was typed last; whatever became of it is from
 * then on. `had`: Claude Code had it, and ended then: a turn from before that may be what it became. `undone`: the turn of
 * the transcript that it was, until a stop took it back.
 */
export interface Kept { key: string; m: Written; not?: NotSent; box?: true; since?: number; had?: number; undone?: string }

export interface PendingDeps {
  hand: Hand;
  orders: Pick<Orders, 'ask' | 'takes' | 'inCode'>;
  unseen: Unseen;
  live(id: string): LiveState;
  terminal(id: string): TerminalInfo | undefined;
  /** What becomes of the last session of a terminal that has none now, or was told to leave. */
  last(id: string): Pick<Last, 'sessionId' | 'is'> | null;
  schedules(): readonly ScheduledPrompt[];
  /** Wakes a session that sleeps: once its Claude is there again. */
  wake(id: string): Promise<void>;
  /** What its session can be told to do; null: it doesn't say. */
  commands(id: string): Promise<Commands | null>;
  /** What a terminal's windows are told of is another now. */
  changed(id: string): void;
  /** When something was last typed in the terminal, in a window of Atelier's. */
  lastInput(id: string): number;
  /** What waited in a terminal when Atelier quit; and what waits there now. */
  kept(id: string): readonly Kept[];
  keep(id: string, waiting: readonly Kept[]): void;
}

interface Message extends Kept {
  /** 'here': it waits for `waits`, or null: its turn. 'typed': on its way. 'line': in Claude Code's. 'in': the conversation will have it. */
  at: 'here' | 'typed' | 'line' | 'in';
  waits: WaitsFor | null;
  since: number;
  /** When its typing was over; 0: long ago, nobody knows when. */
  went: number;
  /** When its person sent it. */
  asked?: number;
  /** Its row in Claude Code's line, once read. */
  row: string | null;
  /** Tried once more already, where nothing said what was in the way. */
  again?: true;
  /** Claude Code had no label for what was pasted in it: that is words like the others there. */
  plain?: true;
  /** What waits was given back while it was being typed: it is the person's too, if it has to wait. */
  halted?: true;
  /** Whoever wrote it waits to know what came of it. */
  answer?: (s: Said) => void;
}

/** What one terminal has. */
interface Outbox {
  readonly id: string;
  /** As they were written. */
  all: Message[];
  /** Claude Code's line as its transcript tells it; and the rows that aren't there any more, though not read to be. */
  rows: Queued[];
  readonly out: Set<string>;
  /** The rows without words that nobody typed there: what an agent or another session says, of no interest here. */
  readonly others: Set<string>;
  /** Messages are being taken out: none goes in, and what is told of the line meanwhile waits. */
  halts: number;
  late: { line: readonly Queued[]; how: Part | undefined } | null;
  /** A message is being typed, or looked at; and something changed since. */
  busy: boolean;
  more: boolean;
  /** Something of Claude Code's covers its box, that nothing tells of: it is looked at, so many times by now. */
  covered: boolean;
  looks: number;
  timer: ReturnType<typeof setTimeout> | null;
  waking: boolean;
  /** The last that went in, and the last prompt read. */
  last: Message | null;
  read: { prompt: ChatPrompt; at: number } | null;
  /** What messages became, not to be taken for another one's too. */
  readonly became: Set<string>;
  /** The session it is of; and when a /clear of its own went in, and in which: it begins another. */
  session: string | null;
  cleared: { at: number; session: string | null } | null;
  /** Nothing of that session's transcript was read yet. */
  unread: boolean;
  /** Since when the bridge of the Claude Code that has its line is cut: that one may be over. And when the one before it was. */
  cut: number | null;
  ended: number;
  /** The last turn that a stop took back before Atelier restarted. */
  undone: string | null;
  /** The terminal its conversation goes on in, until another one is here. */
  to: string | null;
  /** What was told, and kept, last. */
  told: string;
  saved: string;
}

/** Of a conversation that is read, its last page alone, whose turns come next; or the end of the one that this one took the place of. */
export type Part = 'afresh' | 'before';

/** How a session stands, and since when. 'there': which one it is. 'comes': one is being started there. */
const FACTS = ['bridge', 'there', 'comes', 'idle', 'free', 'waiting'] as const;
type Fact = typeof FACTS[number];
/**
 * `began`: when that session took the place of another, or of none; 0: it is the first seen there. `rest`: when the last rest
 * began after which nothing from before it is in line any more; 0: none is known of.
 */
interface Stands { is: Record<Fact, string | boolean | null>; since: Record<Fact, number>; began: number; rest: number }

/** At a turn's end what is in Claude Code's line goes first: it works again within this. */
const NEXT_MS = 60;
/** What went in is read this long after, at most; and what is still in line with Claude at rest never goes in. */
const READ_MS = 2000;
/** A session just begun, or between two, takes keys within this; one that is started again, within that. */
const BACK_MS = 5000, RETURN_MS = 30_000;
/** A bridge that is cut is there again in a tenth of a second. One that isn't, within this, has nobody wait for it. */
const CUT_MS = 1000;
/** What nothing tells of is looked at this often, and seldom after so many times. */
const LOOK_MS = 500, SELDOM_MS = 3000, OFTEN = 20;
/** A hook of the person's may look at a prompt for so long before Claude Code writes it anywhere. */
const HOOK_MS = 30_000;
/** The transcript and Atelier look at one clock. */
const SLACK_MS = 50;
/** A command written in the terminal is in line this soon after its Enter. */
const ENTER_MS = 5000;

/** What is in the way will be over, and is told, or can be looked at. */
const LATER: Partial<Record<NotSent | 'working', WaitsFor>> = { request: 'answer', schedule: 'schedule', busy: 'busy', working: 'working' };

const waits = (m: Message): boolean => m.at === 'here' && m.waits !== 'stopped';
/** Claude Code has it, or may: a person can press the Enter that wasn't. */
const isTheirs = (m: Message): boolean => m.at !== 'here' || m.not === 'unsure' || m.not === 'typed';
/** Should Claude Code end now it may be nowhere: it is in its line, or a hook may be looking at it. */
const maybeNowhere = (m: Message): boolean => m.at === 'line' || (m.at === 'in' && m.m.as === 'words');
const fresh = (m: Written): Message => ({ key: randomUUID(), m, at: 'here', waits: null, since: 0, went: 0, row: null });

export class PendingMessages {
  readonly #outboxes = new Map<string, Outbox>();
  readonly #stands = new Map<string, Stands>();
  readonly #start = Date.now();

  constructor(private readonly d: PendingDeps) {}

  // --- What a person does ------------------------------------------------------------------------------------------

  /** A message for Claude. What came of it, as soon as that is known: it may only wait. With no room for it it isn't here at all. */
  say(id: string, m: Written): Promise<Said> {
    const o = this.#of(id);
    if (o.all.length >= MOST_WAITING || total(o.all, (x) => x.m.text.length) + m.text.length > MOST_WAITING_TEXT) return Promise.resolve(not('full'));
    return new Promise((answer) => {
      o.all.push({ ...fresh(lighter(m, o.all)), asked: Date.now(), answer });
      this.#go(o);
    });
  }

  /** What was stopped goes after all; or the message of this key, whatever kept it out. */
  send(id: string, key?: string): void {
    const o = this.#of(id);
    for (const m of o.all) if (m.at === 'here' && m.waits === 'stopped' && (key === undefined ? !m.not && !m.box : m.key === key)) { m.waits = null; m.asked = Date.now(); delete m.not; }
    this.#go(o);
  }

  /** 'stop': nothing goes in after it, and what waited is the person's. 'send': what is in line goes in at once. */
  async stop(id: string, how: 'stop' | 'send'): Promise<Halted> {
    const o = this.#of(id), waited = [...o.all];
    return this.#alone(o, async (known) => {
      if (!this.d.orders.takes(id)) {
        const done = await this.d.unseen.stop(id);
        if (done.ok && how === 'stop') this.#stopped(waited);
        return done.ok ? { ok: true } : done;
      }
      const r = await stop(this.d.hand, id, known, how), had = known.last();
      // What the turn began with was written before all that waits.
      const first = r.prompt && this.#again(o, r.prompt, { m: had.prompt && r.prompt === had.prompt.mine ? o.last : null, row: null });
      const { undone } = this.d.live(id);
      // Only the last turn can read as if it were still asked.
      if (first && undone) { for (const m of o.all) delete m.undone; first.undone = undone; }
      for (const its of r.line ?? []) this.#again(o, its, had.its(its.of));
      if (how === 'stop' && (r.ok || (r.why !== 'idle' && r.why !== 'busy'))) this.#stopped(waited);
      if (r.left !== undefined) this.#leave(o, r.left);
      return { ...(r.ok ? { ok: true } : { ok: false, why: r.why }), ...(first ? { key: first.key } : {}), ...(r.stays ? { stays: true } : {}) };
    });
  }

  /** A message is the person's again. */
  async takeBack(id: string, key: string): Promise<Taken> {
    const o = this.#of(id), here = () => o.all.find((m) => m.key === key && m.at === 'here');
    const back = (m: Message): Taken => { this.#drop(o, m); this.#answer(m, { ok: true, waits: 'stopped' }); this.#go(o); return { ok: true, message: m.m }; };
    const waiting = here();
    if (waiting) return back(waiting);
    if (!o.all.some((m) => m.key === key && m.at !== 'in') && !o.rows.some((q) => q.id === key)) return { ok: false, why: 'went' };
    const from = Date.now();
    const done = await this.#alone(o, async (known): Promise<Taken> => {
      const isIt = (x: InTheirs) => (x.m ? x.m.key : x.row) === key;
      const r = await takeBack(this.d.hand, id, () => { const { line, of } = known(); return { line, which: of.findIndex(isIt) }; }), had = known.last();
      for (const its of r.again ?? []) this.#inLine(o, its, had.its(its.of), from);
      for (const its of r.line ?? []) this.#again(o, its, had.its(its.of));
      if (r.left !== undefined) this.#leave(o, r.left);
      if (!r.ok) return { ok: false, why: r.why };
      const one = had.of.find(isIt)!;
      if (one.m) this.#drop(o, one.m);
      this.#isOut(o, one.row);
      return { ok: true, message: one.m?.m ?? { ...r.message, images: [] } };
    });
    // It never got there, or is back from there.
    const still = done.ok ? undefined : here();
    return still ? back(still) : done;
  }

  /** The permission mode is another. `to` null: the next one, whichever it is. */
  async mode(id: string, to: string | null): Promise<Moded> {
    if (to === null && !this.d.orders.takes(id)) return this.d.unseen.next(id).catch(() => not('silent'));
    const o = this.#of(id), { left, ...done } = await changeMode(this.d.hand, id, to, this.d.orders.inCode(id));
    if (left !== undefined) this.#leave(o, left);
    this.#tell(o);
    return done;
  }

  /** Claude Code ends, now or not at all, for Atelier to start it again: what waits here goes in then. */
  async leave(id: string): Promise<Ended> {
    const o = this.#of(id), on = this.d.orders.takes(id);
    this.#look(id);
    // What is on its way goes first, and what is in Claude Code's own line.
    if (o.all.some((m) => m.at !== 'here') || (on && (this.#for(id, 'free') ?? 0) < NEXT_MS)) return not('working');
    const { left, ...done } = on ? await leave(this.d.hand, id, () => this.#isAtWork(id)) : { left: undefined, ...await this.d.unseen.say(id, EXIT).catch(() => not('unsure')) };
    if (left !== undefined) this.#leave(o, left);
    this.#tell(o);
    return done;
  }

  /** Claude doesn't go on by itself once its usage limit is over. */
  async unwait(id: string): Promise<Unwaited> {
    if (!this.d.orders.takes(id)) return this.d.unseen.unwait(id);
    const { left, ...done } = await unwait(this.d.hand, id), o = this.#of(id);
    if (left !== undefined) this.#leave(o, left);
    this.#tell(o);
    return done;
  }

  // --- What the windows are told -----------------------------------------------------------------------------------

  /** All that isn't in the conversation yet: what goes there now, Claude Code's line, and what waits here. */
  of(id: string): Pending[] {
    const o = this.#of(id), live = this.d.live(id), rows = this.rested(id) === null ? o.rows : [];
    const own = o.all.map((x) => ({ row: x.row, its: { key: x.key, ...x.m, is: isAt(x, live), ...(x.not ? { not: x.not } : {}), ...(x.box ? { box: x.box } : {}) } }));
    const line = rows.map((q): Pending => own.find((x) => x.row === q.id)?.its ?? { key: q.id, text: q.text, ...(q.pasted ? { pasted: q.pasted } : {}), as: q.text === null ? 'command' : 'words', images: [], is: 'step' });
    const others = own.filter((x) => !rows.some((q) => q.id === x.row)).map((x) => x.its), are = (...all: Pending['is'][]) => others.filter((p) => all.includes(p.is));
    return [...are('going'), ...line, ...are('step'), ...others.filter((p) => p.is !== 'going' && p.is !== 'step')];
  }

  /**
   * More of a terminal's conversation was read: turns, and Claude Code's line with what left it since the last time. What is
   * pending now, to be told with those turns; null: as it was.
   */
  read(id: string, turns: readonly Pick<ChatPatch, 'turn' | 'items'>[], line: readonly Queued[] | null = null, how?: Part): Pending[] | null {
    const o = this.#of(id), { last, read } = o;
    if (line && o.halts > 0) o.late = { line: [...(o.late?.line ?? []).filter((q) => q.gone), ...line], how: o.late?.how === 'afresh' ? 'afresh' : how };
    else if (line) this.#rows(o, line, how);
    for (const { turn, items } of turns) {
      const { prompt } = turn;
      if (prompt && (turn.at ?? 0) >= (o.read?.at ?? 0)) o.read = { prompt, at: turn.at ?? 0 };
      if (prompt) this.#became(o, turn.id, turn.at, (m) => isPrompt(m, prompt));
      for (const i of items) if (i.k === 'note') this.#became(o, i.id, i.at, (m) => isAnswer(m, i));
    }
    if (how === 'before') Object.assign(o, { last, read });
    if (how !== 'afresh') this.#lapse(o);
    return this.#isNew(o) ? this.of(id) : null;
  }

  /** The last turn that a stop took back before Atelier restarted: nothing else says so of it. */
  undone(id: string): string | null { return this.#of(id).undone; }

  /** Since when Claude rests, long enough for all to be read that came of its line, if some of that is still said to be there. */
  rested(id: string): number | null {
    const s = this.#stands.get(id);
    return s?.is.idle && Date.now() - s.since.idle >= READ_MS && (this.#outboxes.get(id)?.rows.length ?? 0) > 0 ? s.since.idle : null;
  }

  // --- What happens ------------------------------------------------------------------------------------------------

  /** A terminal's bridge went; or one is there: the same Claude Code's, which shows what it was given, or another's. */
  bridge(id: string, hello: Pick<Hello, 'secret'> | null): void {
    const o = this.#outboxes.get(id);
    if (!o) return;
    const { cut } = o;
    o.cut = hello ? null : Date.now();
    if (!hello || hello.secret !== undefined) return;
    this.#over(o, cut ?? Date.now());
    this.#tell(o);
  }

  /** A terminal's bridge told something; or the session that was to begin there doesn't. */
  heard(id: string): void {
    const o = this.#look(id) && this.#outboxes.get(id);
    if (o) this.#go(o);
  }

  /** Every list of terminals. */
  terminals(list: readonly TerminalInfo[]): void {
    const ids = new Set(list.map((t) => t.id));
    for (const o of [...this.#outboxes.values()]) if (!ids.has(o.id)) this.#close(o);
    for (const id of [...this.#stands.keys()]) if (!ids.has(id)) this.#stands.delete(id);
    for (const { id } of list) {
      const changed = this.#look(id), o = this.#outboxes.get(id), session = this.#session(id);
      if (!o) continue;
      const another = session !== null && session !== o.session;
      if (another) this.#another(o, session);
      if (changed || another) { o.looks = 0; this.#go(o); } else this.#tell(o);
    }
  }

  /**
   * A conversation goes on in another terminal: what waits for it does too, and what its Claude had when it ended. Nobody
   * looks at the first one's chat any more.
   */
  move(from: string, to: string): void {
    const o = this.#of(from);
    o.to = to;
    this.#over(o, Date.now());
    this.#moves(o);
  }

  /** What is still being typed there comes after it, once that is over. */
  #moves(o: Outbox): void {
    const its = o.to === null ? [] : o.all.filter((m) => m.at === 'here');
    if (its.length === 0) return;
    o.all = o.all.filter((m) => m.at !== 'here');
    this.#go(o);
    const there = this.#of(o.to!);
    there.all.push(...its);
    this.#go(there);
  }

  /**
   * The chat is turned off, or Atelier `quits`: what waits is kept, and what is being typed, that nobody will know the end
   * of. What is under way goes on to its end, and what comes of that is kept too; as Atelier quits there is no time for it:
   * a draft that is out of its box is here, and so is what Claude Code has, until it is read to have gone in. Gives how many
   * of those kept surely never went to Claude.
   */
  clear(quits = false): number {
    let kept = 0;
    for (const o of this.#outboxes.values()) {
      const draft = quits ? this.d.hand.aside(o.id) : '';
      if (draft) this.#leave(o, draft);
      for (const m of o.all) {
        if (m.at === 'typed' || (quits && maybeNowhere(m))) Object.assign(m, { at: 'here', waits: 'stopped', not: 'unsure' });
        this.#answer(m, { ok: false, why: 'gone', key: m.key });
      }
      this.#save(o);
      kept += o.all.filter((m) => m.at === 'here' && m.not !== 'unsure').length;
      if (o.timer) clearTimeout(o.timer);
    }
    this.#outboxes.clear();
    this.#stands.clear();
    return kept;
  }

  // --- One terminal ------------------------------------------------------------------------------------------------

  #of(id: string): Outbox {
    let o = this.#outboxes.get(id);
    if (!o) {
      // One kept without its time was typed before now.
      const all = this.d.kept(id).map((k): Message => ({ ...fresh(k.m), since: this.#start, ...k, waits: 'stopped' }));
      this.#outboxes.set(id, o = {
        id, all, rows: [], out: new Set(), others: new Set(), halts: 0, late: null, busy: false, more: false, covered: false, looks: 0, timer: null, waking: false,
        last: null, read: null, became: new Set(), session: this.#session(id) ?? this.d.last(id)?.sessionId ?? null, cleared: null, unread: true, cut: null, ended: 0, undone: all.find((m) => m.undone)?.undone ?? null, to: null, told: '', saved: toSave(all)
      });
    }
    return o;
  }
  #session(id: string): string | null { const t = this.d.terminal(id); return t?.session && !t.asleep ? t.session.sessionId : null; }
  #is(o: Outbox): boolean { return this.#outboxes.get(o.id) === o; }

  #close(o: Outbox): void {
    for (const m of o.all) this.#answer(m, { ok: false, why: 'gone', key: m.key });
    o.all = [];
    this.#save(o);
    if (o.timer) clearTimeout(o.timer);
    this.#outboxes.delete(o.id);
  }

  /** Whether a session stands otherwise than when it was last looked at. */
  #look(id: string): boolean {
    const t = this.d.terminal(id), live = this.d.live(id), now = Date.now(), was = this.#stands.get(id), on = live.bridge === 'on';
    const is: Stands['is'] = {
      bridge: live.bridge, there: this.#session(id), comes: this.d.last(id)?.is === 'comes', idle: on ? live.status === 'idle' : ['idle', 'done', 'error'].includes(t?.session?.state ?? ''),
      free: live.turn === null, waiting: live.status === 'waiting' ? live.waiting ?? '' : null
    };
    const other = FACTS.filter((f) => was?.is[f] !== is[f]);
    if (other.length === 0) return false;
    const since = { ...was?.since, ...Object.fromEntries(other.map((f) => [f, now])) } as Stands['since'];
    this.#stands.set(id, { is, since, began: was && other.includes('there') ? now : was?.began ?? 0, rest: this.#rest(id) });
    return true;
  }
  #rest(id: string): number { const s = this.#stands.get(id); return !s ? 0 : s.is.idle && Date.now() - s.since.idle >= HOOK_MS ? s.since.idle : s.rest; }
  /** Whether Claude is at something, in a turn or without one (a command for the shell, a context being compacted): not agents left behind. */
  #isAtWork(id: string): boolean {
    const { turn, status } = this.d.live(id), s = this.d.terminal(id)?.session;
    return turn !== null || (status === 'busy' && (!agentsInBackground(s) || s?.compacting === true));
  }
  /** How long a fact has been as it is; null: it isn't. */
  #for(id: string, f: Fact): number | null { const s = this.#stands.get(id); return s?.is[f] ? Date.now() - s.since[f] : null; }

  /** Another session is in the terminal: what waits was written for the one before, unless a /clear among it began this one. */
  #another(o: Outbox, session: string): void {
    const goesOn = o.session === null || (o.cleared !== null && Date.now() - o.cleared.at < RETURN_MS);
    Object.assign(o, { session, rows: [], read: null, last: null, cleared: null, unread: true, to: null });
    o.out.clear();
    o.others.clear();
    // The same Claude Code goes on in it after a /clear or a /resume, with all that is in its line; the new transcript
    // doesn't tell that, nor what went in before it began.
    if (o.cut === null) o.all = o.all.filter((m) => m.at !== 'in');
    this.#longGone(o);
    for (const m of o.all) m.row = null;
    if (!goesOn) this.#stopped(o.all);
  }

  /** What is still said to be in line from before a rest that long went in, with nobody there to read it. */
  #longGone(o: Outbox): void {
    const rest = this.#rest(o.id);
    o.all = o.all.filter((m) => m.at !== 'line' || m.went >= rest);
  }

  /** The Claude Code that had its line ended then: what was there is the person's, whatever its transcript still says. */
  #over(o: Outbox, at: number): void {
    // That one's end is over with: one that began since without a bridge isn't it.
    Object.assign(o, { ended: at, cut: null, rows: [] });
    this.#longGone(o);
    for (const m of o.all) {
      if (maybeNowhere(m)) Object.assign(m, { ...(m.at === 'in' ? { not: 'unsure' } : {}), at: 'here', waits: 'stopped', row: null, had: at });
    }
  }
  /** When that is known without its bridge: no session is there any more, or one began since that was cut. */
  #ended(o: Outbox): number | null {
    const s = this.#stands.get(o.id);
    return !s || (s.is.there && (o.cut === null || s.since.there < o.cut)) ? null : s.since.there + BACK_MS;
  }

  #drop(o: Outbox, m: Message): void { o.all = o.all.filter((x) => x !== m); }
  /** A row isn't in Claude Code's line any more, whatever its transcript says until it is read. */
  #isOut(o: Outbox, row: string | null): void {
    if (row === null) return;
    o.out.add(row);
    o.rows = o.rows.filter((q) => q.id !== row);
  }
  /** Those of them that wait are the person's again. */
  #stopped(some: readonly Message[]): void {
    for (const m of some) {
      if (m.at === 'typed') m.halted = true;
      if (waits(m)) { m.waits = 'stopped'; this.#answer(m, { ok: true, waits: 'stopped' }); }
    }
  }
  /** It doesn't go in: it is there for the person, with the reason. */
  #refused(m: Message, why: NotSent): void {
    Object.assign(m, { at: 'here', waits: 'stopped', not: why });
    this.#answer(m, { ok: false, why, key: m.key });
  }
  #answer(m: Message, s: Said): void {
    m.answer?.(s);
    delete m.answer;
  }

  // --- Sending -----------------------------------------------------------------------------------------------------

  /** Something is new: whatever can go in goes, first to last. */
  #go(o: Outbox): void {
    o.more = true;
    if (!o.busy) void this.#pump(o);
    this.#settle(o);
    this.#tell(o);
  }
  async #pump(o: Outbox): Promise<void> {
    o.busy = true;
    while (o.more) {
      o.more = false;
      while (await this.#next(o).catch(() => this.#failed(o)));
    }
    o.busy = false;
    this.#settle(o);
    this.#moves(o);
    this.#plan(o);
    this.#tell(o);
  }

  /** Something went wrong with the one whose turn it was: it is the person's, and those behind it go on. */
  #failed(o: Outbox): boolean {
    const m = o.all.find((x) => x.at === 'typed') ?? this.#head(o);
    if (!m) return false;
    this.#refused(m, m.at === 'typed' ? 'unsure' : 'silent');
    return true;
  }

  /** The one whose turn it is. */
  #head(o: Outbox): Message | undefined { return o.halts > 0 || !this.#is(o) ? undefined : o.all.find(waits); }

  /** The next one that can go, typed. False: none can. */
  async #next(o: Outbox): Promise<boolean> {
    if (o.covered && this.#head(o)) o.covered = await this.#isCovered(o.id);
    const m = this.#head(o);
    if (!m) return false;
    const why = this.#why(o, m);
    if (why === null) {
      if (m.m.as !== 'command') return this.#type(o, m);
      const name = await this.#nameOf(o.id, m.m);
      // While that was asked anything may have come.
      return this.#head(o) !== m || this.#why(o, m) !== null ? true : this.#type(o, m, name);
    }
    if (why === 'gone') { this.#isGone(o); return false; }
    if (why === 'waking') this.#wake(o);
    this.#wait(o, m, why);
    return false;
  }

  /** What it waits for, as far as it is told; null: nothing. */
  #why({ id, covered, cleared, session }: Outbox, { m, plain, asked = 0 }: Message): WaitsFor | 'gone' | null {
    this.#look(id);
    const t = this.d.terminal(id), live = this.d.live(id), { is, since } = this.#stands.get(id)!, now = Date.now();
    if (!t) return 'gone';
    if (t.asleep) return 'waking';
    const last = this.d.last(id);
    if (last?.is === 'comes') return 'waking';
    if (!t.session) {
      // The one that was to begin didn't.
      if (!last) return 'gone';
      // Claude isn't started again for what waited as it ended, or as it was started in vain, however new.
      if (last.is === 'over') return asked >= Math.max(since.there, since.comes) - SLACK_MS && now - asked < BACK_MS ? 'over' : 'gone';
      return now - since.there < BACK_MS ? 'waking' : 'gone';
    }
    if (live.bridge === 'away' && (now - since.there < BACK_MS || now - since.bridge < CUT_MS)) return 'waking';
    // The one its /clear begins isn't there yet.
    if (cleared?.session === session && now - cleared.at < BACK_MS) return 'waking';
    if (isDue(this.d.schedules(), id, now, is.idle === true)) return 'schedule';
    if (live.bridge !== 'on') return null;
    if (live.status === 'waiting') return live.waiting === 'dialog open' ? 'menu' : 'answer';
    if (covered) return 'menu';
    // In Claude Code's line these would wait as well, and there words that read as a command become one.
    const command = commandOf(m.pasted && m.as === 'words' && !plain ? folded(partsOf(m.text, m.pasted)) : prepared(m.text, m.as));
    const until = m.as === 'shell' || (m.as === 'command' && command && waitsForTheEnd(command.name, command.args)) ? 'free' : m.as === 'words' && command ? 'idle' : null;
    return until !== null && (this.#for(id, until) ?? 0) < NEXT_MS ? 'working' : null;
  }

  /** What the session calls the command that is asked for: Claude Code makes another of a name it doesn't have. */
  async #nameOf(id: string, m: Written): Promise<string | Not<NotSent>> {
    const its = await this.d.commands(id), one = its && named(its.all, commandOf(m.text)?.name ?? '');
    if (!one) return not(!its ? 'silent' : its.whole ? 'unknown' : 'unlisted');
    return one.alone && m.images.length > 0 ? not('pictures') : one.name;
  }

  /** True: it isn't waiting any more. `name`: a command's, or why it can't be typed. */
  async #type(o: Outbox, m: Message, name?: string | Not<NotSent>): Promise<boolean> {
    // Those behind it have their turn next. What only a try tells to be over they wait for until it is: a window would
    // show each of them come and go.
    const isOver = this.d.orders.takes(o.id) && m.waits !== 'waking' && m.waits !== 'busy', still = isOver ? null : m.waits ?? this.#seems(o.id);
    for (const x of o.all) if (waits(x)) x.waits = still;
    Object.assign(m, { at: 'typed', since: Date.now(), ...(typeof name === 'string' ? { m: byName(m.m, name) } : {}) });
    delete m.halted;
    this.#tell(o);
    const clears = name === 'clear';
    if (clears) o.cleared = { at: Date.now(), session: o.session };
    const typed = (its: Outgoing): Promise<Sent> => (this.d.orders.takes(o.id) ? send(this.d.hand, o.id, its) : this.d.unseen.say(o.id, its).then((x) => ({ waits: false, ...x })));
    const r = typeof name === 'object' ? name : await typed(outgoing(m.m)).catch(() => not('unsure'));
    if ('left' in r && r.left !== undefined) this.#leave(o, r.left);
    // It may have been read to be there before anything else said so.
    if (r.ok || (m as Message).at !== 'typed' || !o.all.includes(m)) {
      if ((m as Message).at === 'typed') this.#isIn(o, m, r.ok && r.waits ? 'line' : 'in');
      this.#answer(m, { ok: true, waits: (m as Message).at === 'line' ? 'step' : null });
      return true;
    }
    m.at = 'here';
    if (clears) o.cleared = null;
    const later = await this.#later(o, m, r.why);
    if (later && m.halted) this.#stopped([m]);
    if (later === 'now') return true;
    // While others are being taken out its turn is after that, and that may be all it gave way to.
    if (later) { if (o.halts === 0) this.#wait(o, m, later); return false; }
    // Those behind it don't wait for it.
    this.#refused(m, r.why as NotSent);
    return true;
  }
  /** What is in the way where no bridge tells, as the hooks have it: only the screen says for sure. */
  #seems(id: string): WaitsFor | null {
    const s = this.d.terminal(id)?.session;
    return waitKind(s) ? 'answer' : s?.state === 'running' ? 'working' : null;
  }
  #isIn(o: Outbox, m: Message, at: 'line' | 'in'): void {
    Object.assign(m, { at, waits: null, went: Date.now() });
    delete m.not;
    if (at === 'in') o.last = m;
  }

  /** What one that didn't go in waits for now; null: for the person. 'now': it is tried once more. */
  async #later(o: Outbox, m: Message, why: NotSent | 'working'): Promise<WaitsFor | 'now' | null> {
    const on = this.d.orders.takes(o.id);
    if (why === 'working') m.plain = true;
    if (LATER[why]) return LATER[why]!;
    if (why !== 'menu' && why !== 'silent') return null;
    // A Claude just begun draws its box, and takes keys, a moment after it is there.
    if ((this.#for(o.id, on ? 'bridge' : 'there') ?? 0) < BACK_MS) return 'waking';
    if (!on || why === 'silent') return null;
    if (await this.#isCovered(o.id)) { o.covered = true; return 'menu'; }
    if (m.again) return null;
    m.again = true;
    return 'now';
  }

  /** Whether something of Claude Code's covers its box: only looked at, nothing is typed. */
  async #isCovered(id: string): Promise<boolean> {
    return !(await this.d.orders.ask(id, { t: 'read' })).ok;
  }

  /** It waits, and those behind it with it. */
  #wait(o: Outbox, m: Message, why: WaitsFor): void {
    for (const x of o.all.slice(Math.max(o.all.indexOf(m), 0))) if (waits(x)) { x.waits = why; this.#answer(x, { ok: true, waits: why }); }
  }

  /** No session is there to send anything to: one just written isn't sent. What waited goes in the next one, if that comes by itself. */
  #isGone(o: Outbox): void {
    const is = this.d.terminal(o.id) !== undefined && this.d.last(o.id)?.is === 'between' && Date.now() - this.#stands.get(o.id)!.since.there < RETURN_MS;
    for (const m of o.all.filter(waits)) {
      if (m.answer) this.#refused(m, 'gone'); else m.waits = is ? 'waking' : 'stopped';
    }
  }

  #wake(o: Outbox): void {
    if (o.waking || !this.d.terminal(o.id)?.asleep) return;
    o.waking = true;
    const over = (is: boolean) => {
      o.waking = false;
      if (!is) this.#stopped(o.all);
      this.#go(o);
    };
    this.d.wake(o.id).then(() => over(true), () => over(false));
  }

  /** When to look again, for what nothing tells of. */
  #plan(o: Outbox): void {
    if (o.timer) clearTimeout(o.timer);
    o.timer = null;
    if (!this.#is(o)) return;
    const { id } = o, head = o.halts > 0 ? undefined : o.all.find(waits), on = this.d.orders.takes(id), at: number[] = [];
    for (const m of o.all) if (m.at === 'in') at.push(Math.max(m.went + READ_MS - Date.now(), LOOK_MS));
    // What is in a line, and that is no more.
    const ended = this.#ended(o);
    if (ended !== null && (o.rows.length > 0 || o.all.some((m) => m.at === 'line'))) at.push(Math.max(ended - Date.now(), 0));
    if (head && on && head.waits === 'working') {
      if ((['free', 'idle'] as const).some((f) => (this.#for(id, f) ?? NEXT_MS) < NEXT_MS)) at.push(NEXT_MS);
    } else if (head && !(on && !o.covered && (head.waits === 'answer' || head.waits === 'menu'))) at.push(o.looks++ < OFTEN ? LOOK_MS : SELDOM_MS);
    else o.looks = 0;
    if (at.length === 0) return;
    o.timer = setTimeout(() => { o.timer = null; this.#go(o); }, Math.min(...at));
    o.timer.unref?.();
  }

  // --- What came of them -------------------------------------------------------------------------------------------

  /** What is sure to have gone in, and wasn't read, isn't on its way any more. */
  #settle(o: Outbox): void {
    if (!this.#is(o)) return;
    const { status, waiting, turn } = this.d.live(o.id), s = this.#stands.get(o.id), now = Date.now(), ended = this.#ended(o);
    // Told to leave, it did.
    if (s && !s.is.there) o.all = o.all.filter((m) => !(isTheirs(m) && isLeave(m.m)));
    if (ended !== null && now >= ended) this.#over(o, o.cut ?? ended - BACK_MS);
    o.all = o.all.filter((m) => {
      if (m.at !== 'in') return true;
      if (m.m.as === 'command' && status === 'waiting' && waiting === 'dialog open') return false;
      if (now - m.went < READ_MS) return true;
      if (m.m.as !== 'words' || m.went === 0) return false;
      // A hook may look at a prompt for long before its turn begins. With the bridge cut nothing tells.
      return o.cut !== null && (ended !== null || now - o.cut < BACK_MS) ? true : status !== 'idle' && !(turn && turn.at >= m.since - SLACK_MS && now - turn.at >= READ_MS);
    });
    if (o.all.length === 0) o.became.clear();
  }

  /** All was read until now. What Claude had in line, and is nowhere though it rests for as long as a hook may take, didn't come through as far as anybody can tell. */
  #lapse(o: Outbox): void {
    const rests = this.#for(o.id, 'idle') ?? 0;
    for (const m of o.all) if (m.at === 'line' && m.row === null && rests >= HOOK_MS) Object.assign(m, { at: 'here', waits: 'stopped', not: 'unsure' });
    this.#settle(o);
  }

  /** A turn, or a row of one, was read: the first of the messages that `is` it is there. */
  #became(o: Outbox, id: string, at: number | null, is: (m: Written) => boolean): void {
    if (o.became.has(id)) return;
    const m = o.all.find((x) => (isTheirs(x) || (at ?? Infinity) <= (x.had ?? 0)) && (at === null || at >= x.since - SLACK_MS) && is(x.m));
    if (!m) return;
    o.became.add(id);
    o.last = m;
    this.#isOut(o, m.row);
    this.#drop(o, m);
  }

  #rows(o: Outbox, line: readonly Queued[], how?: Part): void {
    const afresh = how === 'afresh', from = how === 'before' ? o.ended : Math.max(o.ended, this.#stands.get(o.id)?.began ?? 0);
    if (afresh) for (const m of o.all) if (!line.some((q) => q.id === m.row)) m.row = null;
    // One from before a conversation was gone on with is of a line that is no more.
    const isOut = (q: Queued) => o.out.has(q.id) || (q.at !== null && q.at <= from);
    for (const q of line) {
      if (q.gone) o.others.delete(q.id);
      else if (q.text === null && (q.at ?? 0) > this.d.lastInput(o.id) + ENTER_MS) o.others.add(q.id);
      if (isOut(q)) { if (q.gone) o.out.delete(q.id); continue; }
      const m = o.all.find((x) => x.row === q.id) ?? o.all.find((x) => isTheirs(x) && x.at !== 'in' && x.row === null && (q.at === null || q.at >= x.since - SLACK_MS) && isTold(x.m, q.text));
      if (!m) continue;
      m.row = q.gone ? null : q.id;
      if (q.gone === 'back') this.#drop(o, m);
      else if (q.gone === 'never') { Object.assign(m, { at: 'here', waits: 'stopped' }); delete m.not; }
      else this.#isIn(o, m, q.gone ? 'in' : 'line');
    }
    o.rows = line.filter((q) => !q.gone && !isOut(q) && (!o.others.has(q.id) || o.all.some((m) => m.row === q.id)));
    // A page that doesn't tell of one is from long after it went in: but not the first of a session that began since.
    if (afresh && !o.unread) for (const m of o.all) if (m.at === 'line' && m.row === null && Date.now() - m.went >= HOOK_MS) Object.assign(m, { at: 'in', went: 0 });
    if (afresh) o.unread = false;
    if (!o.busy) this.#plan(o);
  }

  /**
   * `run` has the messages to itself: none goes in, and what is read of the line meanwhile counts after it. `known`: what
   * Claude Code has when it is asked; what it had when it was asked last.
   */
  async #alone<T>(o: Outbox, run: (known: (() => Had) & { last(): Had }) => Promise<T>): Promise<T> {
    let had = this.#has(o);
    o.halts++;
    try {
      return await run(Object.assign(() => had = this.#has(o), { last: () => had }));
    } finally {
      o.halts--;
      if (o.halts === 0 && o.late) { const { line, how } = o.late; o.late = null; this.#rows(o, line, how); }
      this.#go(o);
    }
  }

  #has(o: Outbox): Had {
    const { last, read } = o, of: InTheirs[] = [], line: Theirs[] = [], add = (m: Message | null, row: string | null, told: Told) => { of.push({ m, row }); line.push(theirs(m, told)); };
    for (const q of o.rows) add(o.all.find((m) => m.row === q.id) ?? null, q.id, q);
    for (const m of o.all) if (m.at === 'line' && m.row === null) add(m, null, asTold(m.m));
    // What was read since it was typed is what it became, or another.
    const since = read && read.at > (last?.since ?? 0) ? read.prompt : null;
    return {
      of, line, its: (i) => (i === null ? { m: null, row: null } : of[i]!),
      prompt: last && (!since || isPrompt(last.m, since)) ? theirs(last, since ?? { ...asTold(last.m), text: asTold(last.m).text ?? last.m.text }) : read && theirs(null, read.prompt)
    };
  }

  /** What came back waits for the person: as the message it was, when it is one of the chat's; else by its row's name. */
  #again(o: Outbox, its: Outgoing, was: InTheirs): Message {
    const m = chats(its, was);
    this.#isOut(o, was.row);
    this.#drop(o, m);
    Object.assign(m, { at: 'here', waits: 'stopped', row: null });
    const next = o.all.findIndex(waits);
    o.all.splice(next < 0 ? o.all.length : next, 0, m);
    return m;
  }

  /** One that had to come out of the line is in it again, in a row not read yet. */
  #inLine(o: Outbox, its: Outgoing, was: InTheirs, from: number): void {
    const m = chats(its, was);
    this.#isOut(o, was.row);
    this.#drop(o, m);
    o.all.push(Object.assign(m, { at: 'line', waits: null, row: null, since: from, went: Date.now() }));
  }

  /** A draft that couldn't be put back in the terminal's box is here instead. */
  #leave(o: Outbox, text: string): void { o.all.push({ ...fresh({ text, as: 'words', images: [] }), waits: 'stopped', box: true }); }

  // --- Telling -----------------------------------------------------------------------------------------------------

  #isNew(o: Outbox): boolean {
    this.#save(o);
    const now = this.of(o.id).map((p) => `${p.key} ${p.is} ${p.not ?? ''}`).join('\n');
    if (now === o.told) return false;
    o.told = now;
    return true;
  }
  #tell(o: Outbox): void {
    if (this.#is(o)) { if (this.#isNew(o)) this.d.changed(o.id); } else if (this.d.terminal(o.id)) this.#late(o);
  }
  /** What was under way as the chat was turned off is over: what came of it is with what was kept then, for when it is on again. */
  #late(o: Outbox): void {
    const now = this.#of(o.id);
    for (const m of o.all) if (m.at === 'here' && !now.all.some((x) => x.key === m.key)) now.all.push({ ...m, waits: 'stopped' });
    this.#save(now);
  }

  #save(o: Outbox): void {
    const waiting = o.all.filter((m) => m.at === 'here'), now = toSave(waiting);
    if (now === o.saved) return;
    o.saved = now;
    this.d.keep(o.id, waiting.map(({ key, m, not, box, since, had, undone }) => ({ key, m, ...(not ? { not } : {}), ...(box ? { box } : {}), ...(since > 0 ? { since } : {}), ...(had ? { had } : {}), ...(undone ? { undone } : {}) })));
  }
}

/** One in Claude Code's line: which message it is here, when it is the chat's, and its row there, once read. */
interface InTheirs { m: Message | null; row: string | null }
/** All that Claude Code is known to have. `its`: what is known of one of its line; null: one nobody knew of. */
interface Had extends Known { of: InTheirs[]; its(i: number | null): InTheirs }
/** The message that one of theirs is from now on: the one it was, or one by its row's name. */
const chats = ({ text, pasted, as }: Outgoing, { m, row }: InTheirs): Message => m ?? { ...fresh({ text, ...(pasted ? { pasted } : {}), as, images: [] }), ...(row === null ? {} : { key: row }) };
/** As it is told, but for the breaks around what was pasted in one of the chat's: those are known here. */
const theirs = (m: Message | null, told: Told): Theirs => { const { text, pasted } = m && told.pasted ? asTold(m.m) : told; return { text, ...(pasted ? { pasted } : {}), mine: m && outgoing(m.m) }; };

const total = <T>(all: readonly T[], of: (x: T) => number): number => all.reduce((n, x) => n + of(x), 0);
/** With as much of how its pictures look as there is room for beside the others'. */
function lighter(m: Written, others: readonly Kept[]): Written {
  let room = MOST_LOOKS - total(others.flatMap((x) => x.m.images), (i) => i.thumb?.length ?? 0);
  return m.images.some((i) => i.thumb) ? { ...m, images: m.images.map((i) => ((room -= i.thumb?.length ?? 0) >= 0 ? i : { ...i, thumb: null })) } : m;
}

const toSave = (all: readonly Kept[]): string => all.map((m) => `${m.key} ${m.not ?? ''}`).join('\n');

/** Words go in line where Claude is at a turn: said so from the first moment. */
function isAt({ at, waits: why, m }: Message, { turn }: LiveState): Pending['is'] {
  if (why) return why;
  return at === 'line' || (at !== 'in' && m.as === 'words' && turn) ? 'step' : 'going';
}
