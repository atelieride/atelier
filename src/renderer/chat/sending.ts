// From the chat's field to Claude, and back: what is written goes; what didn't go in, and what is taken back, is in the
// field again. Main has every message from here until the conversation has it (its `pending`): what waits is drawn from there.
import type { ChatApi } from '@shared/api';
import type { Draft as Theirs, Halted, NotSent, Taken, Written } from '@shared/chat/pending';
import { commandOf, MOST_TEXT } from '@shared/chat/text';
import { drafts as ours, EMPTY, isEmpty, joined, type Draft, type Drafts } from './draft';
import { Each } from './each';
import { whole } from './pastes';

/**
 * What didn't come through, and why. 'long': no message can be. 'lost': main didn't take it, nor answer. 'stays': something
 * came back that only the terminal can send, and is there.
 */
export interface Notice { act: 'send' | 'stop' | 'back'; why: NotSent | Extract<Halted, { ok: false }>['why'] | Extract<Taken, { ok: false }>['why'] | 'long' | 'lost' | 'stays' }

/** These may be there already, or in the terminal's own box: the person looks first. */
const THERE: readonly NotSent[] = ['typed', 'unsure'];
/** The messages sent last, as they were written. */
const LAST = 50;

/** As it goes: every paste whole in its place. */
function written({ text, shell, pastes, images }: Draft): Written {
  const all = whole(text, pastes);
  return { text: all, as: shell ? 'shell' : images.length === 0 && commandOf(all)?.name ? 'command' : 'words', images };
}

export class Sending {
  /** What to say over a field, as long as it holds that draft. */
  readonly notices = new Each<Notice & { of: Draft }>();
  /** What is written in a terminal's own box, for its chat's field. */
  readonly offers = new Each<Theirs>();
  private sent: { m: Written; d: Draft }[] = [];

  constructor(private readonly api: () => Pick<ChatApi, 'send' | 'stop' | 'takeBack' | 'draft'>, private readonly drafts: Drafts) {}

  /** What is in the field, for Claude. */
  async send(id: string): Promise<void> {
    const d = this.drafts.get(id), m = written(d);
    if (m.text.trim() === '' && m.images.length === 0) return;
    if (m.text.length > MOST_TEXT) { this.say(id, 'send', 'long'); return; }
    this.drafts.set(id, EMPTY);
    this.sent = [...this.sent, { m, d }].slice(-LAST);
    const said = await this.api().send(id, m).catch(() => null);
    if (said === null) { this.put(id, joined(d, this.drafts.get(id)), 'lost'); return; }
    this.offers.set(id, undefined);
    if (said.ok || THERE.includes(said.why) || !isEmpty(this.drafts.get(id))) return;
    const back = await this.api().takeBack(id, said.key).catch(() => null);
    if (back?.ok) this.put(id, joined(d, this.drafts.get(id)), said.why);
  }

  /** A message is in the field again. False: it isn't. */
  async takeBack(id: string, key: string): Promise<boolean> {
    const r = await this.api().takeBack(id, key).catch(() => null);
    if (!r?.ok) { this.say(id, 'back', r?.why ?? 'lost'); return false; }
    const { message: m } = r, its = this.asWritten(m), here = this.drafts.get(id);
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
  private say(id: string, act: Notice['act'], why: Notice['why']): void { this.notices.set(id, { act, why, of: this.drafts.get(id) }); }

  /** One of ours comes back with its pastes folded. */
  private asWritten(m: Written): Draft {
    const one = this.sent.findLast((s) => s.m.text === m.text && s.m.as === m.as && s.m.images.length === m.images.length);
    return one?.d ?? { ...EMPTY, text: m.text, shell: m.as === 'shell', images: m.images };
  }
}

export const sending = new Sending(() => window.atelier.chat, ours);
