// A session's transcript for the chat: its last turns first, older ones a page at a time, then whatever is added to it.
// The file is read from its end backwards, so a conversation of a hundred megabytes opens as fast as one of ten lines; and
// a turn far from the end with the ones around it alone, wherever it is, with what lies between left unread until somebody
// goes there. Nothing here writes, and nothing needs Electron: it runs in the chat's worker.
import type { FileHandle } from 'node:fs/promises';
import type { Answered, Given } from '@shared/chat/asks';
import { markedOf, type Marked } from '@shared/chat/marks';
import { ChatModel, opensTurn, turnOf, type PartOf } from '@shared/chat/model';
import type { Changed } from '@shared/chat/did';
import { QueueReader, type Queued } from '@shared/chat/queue';
import type { ChatItem, ChatPage, ChatPatch } from '@shared/chat/types';
import { openNoFollow } from '../transcript-lines';
import { Aside } from './aside';
import { Changes, type Far } from './changes';
import { contentsOf, type Contents } from './contents';
import { isWork, kindOf, linesBack, linesOn, MAX_CHUNK, MB, parsed, piecesBack, placesOf, readAt, timeOf } from './lines';

/** A call of Claude's, as it made it. */
export interface Call { id: string; tool: string; input: Record<string, unknown> }

/** What changed, on any of the pages read; `line`: Claude Code's own, when it did. `more`: there is more to read at once. `again`: it isn't the file it was. */
export type Grown = { patches: ChatPatch[]; line?: Queued[]; more?: true } | { again: true };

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
  /** What is read at a time of the work told elsewhere than on the pages. */
  round: number;
}
const LIMITS: ChatFileLimits = { chunk: MB / 4, soft: 4 * MB, hard: 16 * MB, names: 16 * MB, image: 8 * MB, round: 4 * MB };
/** A line longer than this is left out of what is asked for whole. */
const MAX_LINE = 32 * MB;
/** How much of what was read last is looked at again, to know the file is still the one it was. */
const MARK = 128;

/** Which file it is, and how long now. On Windows those numbers are longer than a `number` keeps: rounded, two files could be one. */
const looked = async (fh: FileHandle): Promise<{ ino: bigint; dev: bigint; size: number }> => {
  const { ino, dev, size } = await fh.stat({ bigint: true });
  return { ino, dev, size: Number(size) };
};

interface Read { pos: number; value: unknown }
/** A line, as far as its calls and their results go. */
interface Said { type?: unknown; message?: { id?: unknown; content?: unknown } }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Lines that follow each other, oldest first, from a place of the file on. */
interface Piece { from: number; lines: Read[] }
/** Up to where they go. `cut`: in the middle of a turn. `until`: when the turn after them began, when it isn't on a page. */
interface End { to: number; cut: boolean; until: number }
/**
 * A page, from a place of the file up to another: up to its end, for the last one. `until`: a file that changed later is told
 * further on. `cut`: what the turn it begins in the middle of answers, and where that begins.
 */
interface Loaded { model: ChatModel; from: number; to: number; until: number; cut: (PartOf & { pos: number }) | null; older: boolean }

/** The turns of a page before one of them (`end`), as copies the caller can keep: rows never change once handed out, the lists of them do. */
const slice = ({ model, older }: Loaded, end: number, turns: number): ChatPage => {
  const from = Math.max(0, end - turns);
  return { turns: model.turns.slice(from, end).map((t) => ({ ...t, items: [...t.items] })), older: older || from > 0 };
};

export class ChatFile {
  /** The last page first: it is the one that grows. Between two of them there may be turns nobody has read. */
  private pages: Loaded[] = [];
  private is: { ino: bigint; dev: bigint } | null = null;
  /** Where the first line not read yet begins, and the bytes before it. */
  private end = 0;
  private mark: Buffer = Buffer.alloc(0);
  /** The turns begun between two places of the file are out of the conversation. */
  private readonly out: { after: number; before: number }[] = [];
  /** Ends of calls that no page read so far has. */
  private loose: Read[] = [];
  /** The lines before the last page that name tasks and agents. */
  private named: Read[] | null = null;
  /** What there is before it, once somebody wants a turn from there. */
  private all: Contents | null = null;
  /** Which of the prompts there changed files, once somebody asks; and what was seen to change before the last page. */
  private changing: Changes | null = null;
  private readonly seen = new Map<string, Changed>();
  private readonly aside: Aside;
  private readonly queue = new QueueReader();
  /** Files seen to change before any turn read so far. */
  private readonly early = new Map<string, Changed>();
  private last: Promise<unknown> = Promise.resolve();
  private readonly limits: ChatFileLimits;
  /** Which answer calls had that were answered from here. */
  private readonly answers = new Map<string, Given>();

  /** As far as is known yet: its calls that were answered from here; since when nobody is at work on it. */
  constructor(private readonly o: { file: string; root: string; home: string | null; limits?: Partial<ChatFileLimits>; answered?: readonly Answered[]; rests?: number }) {
    this.limits = { ...LIMITS, ...o.limits };
    this.answered(o.answered);
    this.path = o.file;
    this.aside = new Aside(this.limits);
  }

  /** Where it is now: Claude Code moves it when the session goes into a worktree. */
  path: string;
  /** Whose files its rows name. */
  get who(): { root: string; home: string | null } { return { root: this.o.root, home: this.o.home }; }

  /** The last turns, as they are now: the first thing to ask. */
  tail(turns: number): Promise<ChatPage> {
    const last = () => { const page = this.pages[0]!; return slice(page, page.model.turns.length, turns); };
    if (this.pages.length > 0) return this.last.then(last);
    return this.inTurn(async (fh) => {
      const { ino, dev, size } = await looked(fh);
      this.is = { ino, dev };
      const end = await this.lastWhole(fh, size);
      await this.readTo(fh, end);
      const page = await this.load(fh, await this.gather(fh, end, turns), { to: Infinity, cut: false, until: Infinity });
      if (page.from <= this.limits.names) await this.names(fh);
      if (this.o.rests !== undefined) page.model.abandoned(this.o.rests);
      page.model.takeChanged();
      return last();
    });
  }

  /** Claude Code's own line as of what was read, with what left it since the last time; null: nothing changed. */
  inLine(): Queued[] | null { return this.queue.take(); }

  /** Every turn from one of them on; null: they weren't all read. */
  since(turnId: string): Promise<ChatPage | null> {
    return this.last.then(() => {
      const [page, at] = this.holds(turnId) ?? [], later = this.pages.slice(0, page ? this.pages.indexOf(page) : 0);
      if (!page || later.some((p, i) => this.pages[i + 1]!.to !== p.from)) return null;
      const end = page.model.turns.length, first = slice(page, end, end - at!);
      return { turns: [...first.turns, ...later.reverse().flatMap((p) => slice(p, p.model.turns.length, Infinity).turns)], older: first.older };
    });
  }

  /** The turns before one of those read; null: it isn't among them. */
  before(turnId: string, turns: number): Promise<ChatPage | null> {
    return this.inTurn(async (fh) => {
      const [page, at] = this.holds(turnId) ?? [];
      if (!page) return null;
      if (at! > 0 || !page.older) return slice(page, at!, turns);
      const older = this.pages[this.pages.indexOf(page) + 1];
      const before = older?.to === page.from ? older : await this.read(fh, await this.gather(fh, page.from, turns, older?.to), { to: page.from, cut: page.cut !== null, until: Infinity });
      return slice(before, before.model.turns.length, turns);
    });
  }

  /** The turns after one of those read, none after the last; null: it isn't among them. */
  after(turnId: string, turns: number): Promise<ChatPage | null> {
    return this.inTurn(async (fh) => {
      const [page, at] = this.holds(turnId) ?? [];
      if (!page) return null;
      const left = page.model.turns.length - at! - 1, newer = this.pages[this.pages.indexOf(page) - 1];
      if (left > 0 || !newer) return slice(page, at! + 1 + Math.min(left, turns), Math.min(left, turns));
      return firstOf(newer.from === page.to ? newer : await this.ahead(fh, page.to, turns, newer), turns);
    });
  }

  /**
   * Where its turns begin, up to where it was read. `gone`: a prompt that went back to the field before anything came of it;
   * nobody is shown it. `left`: the person went back to before it, whatever came of it. `from`: where one of them begins, or
   * the part of it that is called so on its page; null: it isn't in this file, or nobody asked.
   */
  outline(turnId: string | null): Promise<{ turns: { id: string; pos: number; gone: boolean; left: boolean }[]; from: number | null; end: number }> {
    return this.inTurn(async (fh) => {
      const { turns } = await this.contents(fh), { model } = this.pages[0]!, placeIn = (m: ChatModel, id: string) => m.placeOf(id) ?? Number(id.slice(1));
      const [page] = turnId === null ? [] : this.holds(turnId) ?? [], isOut = (pos: number) => this.out.some((o) => o.after < pos && pos < o.before);
      return {
        turns: [
          ...turns.map(({ id, pos, alone = false }) => ({ id, pos, gone: alone && isOut(pos), left: isOut(pos) })),
          // One the last page begins in the middle of is there already.
          ...model.turns.filter((t) => t.of === undefined).map((t) => ({ id: t.id, pos: placeIn(model, t.id), gone: t.left === true && t.items.length === 0, left: t.left === true }))
        ],
        from: turnId === null ? null : page ? placeIn(page.model, turnId) : await this.find(fh, turnId, null), end: this.end
      };
    });
  }

  /** The first turns that were read. */
  first(turns: number): Promise<ChatPage> { return this.last.then(() => firstOf(this.pages.at(-1)!, turns)); }

  /** One of the turns read, or the part of it with a row, and those around it; null: it isn't among them. */
  async around(turnId: string, row: string | null, turns: number): Promise<ChatPage | null> {
    await this.last;
    const [page, at] = this.holds(turnId, row) ?? this.holds(turnId) ?? [];
    if (!page) return null;
    const half = Math.ceil(turns / 2), end = Math.min(page.model.turns.length, at! + half);
    return slice(page, end, end - Math.max(0, at! - half));
  }

  /**
   * Reads a turn that isn't on any page, or the part of it with a row, and some around it: what the turn is called there.
   * null: there is no such turn in the file.
   */
  seek(turnId: string, row: string | null, turns: number): Promise<string | null> {
    return this.inTurn(async (fh) => {
      if (this.holds(turnId, row)) return turnId;
      const pos = await this.find(fh, turnId, row);
      if (pos === null) return null;
      const page = this.pages.find((p) => p.from <= pos && pos < p.to) ?? await this.amid(fh, pos, Math.ceil(turns / 2));
      return page.model.turns[page.model.turnAt(pos)]?.id ?? null;
    });
  }

  /**
   * What was added since the last read. `changed`: files seen to change while a command of the session ran. `rested`: when
   * Claude rested, long enough ago for all that came of its line to be written. `rests`: since when nobody is at work on it.
   * `answered`: all of its calls that were answered from here, when there are more of them.
   */
  async grown(changed: readonly Changed[] = [], rested: number | null = null, rests: number | null = null, answered?: readonly Answered[]): Promise<Grown> {
    try {
      return await this.inTurn(async (fh) => {
        const { ino, dev, size } = await looked(fh);
        if (!this.is || ino !== this.is.ino || dev !== this.is.dev) return { again: true };
        // Cut short, or written again in place.
        if (!(await readAt(fh, this.end - this.mark.length, this.mark.length)).equals(this.mark)) return { again: true };
        const { model } = this.pages[0]!;
        for await (const { lines, next } of linesOn(fh, this.end, size, this.limits.chunk)) {
          for (const { pos, bytes } of lines) { const value = parsed(bytes); if (value === undefined) continue; model.push(value, pos); this.queue.push(value, pos); }
          await this.readTo(fh, next);
        }
        this.answered(answered);
        this.settle(this.pages[0]!);
        await this.back(fh, this.pages[0]!);
        await this.names(fh);
        this.saw(changed);
        if (rested !== null) this.queue.rested(rested);
        if (rests !== null) model.abandoned(rests);
        const line = this.inLine();
        return { ...await this.learned(fh), ...(line ? { line } : {}) };
      });
    } catch { return { again: true }; }
  }

  /** What came to be known of the turns read, and nothing of what was added since: the conversation went on in another file. */
  closed(): Promise<{ patches: ChatPatch[]; more?: true }> {
    return this.inTurn((fh) => this.learned(fh)).catch(() => ({ patches: [] }));
  }

  /** What every turn of the file says of its prompt; not all that those before the last page changed: `more` is there to look at (`changes`). */
  marked(): Promise<{ turns: (Marked | null)[]; more: boolean }> {
    return this.inTurn(async (fh) => {
      const { turns, marks } = await this.contents(fh), far = await this.far(fh);
      far.saw(this.seen.values());
      const before = marks.map((m, i) => (m && !this.isOut(turns[i]!.pos) ? { ...m, ...(far.found.has(m.id) ? { changed: true as const } : {}) } : null));
      return { turns: [...before, ...this.pages[0]!.model.turns.map(markedOf)], more: far.more };
    });
  }

  /** Looks on for the prompts before the last page that changed files: those found with it, by their turns. */
  changes(): Promise<{ changed: string[]; more: boolean }> {
    return this.inTurn(async (fh) => {
      const far = await this.far(fh);
      return { changed: [...far.saw(this.seen.values()), ...await far.read(fh, this.path)], more: far.more };
    });
  }

  /** A row with nothing cut, read again from its lines; null: it isn't on the pages read. */
  whole(id: string): Promise<ChatItem | null> {
    return this.inTurn(async (fh) => {
      const places = this.pages.map((p) => p.model.placesOf(id)).find((p) => p.length > 0) ?? [];
      const model = new ChatModel({ ...this.o, answers: this.answers, whole: true });
      for (const pos of places) model.push(await this.line(fh, pos), pos);
      return model.turns.flatMap((t) => t.items).find((i) => i.id === id) ?? null;
    });
  }

  /** What Claude is waiting for, as it asked for it: the calls of its last answer that have no result, in their order. */
  calls(): Promise<Call[]> {
    return this.inTurn(async (fh) => {
      const end = await this.lastWhole(fh, (await fh.stat()).size), over = new Set<unknown>(), calls: Call[] = [];
      let answer: unknown;
      for await (const some of linesBack(fh, end, this.limits.chunk)) {
        for (const { pos, bytes } of some) {
          const value = parsed(bytes) as Said | undefined, blocks = Array.isArray(value?.message?.content) ? value.message.content : [];
          if (value?.type === 'user') {
            if (opensTurn(value)) return calls;
            for (const b of blocks) if (b?.type === 'tool_result') over.add(b.tool_use_id);
          } else if (value?.type === 'assistant') {
            // One of its answers is asked for once all the calls of the last one have come to something.
            if ((answer ??= value.message?.id) !== value.message?.id) return calls;
            calls.unshift(...blocks.flatMap((b) => (b?.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string' && isObj(b.input) && !over.has(b.id) ? [{ id: b.id, tool: b.name, input: b.input }] : [])));
          }
          if (end - pos >= this.limits.hard) return calls;
        }
      }
      return calls;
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

  private async learned(fh: FileHandle): Promise<{ patches: ChatPatch[]; more?: true }> {
    const more = await this.aside.read(fh, this.path, this.pages);
    return { patches: [...this.pages].reverse().flatMap((p) => p.model.takeChanged()), ...(more ? { more } : {}) };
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

  /** Where the last line that has its end ends. */
  private async lastWhole(fh: FileHandle, size: number): Promise<number> {
    for await (const { pos, bytes } of piecesBack(fh, size, this.limits.chunk)) { const nl = bytes.lastIndexOf(10); if (nl >= 0) return pos + nl + 1; }
    return 0;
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

  /** A page between the ones read, with what they, and the lines nobody reads, have to say of it. */
  private async load(fh: FileHandle, { from, lines }: Piece, { to, cut: goesOn, until }: End): Promise<Loaded> {
    const i = this.pages.findIndex((p) => p.from < from), at = i < 0 ? this.pages.length : i, newer = this.pages[at - 1];
    // Only the last lines tell what is in line now.
    if (!newer) for (const l of lines) this.queue.push(l.value, l.pos);
    const model = new ChatModel({ ...this.o, answers: this.answers });
    const cut = from > 0 && !opensTurn(lines.find((l) => l.pos >= from)?.value);
    if (from > 0 && lines[0]?.pos === from) for (const l of await this.started(fh, from)) model.push(l.value, l.pos);
    // Still the turn the page after this one begins in the middle of, when it holds no prompt.
    const of = !cut ? null : newer?.from === to && newer.cut && !lines.some((l) => opensAny(l.value)) ? newer.cut : await this.opening(fh, from);
    if (of) model.inside({ ...of, last: await this.lastBefore(fh, from) });
    for (const l of lines) model.push(l.value, l.pos);
    const going = goesOn ? model.goesOn() : Infinity;
    if (!goesOn && newer) model.over();
    const page: Loaded = { model, from, to, until: Math.min(until, going), cut: of, older: cut || await this.anyBefore(fh, from) };
    this.pages.splice(at, 0, page);
    for (const { after, before } of this.out) model.leave(after, before);
    this.settle(page, true);
    await this.back(fh, page);
    this.saw([]);
    return page;
  }

  /** The same, as it is handed out for the first time. */
  private async read(fh: FileHandle, piece: Piece, end: End): Promise<Loaded> {
    const page = await this.load(fh, piece, end);
    await this.names(fh);
    page.model.takeChanged();
    return page;
  }

  /** The page from a place of the file on, up to one that was read at the most. */
  private async ahead(fh: FileHandle, from: number, turns: number, newer: Loaded): Promise<Loaded> {
    const { lines, ...end } = await this.gatherOn(fh, from, turns, newer);
    return this.read(fh, { from, lines }, end);
  }

  /** A page with a line nobody has read in the middle of it, between those read before and after it. */
  private async amid(fh: FileHandle, pos: number, turns: number): Promise<Loaded> {
    const newer = this.pages.findLast((p) => p.from > pos)!, older = this.pages.find((p) => p.to <= pos);
    const { from, lines } = await this.gather(fh, pos, turns, older?.to, 0.5), { lines: rest, ...end } = await this.gatherOn(fh, pos, turns, newer, 0.5);
    return this.read(fh, { from, lines: [...lines, ...rest] }, end);
  }

  /**
   * The lines of the last `turns` turns before `end`: whole ones, or the end of one too long for a page; none from before
   * `stop`. `part`: of what a page may hold.
   */
  private async gather(fh: FileHandle, end: number, turns: number, stop = 0, part = 1): Promise<Piece> {
    const lines: Read[] = [], { soft, hard } = this.limits;
    // Where the last turn come to begins: its place, and how many lines are its own and of the ones after it.
    let start: { pos: number; count: number } | null = null, starts = 0, done = false;
    const upTo = (pos: number, count: number) => ({ from: pos, lines: lines.slice(0, count).reverse() });
    for await (const some of linesBack(fh, end, this.limits.chunk, stop)) {
      for (const { pos, bytes } of some) {
        const value = parsed(bytes);
        // That a call has started is written at once, the prompt it is for a moment later.
        if (start && kindOf(value) !== 'call-started' && (done || end - start.pos >= soft * part)) return upTo(start.pos, start.count);
        if (value !== undefined) lines.push({ pos, value });
        if (start && kindOf(value) === 'call-started' && start.count === lines.length - 1) start.count++;
        if (value !== undefined && opensTurn(value)) {
          start = { pos, count: lines.length };
          done = ++starts >= turns;
        } else if (end - pos >= hard * part) {
          if (start) return upTo(start.pos, start.count);
          // What Claude says or does is always inside a turn: the page begins with a row of it.
          const at = lines.findLastIndex((l) => kindOf(l.value) === 'assistant' && this.makesTurn(l.value));
          if (at >= 0) return upTo(lines[at]!.pos, at + 1);
        }
      }
    }
    return upTo(stop, lines.length);
  }

  /** The other way: the lines of the first `turns` turns from a place on, up to the page after it at the most. */
  private async gatherOn(fh: FileHandle, from: number, turns: number, newer: Loaded, part = 1): Promise<End & { lines: Read[] }> {
    const lines: Read[] = [], waits = new Set<string>(), { soft, hard, chunk } = this.limits;
    /** Where the last turn come to begins. */
    let start: End & { count: number } | null = null, starts = 0;
    for await (const { lines: some } of linesOn(fh, from, newer.from, chunk)) {
      for (const { pos, bytes } of some) {
        const value = parsed(bytes);
        if (value === undefined) continue;
        if (pos > from && opensTurn(value)) {
          start = { to: pos, cut: false, until: timeOf(value) ?? Infinity, count: lines.length };
          if (++starts >= turns || pos - from >= soft * part) return { lines, ...start };
        } else if (pos - from >= hard * part) {
          if (start) return { ...start, lines: lines.slice(0, start.count) };
          // Not between a call and what it gave.
          if (waits.size === 0 && kindOf(value) === 'assistant' && this.makesTurn(value)) return { lines, to: pos, cut: true, until: Infinity };
        }
        for (const c of blocksOf(value)) { if (c.type === 'tool_use') waits.add(String(c.id)); else if (c.type === 'tool_result') waits.delete(String(c.tool_use_id)); }
        lines.push({ pos, value });
      }
    }
    return { lines, to: newer.from, cut: newer.cut !== null, until: Infinity };
  }

  /** That a call has started is written at once, the prompt or the words it comes with a moment later. */
  private async started(fh: FileHandle, at: number): Promise<Read[]> {
    const lines: Read[] = [];
    for await (const some of linesBack(fh, at, this.limits.chunk)) {
      for (const { pos, bytes } of some) { if (bytes.length === 0) continue; const value = parsed(bytes); if (kindOf(value) !== 'call-started') return lines; lines.push({ pos, value }); }
    }
    return lines;
  }

  /** What the turn going on at a place of the file answers. */
  private async opening(fh: FileHandle, at: number): Promise<PartOf & { pos: number }> {
    for await (const some of linesBack(fh, at, this.limits.chunk)) {
      for (const { pos, bytes } of some) {
        const turn = isWork(bytes) ? null : turnOf(parsed(bytes));
        if (!turn) continue;
        // What was typed while Claude worked says when it was typed: Claude took it up after the last thing it did.
        const taken = turn.queued ? Math.max(turn.at ?? 0, await this.lastBefore(fh, pos) ?? 0) || null : null;
        return { pos, id: turn.id, prompt: turn.prompt, at: turn.at, taken };
      }
    }
    return { pos: 0, prompt: null, at: null };
  }

  /** When the last thing before a place of the file happened. */
  private async lastBefore(fh: FileHandle, at: number): Promise<number | null> {
    for await (const some of linesBack(fh, at, this.limits.chunk)) {
      for (const { bytes } of some) {
        const value = parsed(bytes);
        if (isWork(bytes) || this.makesTurn(value)) return timeOf(value);
      }
    }
    return null;
  }

  /** Whether anything before a place of the file is part of a turn. */
  private async anyBefore(fh: FileHandle, at: number): Promise<boolean> {
    for await (const some of linesBack(fh, at, this.limits.chunk)) if (some.some(({ bytes }) => this.makesTurn(parsed(bytes)))) return true;
    return false;
  }

  /** Whether a line on its own has something to show. */
  private makesTurn(value: unknown): boolean {
    const model = new ChatModel(this.o);
    model.push(value, 0);
    return model.turns.length > 0;
  }

  // --- What pages have to do with each other -----------------------------------------------------------------------

  /** Ends of calls made on an older page than the one that has the line. `read`: the page has just been read. */
  private settle(page: Loaded, read = false): void {
    const takes = (p: Loaded, { pos, value }: Read) => p.to <= pos && p.model.settle(value, pos);
    if (read) this.loose = this.loose.filter((l) => !takes(page, l));
    this.wait(page.model.takeLoose().map(({ line, pos }) => ({ pos, value: line })).filter((l) => !this.pages.some((p) => takes(p, l))));
  }

  /** Ends for pages to come. The first one said of a call is the one that counts. */
  private wait(loose: Read[]): void { this.loose = [...this.loose, ...loose].sort((a, b) => a.pos - b.pos); }

  /** Calls answered from here say so on their rows, whichever page has them. */
  private answered(all: readonly Answered[] = []): void {
    for (const { call, a } of all) {
      if (!a || this.answers.has(call)) continue;
      this.answers.set(call, a);
      for (const p of this.pages) p.model.given(call);
    }
  }

  /** Each file seen to change goes to the turn at work then, the last page first; one of a turn nobody has read waits for its page. */
  private saw(changed: readonly Changed[]): void {
    for (const c of changed) this.early.set(c.path, c);
    for (const c of [...this.early.values()]) {
      const page = this.pages.find((p) => c.at >= p.until || p.model.changedBy(c));
      if (page !== this.pages[0]) this.seen.set(c.path, c);
      if (page && c.at < page.until) this.early.delete(c.path);
    }
  }

  /** Prompts that go back to a point before the page they are on: the turns in between are out, on every page. */
  private async back(fh: FileHandle, { model, from }: Loaded): Promise<void> {
    const backs = model.takeBacks().map((b) => ({ ...b, after: b.parent === null ? -1 : this.pages.map((p) => p.model.placeOf(b.parent!)).find((p) => p !== null) }));
    // Nearly always one, the last line before the page: its first prompt goes on from there.
    const before = await placesOf(fh, new Map(backs.flatMap((b) => (b.after === undefined ? [[b.parent!, from]] : []))), this.limits.chunk);
    for (const { at, parent, after = before.get(parent!) } of backs) {
      if (after === undefined) continue;
      this.out.push({ after, before: at });
      for (const p of this.pages) p.model.leave(after, at);
    }
  }

  /** One of the turns read, by the name it has on its page, or the part of it with a row: its page, and which it is there. */
  private holds(turnId: string, row: string | null = null): [Loaded, number] | null {
    for (const page of this.pages) {
      const at = page.model.turns.findIndex((t) => (row === null ? t.id === turnId : (t.id === turnId || t.of === turnId) && t.items.some((i) => i.id === row)));
      if (at >= 0) return [page, at];
    }
    return null;
  }

  /** Where a turn begins in the file, or the first line of a row of it. */
  private async find(fh: FileHandle, turnId: string, row: string | null): Promise<number | null> {
    const { turns } = await this.contents(fh), end = this.pages[0]!.from, i = turns.findIndex((t) => t.id === turnId);
    const from = turns[i]?.pos ?? (await placesOf(fh, new Map([[turnId, end]]), this.limits.chunk)).get(turnId) ?? null;
    if (from === null || row === null) return from;
    const own = Buffer.from(JSON.stringify(row.replace(/:(?:\d+|todos)$/, '')));
    for await (const { lines } of linesOn(fh, from, turns[i + 1]?.pos ?? end, this.limits.chunk)) {
      const line = lines.find((l) => l.bytes.includes(own));
      if (line) return line.pos;
    }
    return from;
  }

  /** What there is before the last page, looked through once, with what it says of the pages to come. */
  private async contents(fh: FileHandle): Promise<Contents> {
    if (this.all) return this.all;
    const all = await contentsOf(fh, this.pages[0]!.from, { ...this.o, chunk: this.limits.chunk, placesOf: (ids) => placesOf(fh, ids, this.limits.chunk) });
    // Those on the pages there are now, one after the other up to the end, are theirs already.
    this.wait(all.ends);
    this.out.push(...all.out);
    for (const { agent, at } of all.again) this.aside.wrote(agent, at);
    return this.all = all;
  }

  private isOut(pos: number): boolean { return this.out.some(({ after, before }) => pos > after && pos < before); }

  /** The prompts before the last page, each with where what was done after it is. */
  private async far(fh: FileHandle): Promise<Changes> {
    if (this.changing) return this.changing;
    const { turns, marks } = await this.contents(fh), page = this.pages[0]!, prompts: Far[] = [];
    let of: Far | undefined;
    for (const [i, { pos: from }] of turns.entries()) {
      const mark = marks[i], to = turns[i + 1]?.pos ?? page.from;
      if (!mark || this.isOut(from)) continue;
      if (mark.words !== null) prompts.push(of = { id: mark.id, at: mark.at, pieces: [] });
      // The last page has the end of the turn it begins in the middle of, and tells all it did.
      if (i < turns.length - 1 || !page.cut) of?.pieces.push({ from, to });
    }
    return this.changing = new Changes(prompts, { round: this.limits.round, root: this.o.root }, this.aside);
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

/** The first turns of a page. */
const firstOf = (page: Loaded, turns: number): ChatPage => slice(page, Math.min(turns, page.model.turns.length), turns);
const blocksOf = (value: unknown): { type?: unknown; id?: unknown; tool_use_id?: unknown }[] => { const c = (value as { message?: { content?: unknown } } | null)?.message?.content; return Array.isArray(c) ? c.filter((x) => typeof x === 'object' && x !== null) : []; };
const opensAny = (value: unknown): boolean => { const kind = kindOf(value); return (kind === 'user' || kind === 'attachment') && turnOf(value) !== null; };
