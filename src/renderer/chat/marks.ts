// The prompts of a whole conversation, as this window knows them: the turns it has say how theirs stand now, main told of
// the others. It is asked for those only while somebody looks at them, or wants to go to one.
import type { ChatApi } from '@shared/api';
import { markedOf, marksOf, type ChatMark, type Marked } from '@shared/chat/marks';
import type { ChatTurn } from '@shared/chat/types';
import { onPage, type ChatFeed, type ChatState } from './feed';

/** `whole`: they are all there; else those of the turns on the page alone. */
export interface PromptsNow { marks: readonly ChatMark[]; whole: boolean }

export class Prompts {
  private now: PromptsNow = { marks: [], whole: false };
  /** What the feed had when `now` was put together. */
  private of: ChatState | null = null;
  /** All of a conversation's, by what main and its turns said last. */
  private known: { key: string; marks: readonly ChatMark[] } | null = null;
  /** The last question: only its answers count. */
  private asked = 0;
  /** The one for all of them, until its answer is here, and the conversation it is about: null until it was sent. */
  private list: { of: string | null; come: Promise<unknown> } | null = null;
  /** The first prompt of the last turns: it is by that one that what is known goes with them. `tried`: with this one it didn't, or main was asked. */
  private first: string | null = null;
  private tried: string | null = null;
  /** What is known goes with the page, or there is nothing else to know. */
  private goes = false;
  private lookers = 0;
  private readonly listeners = new Set<() => void>();
  private off: (() => void) | null = null;

  constructor(private readonly id: string, private readonly feed: Pick<ChatFeed, 'get' | 'subscribe' | 'ask'>, private readonly marks: ChatApi['marks']) {}

  readonly get = (): PromptsNow => { this.join(); return this.now; };
  readonly subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    this.off ??= this.feed.subscribe(() => { const was = this.now; this.join(); if (was !== this.now) this.tell(); this.want(); });
    return () => { this.listeners.delete(cb); if (this.listeners.size === 0) { this.off?.(); this.off = null; } };
  };

  /** Somebody looks at them, until the function it gives is called. */
  look(): () => void {
    if (++this.lookers === 1) { this.tried = null; if (!this.isAll(this.feed.get()) && !this.list) void this.ask(); }
    return () => { this.lookers--; };
  }

  /** All of them, as far as that can be known. */
  async all(): Promise<readonly ChatMark[]> {
    if (!this.get().whole && !this.list) void this.ask();
    while (!this.get().whole && this.list) await this.list.come;
    return this.get().marks;
  }

  /** What is on the page is all there is. */
  private isAll({ apart, older }: ChatState): boolean { return apart === null && !older; }

  /** Asks again, when what is known doesn't go with the page any more. */
  private want(): void {
    const { key } = this.feed.get();
    if (this.lookers > 0 && !this.goes && this.tried !== this.first && (!this.list || (this.list.of ?? key) !== key)) void this.ask();
  }

  /** Asks main for all of them; then for what they changed, for as long as somebody looks. */
  private async ask(): Promise<void> {
    const mine = ++this.asked, list: Prompts['list'] = { of: null, come: Promise.resolve() }, come = this.question(mine, (key) => { list.of = key; });
    list.come = come;
    this.list = list;
    this.tried = this.first;
    let next = await come;
    if (this.list === list) this.list = null;
    while (next !== null && this.lookers > 0) next = await this.question(mine, () => {}, next);
  }

  /** Puts main's answer with what is known. What is to be asked next; null: nothing, or it came too late. */
  private async question(mine: number, sent: (key: string) => void, next?: string): Promise<string | null> {
    const its = await this.feed.ask(async (key) => {
      if (mine !== this.asked) return null;
      sent(key);
      return { key, answer: await this.marks(this.id, key, next) };
    }).catch(() => null);
    if (mine !== this.asked || !its?.answer || its.key !== this.feed.get().key) return null;
    const { answer } = its, known = answer.marks ?? this.known?.marks ?? [], changed = new Set(answer.changed);
    this.known = { key: its.key, marks: changed.size === 0 ? known : known.map((m) => (changed.has(m.id) && !m.changed ? { ...m, changed: true } : m)) };
    this.of = null;
    const was = this.now;
    this.join();
    this.tried = this.first;
    if (was !== this.now) this.tell();
    return answer.next;
  }

  private join(): void {
    const s = this.feed.get();
    if (s === this.of) return;
    this.of = s;
    if (this.known && this.known.key !== s.key) { this.known = null; this.tried = null; }
    const mine = marksOf(s.turns.map(marked)), isAll = this.isAll(s), known = this.known?.marks;
    this.first = mine[0]?.id ?? null;
    const at = known && mine[0] ? known.findIndex((m) => m.id === mine[0]!.id) : -1;
    this.goes = isAll || at >= 0 || (known !== undefined && mine.length === 0);
    let all = isAll ? mine : known;
    if (!isAll && at >= 0) all = [...known!.slice(0, at), ...mine];
    if (all && s.apart) { const its = new Map(marksOf(s.apart.map(marked)).map((m) => [m.id, m])); all = all.map((m) => its.get(m.id) ?? m); }
    if (all && s.key !== null && this.goes) this.known = { key: s.key, marks: all = asBefore(this.now.marks, all) };
    // One that doesn't go with the page is shown until the right one comes, when it did before.
    const whole = all !== undefined && (this.goes || this.now.whole), marks = whole ? all! : asBefore(this.now.marks, marksOf(onPage(s).map(marked)));
    if (whole !== this.now.whole || marks !== this.now.marks) this.now = { marks, whole };
  }

  private tell(): void { for (const cb of [...this.listeners]) cb(); }
}

/** A turn that didn't change says what it said. */
const said = new WeakMap<ChatTurn, { mark: Marked | null }>();
function marked(t: ChatTurn): Marked | null {
  let its = said.get(t);
  if (!its) said.set(t, its = { mark: markedOf(t) });
  return its.mark;
}

/** Those that are what they were stay the objects they were, and so does the list. */
function asBefore(was: readonly ChatMark[], now: readonly ChatMark[]): readonly ChatMark[] {
  const marks = now.map((m, i) => { const w = was[i]; return w && w.id === m.id && w.at === m.at && w.words === m.words && w.changed === m.changed && w.failed === m.failed ? w : m; });
  return marks.length === was.length && marks.every((m, i) => m === was[i]) ? was : marks;
}

/** Those of each conversation the window keeps go with it. */
const kept = new WeakMap<ChatFeed, Prompts>();
export function promptsOf(terminalId: string, feed: ChatFeed): Prompts {
  let its = kept.get(feed);
  if (!its) kept.set(feed, its = new Prompts(terminalId, feed, window.atelier.chat.marks));
  return its;
}
