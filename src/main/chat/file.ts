// A session's transcript for the chat: its last turns first, older ones a page at a time, then whatever is added to it.
// The file is read from its end backwards, so a conversation of a hundred megabytes opens as fast as one of ten lines.
// Nothing here writes, and nothing needs Electron: it runs in the chat's worker.
import type { FileHandle } from 'node:fs/promises';
import { ChatModel, opensTurn, turnOf, type PartOf } from '@shared/chat/model';
import type { ChatItem, ChatPage, ChatPatch } from '@shared/chat/types';
import { openNoFollow } from '../transcript-lines';

/** What changed, on any of the pages read. `again`: it isn't the file it was. */
export type Grown = { patches: ChatPatch[] } | { again: true };

export interface ChatFileLimits {
  /** What is read at a time, at first. */
  chunk: number;
  /** A page this long ends at the next prompt it comes to. */
  soft: number;
  /** One this long ends where it is, in the middle of a turn. */
  hard: number;
  /** With this much before it the last page doesn't wait for the names of what was begun there: they come with the next `grown`. */
  names: number;
  /** The largest picture shown. */
  image: number;
}
const MB = 1024 * 1024;
const LIMITS: ChatFileLimits = { chunk: MB / 4, soft: 4 * MB, hard: 16 * MB, names: 16 * MB, image: 8 * MB };
const MAX_CHUNK = 4 * MB;
/** A line longer than this is left out of what is asked for whole. */
const MAX_LINE = 32 * MB;
/** How much of what was read last is looked at again, to know the file is still the one it was. */
const MARK = 128;

interface Line { pos: number; bytes: Buffer }
interface Read { pos: number; value: unknown }
/** `cut`: what the turn it begins in the middle of answers. */
interface Loaded { model: ChatModel; from: number; cut: PartOf | null; older: boolean }

async function readAt(fh: FileHandle, pos: number, length: number): Promise<Buffer> {
  const out = Buffer.allocUnsafe(length);
  let done = 0;
  while (done < length) {
    const { bytesRead } = await fh.read(out, done, length - done, pos + done);
    if (bytesRead === 0) break;
    done += bytesRead;
  }
  return out.subarray(0, done);
}

/** The file before `end`, the last piece first, in pieces that grow. */
async function* piecesBack(fh: FileHandle, end: number, chunk: number): AsyncGenerator<Line> {
  for (let to = end, size = chunk; to > 0; size = Math.min(size * 2, MAX_CHUNK)) {
    const pos = Math.max(0, to - size);
    yield { pos, bytes: await readAt(fh, pos, to - pos) };
    to = pos;
  }
}

/** The lines before `end`, the last ones first, as many at a time as a read brings. */
async function* linesBack(fh: FileHandle, end: number, chunk: number): AsyncGenerator<Line[]> {
  // The end of a line whose start is further back, in the order it is written.
  let rest: Buffer[] = [];
  for await (const { pos, bytes } of piecesBack(fh, end, chunk)) {
    const out: Line[] = [];
    let to = bytes.length;
    for (let nl = bytes.lastIndexOf(10); nl >= 0; nl = nl === 0 ? -1 : bytes.lastIndexOf(10, nl - 1)) {
      const start = bytes.subarray(nl + 1, to);
      out.push({ pos: pos + nl + 1, bytes: rest.length > 0 ? Buffer.concat([start, ...rest]) : start });
      rest = [];
      to = nl;
    }
    if (to > 0) rest.unshift(bytes.subarray(0, to));
    if (pos === 0 && rest.length > 0) out.push({ pos: 0, bytes: Buffer.concat(rest) });
    if (out.length > 0) yield out;
  }
}

/** Lines the chat reads nothing from say what they are first: a third of a long file, never parsed. */
const NOTHING = /^\{"type":"(?!(?:user|assistant|system|attachment|call-started)")/;
function parsed(bytes: Buffer): unknown {
  if (bytes.length < 2 || NOTHING.test(bytes.toString('latin1', 0, 32))) return undefined;
  try { return JSON.parse(bytes.toString('utf8')); } catch { return undefined; }
}
const kindOf = (value: unknown): unknown => (typeof value === 'object' && value !== null ? (value as { type?: unknown }).type : undefined);
const timeOf = (value: unknown): number | null => { const t = Date.parse(String((value as { timestamp?: unknown } | null)?.timestamp)); return Number.isFinite(t) ? t : null; };

/** The turns of a page before one of them (`end`), as copies the caller can keep: rows never change once handed out, the lists of them do. */
const slice = ({ model, older }: Loaded, end: number, turns: number): ChatPage => {
  const from = Math.max(0, end - turns);
  return { turns: model.turns.slice(from, end).map((t) => ({ ...t, items: [...t.items] })), older: older || from > 0 };
};

export class ChatFile {
  /** The last page first: it is the one that grows. */
  private pages: Loaded[] = [];
  private is: { ino: number; dev: number } | null = null;
  /** Where the first line not read yet begins, and the bytes before it. */
  private end = 0;
  private mark: Buffer = Buffer.alloc(0);
  /** The turns begun between two places of the file are out of the conversation. */
  private readonly out: { after: number; before: number }[] = [];
  /** Ends of calls that no page read so far has. */
  private loose: Read[] = [];
  /** The lines before the last page that name tasks and agents. */
  private named: Read[] | null = null;
  private last: Promise<unknown> = Promise.resolve();
  private readonly limits: ChatFileLimits;

  constructor(private readonly o: { file: string; root: string; home: string | null; limits?: Partial<ChatFileLimits> }) {
    this.limits = { ...LIMITS, ...o.limits };
    this.path = o.file;
  }

  /** Where it is now: Claude Code moves it when the session goes into a worktree. */
  path: string;

  /** The last turns, as they are now: the first thing to ask. */
  tail(turns: number): Promise<ChatPage> {
    const last = () => { const page = this.pages[0]!; return slice(page, page.model.turns.length, turns); };
    if (this.pages.length > 0) return this.last.then(last);
    return this.inTurn(async (fh) => {
      const { ino, dev, size } = await fh.stat();
      this.is = { ino, dev };
      let end = 0;
      for await (const { pos, bytes } of piecesBack(fh, size, this.limits.chunk)) { const nl = bytes.lastIndexOf(10); if (nl >= 0) { end = pos + nl + 1; break; } }
      await this.readTo(fh, end);
      const page = await this.load(fh, end, turns);
      if (page.from <= this.limits.names) await this.names(fh);
      page.model.takeChanged();
      return last();
    });
  }

  /** Every turn read, from one of them on; null: it isn't among them. */
  since(turnId: string): Promise<ChatPage | null> {
    return this.last.then(() => {
      const i = this.pages.findIndex((p) => p.model.turns.some((t) => t.id === turnId)), page = this.pages[i];
      if (!page) return null;
      const all = this.pages.slice(0, i).reverse().map((p) => slice(p, p.model.turns.length, Infinity).turns);
      const end = page.model.turns.length, first = slice(page, end, end - page.model.turns.findIndex((t) => t.id === turnId));
      return { turns: [...first.turns, ...all.flat()], older: first.older };
    });
  }

  /** The turns before one of those read; null: it isn't among them. */
  before(turnId: string, turns: number): Promise<ChatPage | null> {
    return this.inTurn(async (fh) => {
      const i = this.pages.findIndex((p) => p.model.turns.some((t) => t.id === turnId)), page = this.pages[i];
      if (!page) return null;
      const at = page.model.turns.findIndex((t) => t.id === turnId);
      if (at > 0 || !page.older) return slice(page, at, turns);
      let before = this.pages[i + 1];
      if (!before) {
        before = await this.load(fh, page.from, turns);
        await this.names(fh);
        before.model.takeChanged();
      }
      return slice(before, before.model.turns.length, turns);
    });
  }

  /** What was added since the last read. */
  async grown(): Promise<Grown> {
    try {
      return await this.inTurn(async (fh) => {
        const { ino, dev, size } = await fh.stat();
        if (!this.is || ino !== this.is.ino || dev !== this.is.dev) return { again: true };
        // Cut short, or written again in place.
        if (!(await readAt(fh, this.end - this.mark.length, this.mark.length)).equals(this.mark)) return { again: true };
        const { model } = this.pages[0]!;
        for (let to = this.end, step = this.limits.chunk, rest: Buffer[] = []; to < size; step = Math.min(step * 2, MAX_CHUNK)) {
          const bytes = await readAt(fh, to, Math.min(step, size - to));
          if (bytes.length === 0) break;
          to += bytes.length;
          const nl = bytes.lastIndexOf(10);
          if (nl < 0) { rest.push(bytes); continue; }
          const whole = Buffer.concat([...rest, bytes.subarray(0, nl + 1)]);
          for (let at = 0; at < whole.length;) {
            const stop = whole.indexOf(10, at), value = parsed(whole.subarray(at, stop));
            if (value !== undefined) model.push(value, this.end + at);
            at = stop + 1;
          }
          await this.readTo(fh, this.end + whole.length);
          rest = nl + 1 < bytes.length ? [bytes.subarray(nl + 1)] : [];
        }
        this.settle(model);
        await this.back(fh, model);
        await this.names(fh);
        return { patches: [...this.pages].reverse().flatMap((p) => p.model.takeChanged()) };
      });
    } catch { return { again: true }; }
  }

  /** A row with nothing cut, read again from its lines; null: it isn't on the pages read. */
  whole(id: string): Promise<ChatItem | null> {
    return this.inTurn(async (fh) => {
      const places = this.pages.map((p) => p.model.placesOf(id)).find((p) => p.length > 0) ?? [];
      const model = new ChatModel({ ...this.o, whole: true });
      for (const pos of places) model.push(await this.line(fh, pos), pos);
      return model.turns.flatMap((t) => t.items).find((i) => i.id === id) ?? null;
    });
  }

  /** A picture of a prompt, by its id there. */
  image(id: string): Promise<{ mime: string; data: string } | null> {
    return this.inTurn(async (fh) => {
      const [, uuid, n] = /^(.+):(\d{1,3})$/.exec(id) ?? [];
      const pos = uuid === undefined ? null : this.pages.map((p) => p.model.placeOf(uuid)).find((p) => p !== null) ?? null;
      const line = pos === null ? null : (await this.line(fh, pos)) as { message?: { content?: unknown }; attachment?: { prompt?: unknown } } | null;
      const content = line?.message?.content ?? line?.attachment?.prompt;
      const block = Array.isArray(content) ? (content[Number(n)] as { type?: unknown; source?: { type?: unknown; media_type?: unknown; data?: unknown } } | undefined) : undefined;
      const { media_type: mime, data } = block?.type === 'image' && block.source?.type === 'base64' ? block.source : {};
      if (typeof mime !== 'string' || !/^image\/(?:png|jpeg|gif|webp)$/.test(mime)) return null;
      return typeof data === 'string' && data.length * 0.75 <= this.limits.image && /^[A-Za-z0-9+/]+={0,2}$/.test(data) ? { mime, data } : null;
    });
  }

  /** One thing at a time: each goes on from where the last one left the pages. The file is opened anew, and never through a link. */
  private inTurn<T>(ask: (fh: FileHandle) => Promise<T>): Promise<T> {
    const answer = this.last.then(async () => {
      const fh = await openNoFollow(this.path);
      try { return await ask(fh); } finally { await fh.close(); }
    });
    this.last = answer.catch(() => undefined);
    return answer;
  }

  private async readTo(fh: FileHandle, end: number): Promise<void> {
    this.end = end;
    this.mark = Buffer.from(await readAt(fh, Math.max(0, end - MARK), Math.min(MARK, end)));
  }

  private async line(fh: FileHandle, pos: number): Promise<unknown> {
    const pieces: Buffer[] = [];
    for (let at = pos, size = 64 * 1024; at - pos < MAX_LINE; size = MAX_CHUNK) {
      const bytes = await readAt(fh, at, size), nl = bytes.indexOf(10);
      pieces.push(nl < 0 ? bytes : bytes.subarray(0, nl));
      if (nl >= 0 || bytes.length === 0) return parsed(Buffer.concat(pieces));
      at += bytes.length;
    }
    return undefined;
  }

  // --- A page ------------------------------------------------------------------------------------------------------

  /** The page that ends at `end`, before the ones read. */
  private async load(fh: FileHandle, end: number, turns: number): Promise<Loaded> {
    const newer = this.pages.at(-1);
    const { from, lines, cut } = await this.gather(fh, end, turns);
    const model = new ChatModel(this.o);
    // Still the turn the page after this one begins in the middle of, when it holds no prompt.
    const of = !cut ? null : newer?.cut && !lines.some((l) => opensAny(l.value)) ? newer.cut : await this.opening(fh, from);
    if (of) model.inside(of);
    for (const l of lines) model.push(l.value, l.pos);
    if (newer?.cut) model.goesOn(); else if (newer) model.over();
    const page: Loaded = { model, from, cut: of, older: cut || await this.anyBefore(fh, from) };
    this.pages.push(page);
    for (const { after, before } of this.out) model.leave(after, before);
    this.settle(model);
    await this.back(fh, model);
    return page;
  }

  /** The lines of the last `turns` turns before `end`, oldest first: whole ones, or the end of one too long for a page. */
  private async gather(fh: FileHandle, end: number, turns: number): Promise<{ from: number; lines: Read[]; cut: boolean }> {
    const lines: Read[] = [];
    // Where the last turn come to begins: its place, and how many lines are its own and of the ones after it.
    let start: { pos: number; count: number } | null = null, starts = 0, done = false;
    const upTo = (pos: number, count: number, cut: boolean) => ({ from: pos, lines: lines.slice(0, count).reverse(), cut });
    for await (const some of linesBack(fh, end, this.limits.chunk)) {
      for (const { pos, bytes } of some) {
        const value = parsed(bytes);
        // That a call has started is written at once, the prompt it is for a moment later.
        if (start && kindOf(value) !== 'call-started' && (done || end - start.pos >= this.limits.soft)) return upTo(start.pos, start.count, false);
        if (value !== undefined) lines.push({ pos, value });
        if (start && kindOf(value) === 'call-started' && start.count === lines.length - 1) start.count++;
        if (value !== undefined && opensTurn(value)) {
          start = { pos, count: lines.length };
          done = ++starts >= turns;
        } else if (end - pos >= this.limits.hard) {
          if (start) return upTo(start.pos, start.count, false);
          // What Claude says or does is always inside a turn.
          const at = lines.findLastIndex((l) => kindOf(l.value) === 'assistant');
          if (at >= 0) return upTo(lines[at]!.pos, at + 1, true);
        }
      }
    }
    return upTo(0, lines.length, false);
  }

  /** What the turn going on at a place of the file answers. */
  private async opening(fh: FileHandle, at: number): Promise<PartOf> {
    /** The first thing Claude did after the line looked at. */
    let did: Buffer | null = null;
    for await (const some of linesBack(fh, at, this.limits.chunk)) {
      for (const { bytes } of some) {
        // Nearly all of a long turn is what Claude did and what tools gave back: their first words say so.
        const head = bytes.toString('latin1', 0, 400), claude = /"type":"(?:message|assistant)"/.test(head);
        if (claude) { did = bytes; continue; }
        const turn = head.includes('"tool_use_id"') ? null : turnOf(parsed(bytes));
        if (turn) return { prompt: turn.prompt, at: turn.at, taken: turn.queued && did ? timeOf(parsed(did)) : null };
      }
    }
    return { prompt: null, at: null };
  }

  /** Whether anything before a place of the file is part of a turn. */
  private async anyBefore(fh: FileHandle, at: number): Promise<boolean> {
    for await (const some of linesBack(fh, at, this.limits.chunk)) {
      for (const { bytes } of some) {
        const model = new ChatModel(this.o);
        model.push(parsed(bytes), 0);
        if (model.turns.length > 0) return true;
      }
    }
    return false;
  }

  // --- What pages have to do with each other -----------------------------------------------------------------------

  /** Ends of calls made on an older page than the one that has the line. */
  private settle(from: ChatModel): void {
    this.loose.push(...from.takeLoose().map(({ line, pos }) => ({ pos, value: line })));
    this.loose = this.loose.filter(({ pos, value }) => !this.pages.some((p) => p.from <= pos && p.model.settle(value, pos)));
  }

  /** Prompts that go back to a point before the page they are on: the turns in between are out, on every page. */
  private async back(fh: FileHandle, model: ChatModel): Promise<void> {
    for (const { at, parent } of model.takeBacks()) {
      const known = parent === null ? -1 : this.pages.map((p) => p.model.placeOf(parent)).find((p) => p !== null) ?? null;
      // Nearly always the last line before the page: its first prompt goes on from there.
      const after = known ?? await this.placeOf(fh, parent!, this.pages.at(-1)!.from);
      if (after === null) continue;
      this.out.push({ after, before: at });
      for (const p of this.pages) p.model.leave(after, at);
    }
  }

  /** Where the line with an id begins, looked for in the bytes before `end`. */
  private async placeOf(fh: FileHandle, uuid: string, end: number): Promise<number | null> {
    const own = Buffer.from(`"uuid":${JSON.stringify(uuid)}`);
    for await (const some of linesBack(fh, end, this.limits.chunk)) {
      const line = some.find((l) => l.bytes.includes(own));
      if (line) return line.pos;
    }
    return null;
  }

  /** Tasks and agents a page names without having seen them begin. */
  private async names(fh: FileHandle): Promise<void> {
    for (const p of this.pages) {
      if (!p.model.nameless) continue;
      this.named ??= await this.beginnings(fh, this.pages[0]!.from);
      p.model.recall(this.named.filter((l) => l.pos < p.from).map((l) => l.value));
    }
  }

  /** The calls before a place of the file that make tasks or send agents, and their results, in their order. */
  private async beginnings(fh: FileHandle, end: number): Promise<Read[]> {
    const out: Read[] = [];
    const results = new Map<string, number>();
    for await (const some of linesBack(fh, end, this.limits.chunk)) {
      for (const { pos, bytes } of some) {
        const head = bytes.toString('latin1', 0, 1000), of = /"tool_use_id":"([\w-]+)"/.exec(head)?.[1];
        if (of) { results.set(of, pos); continue; }
        if (!/"name":"(?:Task\w*|Agent)"/.test(head)) continue;
        const value = parsed(bytes), id = /"id":"(toolu_[\w-]+)"/.exec(head)?.[1], result = results.get(id ?? '');
        if (value === undefined) continue;
        out.push({ pos, value });
        const answer = result === undefined ? undefined : await this.line(fh, result);
        if (answer !== undefined) out.push({ pos: result!, value: answer });
      }
    }
    return out.sort((a, b) => a.pos - b.pos);
  }
}

const opensAny = (value: unknown): boolean => { const kind = kindOf(value); return (kind === 'user' || kind === 'attachment') && turnOf(value) !== null; };
