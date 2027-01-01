// From the chat's field to Claude, and back: what is written goes; what didn't go in, and what is taken back, is in the
// field again. Main has every message from here until the conversation has it (its `pending`): what waits is drawn from there.
import type { ChatApi, ChosenMode } from '@shared/api';
import { leaves, named, type Commands } from '@shared/chat/commands';
import { MAX_PASTED, MAX_PICTURES, type Draft as Theirs, type Halted, type Moded, type NotSent, type Taken, type Written } from '@shared/chat/pending';
import { MOST_TEXT, nameIn, partsOf } from '@shared/chat/text';
import { alike, bare, drafts as ours, EMPTY, isEmpty, joined, type Draft, type Drafts } from './draft';
import { Each } from './each';
import { commands } from './known';
import { Leaving } from './leaving';
import { placed, whole } from './pastes';
import { acted } from './peek';

type Why<T> = Extract<T, { ok: false }> extends { why: infer W } ? W : never;
/**
 * What didn't come through, and why. 'long': no message can be. 'many': with so many pictures. 'mended': what is in the
 * field isn't what was sent any more. 'lost': main didn't take it, nor answer. 'stays': something came back that only the terminal can send, and is there. 'other': Claude Code went on in
 * another mode. `to`: the mode that was chosen, `from`: the one the session was in, if that is known. `command`: one that
 * wasn't in the field.
 */
export interface Notice { act: 'send' | 'stop' | 'back' | 'mode'; command?: string; why: NotSent | Why<Halted> | Why<Taken> | Why<Moded> | 'long' | 'many' | 'mended' | 'lost' | 'stays' | 'other'; to?: ChosenMode; from?: string | null }

/** What a message that was sent waits for before it goes: a picture on its way into it, or the mode that was chosen. */
export interface Hold { by: 'picture' | 'mode' }

/** A mode that was chosen. 'done': Claude Code is in it, as main heard; 'not': it isn't. */
export interface Change { to: ChosenMode; is: 'going' | 'done' | 'not' }
/** The window hears of every mode on the way a little after main's answer. */
const TOLD_MS = 300;
/** So soon after it was said that the mode isn't the one chosen, nobody has read it: what is sent was for that mode. */
const READ_MS = 1500;

/** These may be there already, or in the terminal's own box: the person looks first. */
const THERE: readonly NotSent[] = ['typed', 'unsure'];
/** How a message was written; how it and its pictures look is told by the message itself. */
interface Wrote { m: Written; d: Draft }
/** So many of a terminal's last ones are kept, of so many terminals. */
const LAST = 20, MOST = 50;
const isSame = (a: Written, b: Written): boolean => a.text === b.text && a.as === b.as && a.images.length === b.images.length && a.images.every((i, n) => i.path === b.images[n]!.path);

/** Not as what it is: as words, whatever they begin with; or alone, without its pictures, which stay. */
export type How = 'words' | 'alone';

/** As it goes: every paste whole in its place. `name`: of the command it is. */
function written({ text: its, shell, pastes, images }: Draft, how?: How): { m: Written; name: string | null } {
  const { text, pasted } = whole(its, pastes);
  if (shell) return { m: { text, as: 'shell', images }, name: null };
  if (images.length === 0 && leaves(text)) return { m: { text: '/exit', as: 'command', images }, name: 'exit' };
  // What was pasted asks for none, as in Claude Code's own box.
  const name = how === 'words' ? null : nameIn(partsOf(text, pasted));
  return { m: { text, ...(pasted.length > 0 ? { pasted: pasted.slice(0, MAX_PASTED) } : {}), as: name === null ? 'words' : 'command', images }, name };
}

export class Sending {
  /**
   * What to say over a field, about the draft it holds: once that changes it is over, for good. That the mode isn't the one
   * chosen is about whatever goes next: it stands until then. So does it that one was changed before it could go, as long
   * as there is something to send.
   */
  readonly notices = new Each<Notice & { of: Draft; at: number }>();
  /** Stops looking for that. */
  private readonly over = new Map<string, () => void>();
  /** What was sent from a field and is still there. */
  readonly holds = new Each<Hold>();
  /** What is written in a terminal's own box, for its chat's field. */
  readonly offers = new Each<Theirs>();
  /** Where a session's mode is going. */
  readonly changing = new Each<Change>();
  /** What comes of it: whether it got there. */
  private readonly changes = new Map<string, Promise<boolean>>();
  /** The keys of those on their way back to a field. */
  readonly taking = new Each<readonly string[]>();
  /** Where something is being told from around the field. */
  private readonly telling = new Set<string>();
  /** By terminal, what couldn't be told again from the message alone. */
  private readonly sent = new Each<readonly Wrote[]>(MOST);

  /** `has`: what each session can be told to do, as far as it is known here. `gives`: a command is on its way there. */
  constructor(
    private readonly api: () => Pick<ChatApi, 'send' | 'stop' | 'takeBack' | 'draft' | 'mode'>, private readonly drafts: Drafts,
    private readonly has: { of(id: string): Commands | undefined; ask(id: string): void }, private readonly gives: (id: string) => void = () => {}
  ) {}

  /**
   * What is in the field, for Claude: as it is now, with all that is on its way there, and in the mode that was chosen
   * before, or not at all.
   */
  async send(id: string, how?: How): Promise<void> {
    if (this.notices.get(id)?.why === 'mended') this.hush(id);
    const coming = this.drafts.coming(id), change = this.changes.get(id), its = new Leaving(this.drafts, id, () => this.mended(id));
    const can = (!coming && !change) || await this.isClear(id, its, coming, change);
    its.over();
    if (!can || this.isUnread(id)) return;
    const [all, rest] = its.parts(), [d, stays] = how === 'alone' ? [{ ...all, images: [] }, { ...rest, images: this.drafts.get(id).images }] : [all, rest], { m, name } = written(d, how);
    if (m.text.trim() === '' && m.images.length === 0) return;
    if (m.text.length > MOST_TEXT) { this.say(id, 'send', 'long'); return; }
    if (m.images.length > MAX_PICTURES) { this.say(id, 'send', 'many'); return; }
    const has = name === null ? undefined : this.has.of(id), known = has && named(has.all, name!);
    if (has?.whole && !known) {
      this.say(id, 'send', 'unknown');
      this.has.ask(id);
      return;
    }
    if ((known?.alone || m.as === 'shell') && m.images.length > 0) { this.say(id, 'send', 'pictures'); return; }
    this.hush(id);
    this.drafts.leaves(id, d, stays);
    if (m.as === 'command') this.gives(id);
    const left = this.drafts.get(id);
    const others = (this.sent.get(id) ?? []).filter((s) => !isSame(s.m, m));
    this.sent.set(id, m.text === d.text ? others : [...others, { m: bare(m), d: bare(d) }].slice(-LAST));
    const r = await this.api().send(id, m).catch(() => null);
    // Atelier hasn't got it: it is nowhere but here.
    if (r === null || (!r.ok && r.key === undefined)) { this.put(id, joined(d, this.drafts.get(id)), r?.why ?? 'lost'); return; }
    this.offers.set(id, undefined);
    const now = this.drafts.get(id);
    if (r.ok || THERE.includes(r.why) || (!isEmpty(now) && !alike(now, left))) return;
    const back = await this.bring(id, r.key!);
    if (back?.ok) this.put(id, joined(d, this.drafts.get(id)), r.why);
  }

  /** Whether it can go, once all that it waits for is there. */
  private async isClear(id: string, its: Leaving, coming: Promise<boolean> | null, change: Promise<boolean> | undefined): Promise<boolean> {
    const all = !coming || await this.until(id, 'picture', Promise.race([coming, its.changed]));
    if (all === false) this.say(id, 'send', 'image');
    return !!all && (!change || !!await this.until(id, 'mode', Promise.race([change, its.changed])));
  }

  /** Somebody goes on with it: it waits for nothing any more. Taken out, there is nothing to say of it. */
  private mended(id: string): void {
    this.holds.set(id, undefined);
    if (!isEmpty(this.drafts.get(id))) this.say(id, 'send', 'mended');
  }

  /** Meanwhile it is told. The one sent last is the last to go. */
  private async until<T>(id: string, by: Hold['by'], its: Promise<T>): Promise<T> {
    const mine: Hold = { by };
    this.holds.set(id, mine);
    const r = await its;
    if (this.holds.get(id) === mine) this.holds.set(id, undefined);
    return r;
  }

  /** The mode isn't the one that was chosen, and nobody can have read that yet. */
  private isUnread(id: string): boolean {
    const said = this.notices.get(id);
    return said?.act === 'mode' && Date.now() - said.at < READ_MS;
  }

  /** A command given from around the field, whose words stay where they are. False: it didn't go in, and won't by itself. */
  command(id: string, text: string): Promise<boolean> {
    this.gives(id);
    return this.give(id, { text, as: 'command', images: [] });
  }
  /** Words, the same way: for Claude, in the mode that was chosen. Once, however often they are asked for till then. `goes`: they are on their way. */
  async tell(id: string, text: string, goes: () => void): Promise<boolean> {
    if (this.telling.has(id)) return false;
    this.telling.add(id);
    try {
      const change = this.changes.get(id);
      if (change && !await this.until(id, 'mode', change)) return false;
      if (this.isUnread(id)) return false;
      goes();
      return await this.give(id, { text, as: 'words', images: [] });
    } finally { this.telling.delete(id); }
  }
  private async give(id: string, m: Written): Promise<boolean> {
    this.hush(id);
    const said = await this.api().send(id, m).catch(() => null);
    if (said?.ok) return true;
    // It can be given again where it was. One that may be there already is in line, for the person to look first.
    if (said && THERE.includes(said.why)) return false;
    if (said?.key) await this.bring(id, said.key);
    this.say(id, 'send', said?.why ?? 'lost', m.as === 'command' ? { command: m.text } : {});
    return false;
  }

  /** A message is in the field again. False: it isn't; or it is on its way there already. */
  async takeBack(id: string, key: string): Promise<boolean> {
    if (this.taking.get(id)?.includes(key)) return false;
    const r = await this.bring(id, key);
    if (!r?.ok) { this.say(id, 'back', r?.why ?? 'lost'); return false; }
    const { message: m } = r, its = this.asWritten(id, m), here = this.drafts.get(id);
    // Before the words that are there; a command would take them for its own.
    this.drafts.set(id, m.as === 'command' ? joined(here, its) : joined(its, here));
    return true;
  }

  private async bring(id: string, key: string): Promise<Taken | null> {
    this.taking.set(id, [...this.taking.get(id) ?? [], key]);
    const r = await this.api().takeBack(id, key).catch(() => null), still = this.taking.get(id)!.filter((k) => k !== key);
    this.taking.set(id, still.length > 0 ? still : undefined);
    return r;
  }

  /** 'send': what is in line goes in at once. */
  async stop(id: string, how: 'stop' | 'send'): Promise<void> {
    if (this.notices.get(id)?.act !== 'mode') this.hush(id);
    const r = await this.api().stop(id, how).catch(() => null);
    if (r?.key && isEmpty(this.drafts.get(id))) await this.takeBack(id, r.key);
    if (!r) this.say(id, 'stop', 'lost');
    else if (!r.ok && r.why !== 'idle') this.say(id, 'stop', r.why);
    else if (r.stays) this.say(id, 'stop', 'stays');
  }

  /** The session's permission mode is another: whether it is. Nothing is said to Claude in between. `to` null: the next one. */
  async mode(id: string, to: ChosenMode | null): Promise<boolean> {
    this.hush(id);
    this.changing.set(id, to ? { to, is: 'going' } : undefined);
    const change = this.api().mode(id, to).catch(() => null), there = change.then((r) => !!r?.ok);
    this.changes.set(id, there);
    const r = await change, ok = await there;
    // Another was chosen since.
    if (this.changes.get(id) !== there) return ok;
    this.changes.delete(id);
    if (to) {
      const its: Change = { to, is: ok ? 'done' : 'not' };
      this.changing.set(id, its);
      setTimeout(() => { if (this.changing.get(id) === its) this.changing.set(id, undefined); }, TOLD_MS);
    }
    if (!r?.ok) this.say(id, 'mode', r?.why ?? 'lost', to ? { to, from: r?.from ?? null } : {});
    return ok;
  }

  /** The mode was chosen with something else, a plan, and the session is in another. */
  unlike(id: string, to: ChosenMode): void { this.say(id, 'mode', 'other', { to }); }

  /** Looks whether something is written in the terminal's own box. */
  async look(id: string): Promise<void> { this.offers.set(id, await this.api().draft(id, false).catch(() => null) ?? undefined); }

  /** What is written there is in the field instead. */
  async take(id: string): Promise<void> {
    const its = await this.api().draft(id, true).catch(() => null);
    this.offers.set(id, its && its.text === null ? its : undefined);
    if (its && its.text !== null) this.drafts.set(id, joined(this.drafts.get(id), { ...EMPTY, text: its.text, shell: its.shell }));
  }

  private put(id: string, d: Draft, why: Notice['why']): void {
    this.drafts.set(id, d);
    this.say(id, 'send', why);
  }
  private say(id: string, act: Notice['act'], why: Notice['why'], its: Pick<Notice, 'to' | 'from' | 'command'> = {}): void {
    this.hush(id);
    const of = this.drafts.get(id);
    this.notices.set(id, { act, why, ...its, of, at: Date.now() });
    if (act !== 'mode') this.over.set(id, this.drafts.on(id, () => { const now = this.drafts.get(id); if (why === 'mended' ? isEmpty(now) : !alike(of, now)) this.hush(id); }));
  }
  /** What was said there is over. */
  hush(id: string): void {
    this.over.get(id)?.();
    this.over.delete(id);
    this.notices.set(id, undefined);
  }

  /** With its pastes folded; one of ours, just as it was. */
  private asWritten(id: string, m: Written): Draft {
    const its = this.sent.get(id)?.find((s) => isSame(s.m, m))?.d ?? { ...placed(m.text, m.pasted), shell: m.as === 'shell' };
    return { ...its, images: m.images };
  }
}

export const sending = new Sending(() => window.atelier.chat, ours, commands, acted);
