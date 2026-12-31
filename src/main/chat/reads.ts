// What the chat's worker thread answers: the conversation each terminal shows, kept open and read as it grows. One made
// of several files is still one: /clear begins a new file in the same terminal, and what was said before it stays above.
import type { Answered } from '@shared/chat/asks';
import type { Changed } from '@shared/chat/did';
import { LAST, MOST, OLDER } from '@shared/chat/page';
import type { Queued } from '@shared/chat/queue';
import type { ChatItem, ChatPage, ChatPatch } from '@shared/chat/types';
import { realOutAsync } from '../cpath';
import { ChatFile, type Call, type Grown } from './file';

/** What is asked about one terminal's conversation; the answers come in the order of the questions. */
export type ChatAsk =
  /**
   * Its transcript is this file. `after`: another session was there until then (ms); when it was /clear that began this
   * one, the conversation goes on in it. Any other file is another conversation. `answered`: the session's calls that
   * were answered from here.
   */
  | { ask: 'open'; path: string; root: string; home: string | null; after?: number; answered?: readonly Answered[] }
  /** The last turns, as they are now. `from`: all of them from that one on, for a window that has it on screen. */
  | { ask: 'last'; from?: string }
  /** What was added since. `path`: where the file is now; `changed`: the files seen to change while a command of the session ran, when there is news of them; `answered`: as above, when there are more. */
  | { ask: 'grown'; path: string; changed?: readonly Changed[]; rested?: number; answered?: readonly Answered[] }
  /** The turns before one that begins a page. */
  | { ask: 'older'; before: string }
  /** A row with nothing cut. */
  | { ask: 'whole'; item: string }
  /** A picture of a prompt. */
  | { ask: 'image'; image: string }
  /** Claude's calls that have no result yet, as they were made. */
  | { ask: 'calls' }
  /** Nobody looks at it any more. */
  | { ask: 'close' };

export interface ChatAnswers {
  /** `goesOn`: the turns the new file adds to what was there; null: it is another conversation. `line`: what is in Claude Code's own, as far as its last turns tell. */
  open: { goesOn: ChatPatch[] | null; line: Queued[] };
  last: ChatPage;
  grown: Grown;
  older: ChatPage | null;
  whole: ChatItem | null;
  image: { mime: string; data: string } | null;
  calls: Call[];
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

/** /clear is seen at once: one typed longer ago than this began a conversation that was resumed. */
const JUST_NOW = 60_000;
/** The session before may still be heard of a moment after the command that closed it. */
const SLACK = 2000;

/** The files of one conversation: the one being written last, after those /clear closed. */
class Conversation {
  constructor(readonly files: ChatFile[]) {}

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
  async grown({ path, changed, rested, answered }: Extract<ChatAsk, { ask: 'grown' }>): Promise<Grown> {
    const last = this.files.at(-1)!;
    last.path = path;
    const now = await last.grown(changed, rested, answered);
    if ('again' in now) return now;
    const all = [now];
    for (const f of this.files.slice(0, -1).reverse()) all.unshift(await f.closed());
    return { ...now, patches: all.flatMap((g) => g.patches), ...(all.some((g) => g.more) ? { more: true } : {}) };
  }

  async before(turn: string): Promise<ChatPage | null> {
    for (let i = this.files.length - 1; i >= 0; i--) {
      const page = await this.files[i]!.before(turn, OLDER);
      if (page) return page.turns.length > 0 || i === 0 ? { ...page, older: page.older || i > 0 } : this.end(i - 1);
    }
    return null;
  }

  /** The first answer of its files, the latest first. */
  async any<T>(of: (f: ChatFile) => Promise<T | null>): Promise<T | null> {
    for (const f of [...this.files].reverse()) { const found = await of(f); if (found !== null) return found; }
    return null;
  }
}

export class ChatReads {
  private readonly chats = new Map<string, Conversation>();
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
      case 'whole': return c.any((f) => f.whole(m.item));
      case 'image': return c.any((f) => f.image(m.image));
      case 'calls': return c.files.at(-1)!.calls();
    }
  }

  private async open(chat: string, m: Extract<ChatAsk, { ask: 'open' }>): Promise<ChatAnswers['open']> {
    // Claude Code names files by their real path.
    const root = await realOutAsync(m.root).catch(() => m.root);
    const file = new ChatFile({ file: m.path, root, home: m.home, answered: m.answered });
    const page = await file.tail(LAST), first = page.turns[0]?.items[0], line = file.inLine() ?? [];
    const cleared = !page.older && first?.k === 'note' && first.note.t === 'clear' ? first.at : null;
    const c = this.chats.get(chat);
    if (c && m.after !== undefined && cleared !== null && cleared >= m.after - SLACK && cleared >= this.now() - JUST_NOW) {
      c.files.push(file);
      return { goesOn: page.turns.map(({ items, ...turn }) => ({ begins: true, turn, items })), line };
    }
    this.chats.set(chat, new Conversation([file]));
    return { goesOn: null, line };
  }
}
