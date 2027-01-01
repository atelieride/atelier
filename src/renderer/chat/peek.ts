// The terminal over its chat, for what lives there: a panel or a menu of Claude Code's own, or what it asks with every
// choice it offers. It comes by itself only for something just done in the chat, goes by itself when that is over, and
// opens from a button for all else. What it is, where and how it is drawn: panel.ts, PeekSheet.tsx.
import type { Pending } from '@shared/chat/pending';
import type { TerminalInfo } from '@shared/protocol';
import { waitKind } from '@shared/session-view';
import { useApp } from '../store';
import { alike, drafts, EMPTY, isEmpty, type Draft } from './draft';
import { Each } from './each';
import type { ChatState } from './feed';
import { chatFront } from './slice';

/** What of Claude Code's waits for a person in a terminal: a panel or a menu of its own; an answer to what it asks. */
export type Waits = 'menu' | 'request' | null;
/** What it waits for with one of its own open, in its words. */
const MENU = 'dialog open';

/** `seen`: a panel or a menu is on the terminal's screen. */
export function whatWaits(term: Pick<TerminalInfo, 'session' | 'asleep' | 'over'> | undefined, { live, pending }: Pick<ChatState, 'live' | 'pending'>, seen: boolean): Waits {
  // Nobody tells of what is asked before there is a session.
  if (!term?.session) return term?.over?.comes && seen ? 'menu' : null;
  if (term.asleep) return null;
  const told = live.bridge === 'on', waits = told && live.status === 'waiting';
  if (waits && live.waiting === MENU) return 'menu';
  // What is asked while a panel is open is drawn once that is closed.
  if (waits || (!told && waitKind(term.session))) return seen ? 'menu' : 'request';
  // One that opens while Claude works isn't told of; and nobody tells where no bridge is.
  return pending.some((p) => p.is === 'menu') || (seen && (!told || live.status === 'busy')) ? 'menu' : null;
}

/** So long after something done in the chat, what opens is of that. */
const DONE_MS = 2000;
/** One that is told of is drawn in a moment. Where the screen doesn't show it, it is waited for no longer than this. */
const DRAWN_MS = 250;
/** Nothing waits any more, or it is another panel that opens. */
const OVER_MS = 50;
/** Closed from here, one is gone well before this. */
const CLOSED_MS = 1000;
/** Whoever has just sent a message may be writing the next one: whether they are is seen by then. */
const HANDS_MS = 1000;

/**
 * What a chat on screen knows. `changes`: its permission mode is being changed from there. `ended`: its Claude is gone, and
 * what is there is a shell. `comes`: one is being started there, and has no session yet.
 */
export interface Heard { waits: Waits; drawn: boolean; pending: readonly Pending[]; changes: boolean; ended: boolean; comes?: boolean }

/** Something done in a chat. `draft`: what the field held then; null: that was a while ago, and the person is at something else. */
interface Did { at: number; draft: Draft | null }

/** A Claude that is being started. `pending`: what waited there when it was heard of last, `at`: since when. `there`: since when it is, once it is. */
interface Comes { pending: readonly Pending[]; at: number; there: number | null }

interface Its {
  /** Its chat is on screen. */
  here: boolean;
  waits: Waits;
  /** What it is up for: it goes with that. Null: nothing waited yet. */
  for: Waits;
  /** What is open was opened from the chat. */
  own: boolean;
  /** Its Claude was gone when it was heard of last. */
  ended: boolean;
  /** Its Claude is being started, or was until a moment ago. */
  comes: Comes | null;
  /** Its sheet comes by itself, if the field holds this still. */
  rises: Draft | null;
  /** The last thing done there. */
  did: Did | null;
  /** The commands that waited for something, as they were given, and those that went; null: its chat hasn't been on screen. */
  waited: Map<string, Did>;
  went: Set<string> | null;
  /** One of them was on its way still, when last heard of. */
  goes: boolean;
  /** It is being closed from the chat. */
  closes: object | null;
  /** What it waits for next, unless it is the same again in a moment. */
  over?: ReturnType<typeof setTimeout> | undefined;
  soon?: ReturnType<typeof setTimeout> | undefined;
}

export interface PeekDeps {
  /** The terminals that are up over their chats, which their views are drawn by. */
  up(): readonly string[];
  show(ids: string[]): void;
  /** What is in a chat's field. */
  draft(id: string): Draft;
  /** That terminal shows its chat. */
  front(id: string): boolean;
  /** Closes a panel: whether it did. */
  close(id: string): Promise<boolean>;
}

export class Peeks {
  /** The terminals with a menu open that their chats have to say something of. */
  readonly menus = new Each<true>();
  private readonly all = new Map<string, Its>();

  constructor(private readonly d: PeekDeps) {}

  /** Something was done in the chat that may open a panel or a menu. */
  acted(id: string): void { this.of(id).did = this.now(id); }

  isHere(id: string): boolean { return this.all.get(id)?.here === true; }

  /** It is up: until what waits there now is over, or what comes first. */
  open(id: string): void {
    const its = this.of(id), up = this.d.up();
    its.for = its.waits;
    // One that is gone, or has no chat any more, may never have said so.
    if (!up.includes(id)) this.d.show([...up.filter((x) => this.d.front(x)), id]);
  }

  /** It is put away. A panel that was opened from the chat goes too; what Claude Code opened by itself, or asks, stays. */
  close(id: string): void {
    const its = this.of(id);
    this.down(id);
    if (!its.own) return;
    const mine = its.closes = {}, still = () => { if (its.closes === mine) { its.closes = null; this.says(id, its); } };
    this.says(id, its);
    void this.d.close(id).then((done) => { if (done) setTimeout(still, CLOSED_MS); else still(); });
  }

  /** Whatever its chat hears, for as long as that is on screen. */
  hears(id: string, { waits: now, drawn, pending, changes, ended, comes = false }: Heard): void {
    const its = this.of(id);
    its.here = true;
    if (ended && !its.ended) this.down(id);
    its.ended = ended;
    this.commands(id, its, pending);
    if (changes) this.acted(id);
    clearTimeout(its.over);
    if (comes) its.comes ??= { pending, at: 0, there: null }; else if (its.comes) its.comes = Date.now() - (its.comes.there ??= Date.now()) <= DONE_MS ? its.comes : null;
    // Given while something is asked there, a message can't go in before that is answered.
    if (comes && its.comes!.pending !== pending) {
      Object.assign(its.comes!, { pending, at: Date.now() });
      if (its.waits === 'menu') its.rises = EMPTY;
    }
    // One question of a sign-in goes before the next is there.
    const waits = comes && its.waits === 'menu' ? 'menu' : now;
    if (waits !== its.waits) {
      const turns = () => this.turns(id, its, waits);
      // With something done here since one was closed from here, what comes after that is another one.
      if ((waits === null || its.waits === 'menu') && !(its.closes && its.did)) its.over = setTimeout(turns, OVER_MS); else turns();
    }
    if (drawn && its.waits === 'menu') this.rise(id, its);
  }

  /** Its chat isn't on screen any more. Behind another session it is as it was when it comes back; its terminal has nothing over it. */
  leaves(id: string): void {
    const its = this.of(id);
    clearTimeout(its.over);
    its.here = false;
    its.rises = null;
    if (this.d.front(id)) return;
    its.closes = null;
    this.down(id);
    this.menus.set(id, undefined);
    this.all.delete(id);
  }

  private of(id: string): Its {
    let its = this.all.get(id);
    if (!its) this.all.set(id, its = { here: false, waits: null, for: null, own: false, ended: false, comes: null, rises: null, did: null, waited: new Map(), went: null, goes: false, closes: null });
    return its;
  }

  private now(id: string): Did { return { at: Date.now(), draft: this.d.draft(id) }; }

  /** A command that goes is something done there. One that waited for its turn was given then: the person may be at something else by now. */
  private commands(id: string, its: Its, pending: readonly Pending[]): void {
    // It may take a while to go in, as where someone types in the terminal: it was being done until now.
    if (its.goes && its.did) its.did.at = Date.now();
    const all = pending.filter((p) => p.as === 'command'), went = all.filter((p) => p.is === 'going' || its.went?.has(p.key)).map((p) => p.key);
    const waited = all.filter((p) => (p.is !== 'going' && p.is !== 'waking') || its.waited.has(p.key)), goes = its.went && went.find((key) => !its.went!.has(key));
    its.went = new Set(went);
    its.goes = all.some((p) => p.is === 'going');
    its.waited = new Map(waited.map(({ key }) => [key, its.waited.get(key) ?? this.now(id)]));
    if (!goes) return;
    const given = its.waited.get(goes) ?? this.now(id);
    its.did = { at: Date.now(), draft: Date.now() - given.at <= DONE_MS ? given.draft : null };
  }

  private turns(id: string, its: Its, waits: Waits): void {
    its.waits = waits;
    its.closes = null;
    clearTimeout(its.soon);
    const done = its.did && Date.now() - its.did.at <= DONE_MS ? its.did : null, menu = waits === 'menu';
    // What is asked as a Claude starts is of its start, and nothing that a chat may close: the way out of it ends that Claude.
    its.own = menu && !its.comes && done !== null;
    its.rises = !menu ? null : its.comes ? EMPTY : done?.draft ?? null;
    if (menu) its.did = null;
    if (its.rises) its.soon = setTimeout(() => this.rise(id, its), DRAWN_MS);
    if (its.for === null) its.for = waits; else if (waits === null || (its.for === 'menu' && !menu)) this.down(id);
    this.says(id, its);
  }

  private rise(id: string, its: Its): void {
    if (!its.rises) return;
    const still = its.comes ? its.comes.at + HANDS_MS - Date.now() : 0;
    clearTimeout(its.soon);
    if (still > 0) { its.soon = setTimeout(() => this.rise(id, its), still); return; }
    const { rises } = its, now = this.d.draft(id);
    its.rises = null;
    if (alike(rises, now) || (isEmpty(rises) && isEmpty(now))) this.open(id);
  }

  private down(id: string): void {
    const up = this.d.up();
    if (up.includes(id)) this.d.show(up.filter((x) => x !== id));
  }

  private says(id: string, its: Its): void { this.menus.set(id, its.waits === 'menu' && !its.closes ? true : undefined); }
}

export const peeks = new Peeks({
  up: () => useApp.getState().chatPeeks, show: (chatPeeks) => useApp.setState({ chatPeeks }), draft: drafts.get, front: (id) => chatFront(useApp.getState(), id),
  close: (id) => window.atelier.chat.closeMenu(id).then((r) => r?.ok === true, () => false)
});

/** The terminal comes over its chat: what Claude asks, with all its choices; a menu; whatever is there. */
export const openPeek = (id: string): void => peeks.open(id);
export const closePeek = (id: string): void => peeks.close(id);
/** Whether that chat is on screen. */
export const isHere = (id: string): boolean => peeks.isHere(id);
/** Something was done in the chat, just now, that may open a panel or a menu of Claude Code's: its terminal comes over it then. */
export const acted = (id: string): void => peeks.acted(id);
