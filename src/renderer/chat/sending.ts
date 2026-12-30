// From the chat's field to Claude, and back: what is written goes; what didn't go in, and what is taken back, is in the
// field again. Main has every message from here until the conversation has it (its `pending`): what waits is drawn from there.
import type { ChatApi, ChosenMode } from '@shared/api';
import { leaves, named, type Commands } from '@shared/chat/commands';
import { MAX_PASTED, MAX_PICTURES, type Draft as Theirs, type Halted, type Moded, type NotSent, type Taken, type Written } from '@shared/chat/pending';
import { MOST_TEXT, nameIn, partsOf } from '@shared/chat/text';
import { alike, bare, drafts as ours, EMPTY, isEmpty, joined, type Draft, type Drafts } from './draft';
import { Each } from './each';
import { commands } from './known';
import { placed, whole } from './pastes';

type Why<T> = Extract<T, { ok: false }> extends { why: infer W } ? W : never;
/**
 * What didn't come through, and why. 'long': no message can be. 'many': with so many pictures. 'lost': main didn't take it,
 * nor answer. 'stays': something came back that only the terminal can send, and is there. `to`: the mode that was chosen,
 * `from`: the one the session was in, if that is known.
 */
export interface Notice { act: 'send' | 'stop' | 'back' | 'mode'; why: NotSent | Why<Halted> | Why<Taken> | Why<Moded> | 'long' | 'many' | 'lost' | 'stays'; to?: ChosenMode; from?: string | null }

/** A mode that was chosen. 'done': Claude Code is in it, as main heard; 'not': it isn't. */
export interface Change { to: ChosenMode; is: 'going' | 'done' | 'not' }
/** The window hears of every mode on the way a little after main's answer. */
const TOLD_MS = 300;

/** These may be there already, or in the terminal's own box: the person looks first. */
const THERE: readonly NotSent[] = ['typed', 'unsure'];
/** How a message was written; how it and its pictures look is told by the message itself. */
interface Wrote { m: Written; d: Draft }
/** So many of a terminal's last ones are kept, of so many terminals. */
const LAST = 20, MOST = 50;
const isSame = (a: Written, b: Written): boolean => a.text === b.text && a.as === b.as && a.images.length === b.images.length && a.images.every((i, n) => i.path === b.images[n]!.path);

/** Not as what it is: as words, whatever they begin with; or a command without its pictures, which stay. */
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
  /** What to say over a field, as long as it holds that draft. */
  readonly notices = new Each<Notice & { of: Draft }>();
  /** What is written in a terminal's own box, for its chat's field. */
  readonly offers = new Each<Theirs>();
  /** Where a session's mode is going. */
  readonly changing = new Each<Change>();
  /** What comes of it: whether it got there. */
  private readonly changes = new Map<string, Promise<boolean>>();
  /** By terminal, what couldn't be told again from the message alone. */
  private readonly sent = new Each<readonly Wrote[]>(MOST);

  /** `has`: what each session can be told to do, as far as it is known here. */
  constructor(
    private readonly api: () => Pick<ChatApi, 'send' | 'stop' | 'takeBack' | 'draft' | 'mode'>, private readonly drafts: Drafts,
    private readonly has: { of(id: string): Commands | undefined; ask(id: string): void }
  ) {}

  /** What is in the field, for Claude: with all that is on its way there, and in the mode that was chosen before, or not at all. */
  async send(id: string, how?: How): Promise<void> {
    const { text } = this.drafts.get(id), coming = this.drafts.coming(id), change = this.changes.get(id);
    if (coming) await coming;
    if (change && !await change) return;
    // What was typed after it meanwhile is of the next one.
    const all = this.drafts.get(id), after = all.text.startsWith(text) ? all.text.length - text.length : 0;
    const its = { ...all, text: all.text.slice(0, all.text.length - after) }, rest = after > 0 ? { ...EMPTY, text: all.text.slice(-after), pastes: all.pastes } : EMPTY;
    const [d, stays] = how === 'alone' ? [{ ...its, images: [] }, { ...rest, images: all.images }] : [its, rest], { m, name } = written(d, how);
    if (m.text.trim() === '' && m.images.length === 0) return;
    if (m.text.length > MOST_TEXT) { this.say(id, 'send', 'long'); return; }
    if (m.images.length > MAX_PICTURES) { this.say(id, 'send', 'many'); return; }
    const has = name === null ? undefined : this.has.of(id), known = has && named(has.all, name!);
    if (has?.whole && !known) {
      this.say(id, 'send', 'unknown');
      this.has.ask(id);
      return;
    }
    if (known?.alone && m.images.length > 0) { this.say(id, 'send', 'pictures'); return; }
    this.drafts.set(id, stays);
    const left = this.drafts.get(id);
    const others = (this.sent.get(id) ?? []).filter((s) => !isSame(s.m, m));
    this.sent.set(id, m.text === d.text ? others : [...others, { m: bare(m), d: bare(d) }].slice(-LAST));
    const said = await this.api().send(id, m).catch(() => null);
    if (said === null) { this.put(id, joined(d, this.drafts.get(id)), 'lost'); return; }
    this.offers.set(id, undefined);
    const now = this.drafts.get(id);
    if (said.ok || THERE.includes(said.why) || (!isEmpty(now) && !alike(now, left))) return;
    const back = await this.api().takeBack(id, said.key).catch(() => null);
    if (back?.ok) this.put(id, joined(d, this.drafts.get(id)), said.why);
  }

  /** A message is in the field again. False: it isn't. */
  async takeBack(id: string, key: string): Promise<boolean> {
    const r = await this.api().takeBack(id, key).catch(() => null);
    if (!r?.ok) { this.say(id, 'back', r?.why ?? 'lost'); return false; }
    const { message: m } = r, its = this.asWritten(id, m), here = this.drafts.get(id);
    // Before the words that are there; a command would take them for its own.
    this.drafts.set(id, m.as === 'command' ? joined(here, its) : joined(its, here));
    return true;
  }

  /** 'send': what is in line goes in at once. */
  async stop(id: string, how: 'stop' | 'send'): Promise<void> {
    this.notices.set(id, undefined);
    const r = await this.api().stop(id, how).catch(() => null);
    if (r?.key && isEmpty(this.drafts.get(id))) await this.takeBack(id, r.key);
    if (!r) this.say(id, 'stop', 'lost');
    else if (!r.ok && r.why !== 'idle') this.say(id, 'stop', r.why);
    else if (r.stays) this.say(id, 'stop', 'stays');
  }

  /** The session's permission mode is another: whether it is. Nothing is said to Claude in between. */
  async mode(id: string, to: ChosenMode): Promise<boolean> {
    this.notices.set(id, undefined);
    this.changing.set(id, { to, is: 'going' });
    const change = this.api().mode(id, to).catch(() => null), there = change.then((r) => !!r?.ok);
    this.changes.set(id, there);
    const r = await change, ok = await there;
    // Another was chosen since.
    if (this.changes.get(id) !== there) return ok;
    this.changes.delete(id);
    const its: Change = { to, is: ok ? 'done' : 'not' };
    this.changing.set(id, its);
    setTimeout(() => { if (this.changing.get(id) === its) this.changing.set(id, undefined); }, TOLD_MS);
    if (!r?.ok) this.say(id, 'mode', r?.why ?? 'lost', { to, from: r?.from ?? null });
    return ok;
  }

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
  private say(id: string, act: Notice['act'], why: Notice['why'], its: Pick<Notice, 'to' | 'from'> = {}): void { this.notices.set(id, { act, why, ...its, of: this.drafts.get(id) }); }

  /** With its pastes folded; one of ours, just as it was. */
  private asWritten(id: string, m: Written): Draft {
    const its = this.sent.get(id)?.find((s) => isSame(s.m, m))?.d ?? { ...placed(m.text, m.pasted), shell: m.as === 'shell' };
    return { ...its, images: m.images };
  }
}

export const sending = new Sending(() => window.atelier.chat, ours, commands);
