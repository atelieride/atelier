// What the chat's worker thread answers: the conversation each terminal shows, kept open and read as it grows. One made
// of several files is still one: /clear begins a new file in the same terminal, and what was said before it stays above.
import { randomUUID } from 'node:crypto';
import type { Answered } from '@shared/chat/asks';
import type { Changed } from '@shared/chat/did';
import type { ChatSearch, Found } from '@shared/chat/find';
import { marksOf, type ChatMark, type ChatMarks } from '@shared/chat/marks';
import type { Mentioned } from '@shared/chat/mentions';
import { LAST, MOST, OLDER } from '@shared/chat/page';
import type { Queued } from '@shared/chat/queue';
import type { ChatItem, ChatPage, ChatPatch } from '@shared/chat/types';
import { realOutAsync } from '../cpath';
import { ChatFile, type Call, type Grown } from './file';
import { Search } from './find';
import { Collector, listed } from './mentions';

/** What is asked about one terminal's conversation; the answers come in the order of the questions. */
export type ChatAsk =
  /**
   * Its transcript is this file. `after`: another session was there until then (ms); when it was /clear that began this
   * one, the conversation goes on in it. Any other file is another conversation. `answered`: the session's calls that
   * were answered from here. `rests`: since when nobody is at work on it.
   */
  | { ask: 'open'; path: string; root: string; home: string | null; after?: number; answered?: readonly Answered[]; rests?: number }
  /** The last turns, as they are now. `from`: all of them from that one on, for a window that has it on screen. */
  | { ask: 'last'; from?: string }
  /** What was added since. `path`: where the file is now; `changed`: the files seen to change while a command of the session ran, when there is news of them; `answered`: as above, when there are more. */
  | { ask: 'grown'; path: string; changed?: readonly Changed[]; rested?: number; rests?: number; answered?: readonly Answered[] }
  /** The turns before one that begins a page. */
  | { ask: 'older'; before: string }
  /** The ones after one that ends a page. */
  | { ask: 'newer'; after: string }
  /** A turn, wherever in the conversation it is, and those around it. `row`: around that row of it, when it is too long for a page. */
  | { ask: 'around'; turn: string; row?: string }
  /** A row with nothing cut. */
  | { ask: 'whole'; item: string }
  /** A picture of a prompt. */
  | { ask: 'image'; image: string }
  /** Claude's calls that have no result yet, as they were made. */
  | { ask: 'calls' }
  /** More of the rows that say what a window looks for: the last ones first, asked again until there are no others. */
  | { ask: 'find'; window: number; search: ChatSearch }
  /** The prompts of all of it. `next`, from the answer before: which others changed files, looked for a little further. */
  | { ask: 'marks'; next?: string }
  /** What all of it names that can be opened. `next`, from the answer before: what is new since. */
  | { ask: 'mentioned'; next?: string }
  /** Nobody looks at it any more. */
  | { ask: 'close' };

export interface ChatAnswers {
  /** `goesOn`: the turns the new file adds to what was there; null: it is another conversation. `line`: what is in Claude Code's own, as far as its last turns tell. */
  open: { goesOn: ChatPatch[] | null; line: Queued[] };
  last: ChatPage;
  grown: Grown;
  older: ChatPage | null;
  newer: ChatPage | null;
  around: ChatPage | null;
  whole: ChatItem | null;
  image: { mime: string; data: string } | null;
  calls: Call[];
  find: Found;
  marks: ChatMarks;
  mentioned: Omit<Mentioned, 'key'>;
  close: null;
}

/** A question on its way to the thread, and its answer on the way back. */
export type ChatMessage = { id: number; chat: string } & ChatAsk;
export type ChatReply = { id: number; value: ChatAnswers[ChatAsk['ask']] } | { id: number; failed: 'missing' | 'unreadable'; why: string };

export async function replyTo(reads: ChatReads, m: ChatMessage): Promise<ChatReply> {
  try { return { id: m.id, value: await reads.answer(m.chat, m) }; } catch (e) {
    return { id: m.id, failed: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unreadable', why: e instanceof Error ? e.message : String(e) };
  }
}

/** As many files keep what was collected of them once nobody looks. */
const MOST_COLLECTED = 10;
/** /clear is seen at once: one typed longer ago than this began a conversation that was resumed. */
const JUST_NOW = 60_000;
/** The session before may still be heard of a moment after the command that closed it. */
const SLACK = 2000;

/** The files of one conversation: the one being written last, after those /clear closed. */
class Conversation {
  /** The prompts found to have changed files, in the order they were, for whoever asks what is new since the last time. */
  private readonly changed: string[] = [];
  /** What each window looks for: its next search is the end of the one before. */
  private readonly searches = new Map<number, { id: string; search: Search }>();

  /** `name`: tells it from the ones read there before. */
  constructor(readonly files: ChatFile[], private readonly name: number, private readonly collectorOf: (f: ChatFile) => Collector) {}

  /** The last turns of one of them. */
  async end(i: number): Promise<ChatPage> {
    const page = await this.files[i]!.tail(LAST);
    return { ...page, older: page.older || i > 0 };
  }

  /** The turns read from one on, up to the last; null: it wasn't read, or they are too many. */
  async since(turn: string): Promise<ChatPage | null> {
    const later: ChatPage[] = [];
    for (let i = this.files.length - 1; i >= 0; i--) {
      const page = await this.files[i]!.since(turn);
      if (!page) { later.unshift(await this.files[i]!.tail(Infinity)); continue; }
      const turns = [page, ...later].flatMap((p) => p.turns);
      return turns.length > MOST ? null : { turns, older: page.older || i > 0 };
    }
    return null;
  }

  /** What was added to the last one, and what came to be known of the turns of the others. */
  async grown({ path, changed, rested, rests, answered }: Extract<ChatAsk, { ask: 'grown' }>): Promise<Grown> {
    const last = this.files.at(-1)!;
    last.path = path;
    const now = await last.grown(changed, rested ?? null, rests ?? null, answered);
    if ('again' in now) return now;
    const all = [now];
    for (const f of this.files.slice(0, -1).reverse()) all.unshift(await f.closed());
    return { ...now, patches: all.flatMap((g) => g.patches), ...(all.some((g) => g.more) ? { more: true } : {}) };
  }

  async before(turn: string): Promise<ChatPage | null> {
    const [i, id] = await this.find(turn), page = await this.files[i]?.before(id, OLDER);
    if (!page) return null;
    return page.turns.length > 0 || i === 0 ? { ...page, older: page.older || i > 0 } : this.end(i - 1);
  }

  async after(turn: string): Promise<ChatPage | null> {
    const [i, id] = await this.find(turn), page = await this.files[i]?.after(id, OLDER);
    if (!page) return null;
    return { ...(page.turns.length > 0 ? page : await this.files[i + 1]?.first(OLDER) ?? page), older: true };
  }

  async around(turn: string, row: string | null): Promise<ChatPage | null> {
    const [i, id] = await this.find(turn, row), page = await this.files[i]?.around(id, row, OLDER);
    return page ? { ...page, older: page.older || i > 0 } : null;
  }

  /**
   * Which of the files has a turn, and what it is called there. It is read when no page has it: it may be far from the end, or
   * be known to a window from another time. -1: none of them.
   */
  private async find(turn: string, row: string | null = null): Promise<[number, string]> {
    for (let i = this.files.length - 1; i >= 0; i--) { const id = await this.files[i]!.seek(turn, row, OLDER); if (id !== null) return [i, id]; }
    return [-1, turn];
  }

  async look(window: number, { id, ...asked }: ChatSearch): Promise<Found> {
    let s = this.searches.get(window);
    if (s?.id !== id) this.searches.set(window, s = { id, search: new Search(this.files, asked) });
    const found = await s.search.more();
    if (found.done) this.searches.delete(window);
    return found;
  }

  /** `next`: how far whoever asks is; of another conversation, or none: all of it. */
  async marks(next?: string): Promise<ChatMarks> {
    const [, name, had] = /^(\d+):(\d+)$/.exec(next ?? '') ?? [], goesOn = Number(name) === this.name;
    let more = false;
    if (goesOn) {
      // One of its files at a time, the latest first.
      for (const f of [...this.files].reverse()) {
        const now = await f.changes();
        this.changed.push(...now.changed);
        if (more = now.more) break;
      }
      return { marks: null, changed: this.changed.slice(Number(had)), next: this.next(more) };
    }
    const marks: ChatMark[] = [];
    for (const f of this.files) { const now = await f.marked(); marks.push(...marksOf(now.turns)); more ||= now.more; }
    return { marks, changed: [], next: this.next(more) };
  }
  private next(more: boolean): string | null { return more ? `${this.name}:${this.changed.length}` : null; }

  /** What its files name, the last one first; asked again until it is done. */
  async mentioned(next?: string): Promise<Omit<Mentioned, 'key'>> {
    const start = performance.now(), all = this.files.map(this.collectorOf);
    let done = true;
    for (let i = all.length - 1; i >= 0 && done; i--) {
      // One that /clear closed is added to no more.
      if (i < all.length - 1 && all[i]!.done) continue;
      done = await all[i]!.go(this.files[i]!, start);
    }
    return listed(all, done, next);
  }

  /** The first answer of its files, the latest first. */
  async any<T>(of: (f: ChatFile) => Promise<T | null>): Promise<T | null> {
    for (const f of [...this.files].reverse()) { const found = await of(f); if (found !== null) return found; }
    return null;
  }
}

export class ChatReads {
  private readonly chats = new Map<string, Conversation>();
  /** How many conversations it has opened. */
  private opened = 0;
  /** What was collected of each file that is open, and of the last ones that were, by where they are. */
  private readonly collectors = new WeakMap<ChatFile, Collector>();
  private readonly collected = new Map<string, Collector>();
  private begun = 0;
  /** Another thread's are others. */
  private readonly its = randomUUID().slice(0, 8);
  private readonly lines = new Map<string, Promise<unknown>>();

  constructor(private readonly now: () => number) {}

  /** Rejects with what went wrong with the file, or when nothing is open there. */
  answer<A extends ChatAsk>(chat: string, m: A): Promise<ChatAnswers[A['ask']]> {
    const answer = (this.lines.get(chat) ?? Promise.resolve()).then(() => this.of(chat, m)) as Promise<ChatAnswers[A['ask']]>;
    const line = answer.catch(() => undefined).then(() => { if (this.lines.get(chat) === line) this.lines.delete(chat); });
    this.lines.set(chat, line);
    return answer;
  }

  private async of(chat: string, m: ChatAsk): Promise<ChatAnswers[ChatAsk['ask']]> {
    if (m.ask === 'open') return this.open(chat, m);
    const c = this.chats.get(chat);
    if (m.ask === 'close') { this.chats.delete(chat); return null; }
    if (!c) throw new Error('No conversation is open there');
    switch (m.ask) {
      case 'last': return (m.from === undefined ? null : await c.since(m.from)) ?? c.end(c.files.length - 1);
      case 'grown': return c.grown(m);
      case 'older': return c.before(m.before);
      case 'newer': return c.after(m.after);
      case 'around': return c.around(m.turn, m.row ?? null);
      case 'whole': return c.any((f) => f.whole(m.item));
      case 'image': return c.any((f) => f.image(m.image));
      case 'calls': return c.files.at(-1)!.calls();
      case 'marks': return c.marks(m.next);
      case 'mentioned': return c.mentioned(m.next);
      case 'find': return c.look(m.window, m.search);
    }
  }

  private async open(chat: string, m: Extract<ChatAsk, { ask: 'open' }>): Promise<ChatAnswers['open']> {
    // Claude Code names files by their real path.
    const root = await realOutAsync(m.root).catch(() => m.root);
    const file = new ChatFile({ file: m.path, root, home: m.home, answered: m.answered, rests: m.rests });
    const page = await file.tail(LAST), first = page.turns[0]?.items[0], line = file.inLine() ?? [];
    const cleared = !page.older && first?.k === 'note' && first.note.t === 'clear' ? first.at : null;
    const c = this.chats.get(chat);
    if (c && m.after !== undefined && cleared !== null && cleared >= m.after - SLACK && cleared >= this.now() - JUST_NOW) {
      c.files.push(file);
      return { goesOn: page.turns.map(({ items, ...turn }) => ({ begins: true, turn, items })), line };
    }
    this.chats.set(chat, new Conversation([file], ++this.opened, (f) => this.collectorOf(f)));
    return { goesOn: null, line };
  }

  private collectorOf(f: ChatFile): Collector {
    const c = this.collectors.get(f) ?? this.collected.get(f.path) ?? new Collector(() => `${this.its}-${++this.begun}`);
    this.collectors.set(f, c);
    // The file may have moved since; the one looked at last is the last to go.
    for (const [path, other] of this.collected) if (other === c || path === f.path) this.collected.delete(path);
    this.collected.set(f.path, c);
    if (this.collected.size > MOST_COLLECTED) this.collected.delete(this.collected.keys().next().value!);
    return c;
  }
}
