// What a conversation names that can be opened again: collected from its transcript with the page's own rules, the last
// things said first. A file is gone through once, from its end back, a few milliseconds at a time; then only what is added
// to it is read. What a collector knows outlives the pages of its conversation: whoever comes back to one of the last few
// waits for what was added since, and for nothing else.
import { ArtifactLog, type SessionArtifact } from '@shared/artifacts';
import { idOf, type Mention, type Mentioned, type Target, type Written } from '@shared/chat/mentions';
import { ChatModel } from '@shared/chat/model';
import type { ChatItem } from '@shared/chat/types';
import { promptUses, stepFiles, usesIn, type Use } from '../../renderer/chat/mentioned/uses';
import { openNoFollow } from '../transcript-lines';
import type { ChatFile } from './file';
import { FAR, LATE_MS, PIECE, SOON_MS, WRONG, seen, together, valueOf, type Seen } from './find';
import { linesBack, linesOn, readAt } from './lines';

/** As many mentions as are kept of a file, files of steps nobody named, and mentions told of one target. */
const MOST = 20_000, MOST_STEPS = 2000, MOST_TOLD = 50, MOST_PUBLISHED = 500;
/** How much of what was read last is looked at again, to know that the file is still the one it was. */
const MARK = 128;
/** Calls whose files are listed; of those, the ones whose result says no more of it than whether it went well. */
const FILES = /^(?:Read|NotebookRead|Edit|MultiEdit|Write|NotebookEdit)$/, TELLS = /^(?:Agent|Task|SendMessage)$/;
const TEXT = Buffer.from('"type":"text"');
/** A text with none of these names nothing. */
const SIGNS = ['`', '](', ']:', '<', '://', 'www.'].map((s) => Buffer.from(s));
/** Lines that aren't Claude's, kept for the next ones: a command and what is said of it are lines of their own. */
const KEPT = 20;

/** A line kept for later, without the half megabyte it was read with. */
const apart = (l: Seen): Seen => ({ ...l, bytes: Buffer.from(l.bytes) });

interface Turn { id: string; pos: number; left: boolean }
/** One mention, with the turn it goes with, and the row of the conversation it is in. */
interface Placed { turn: string; n: number; row: string; use: Use; item: string | null; when: number | null }
interface Row { pos: number; ids: string[] }
interface Kept { target: Target; uses: Placed[]; steps: { turn: string; n: number }[]; rev: number }

/** The place of something in its file: its line's, then its own among what that line has. */
const PER_LINE = 1024, placeOf = (pos: number, k: number): number => pos * PER_LINE + Math.min(k, PER_LINE - 1);

export class Collector {
  /** Tells it from every other, and from itself before it began anew. */
  name: string;
  /** Goes up with each answer that has news. */
  rev = 0;
  /** Older ones aren't listed: there are too many. */
  more = false;
  private is: { ino: bigint; dev: bigint } | null = null;
  /** All between these two places of the file was read: what is before the first is still to come. */
  private from = 0;
  private to = 0;
  private mark: Buffer = Buffer.alloc(0);
  private file: ChatFile | null = null;
  private turns: Turn[] = [];
  private left: ReadonlySet<string> = new Set();
  /** What is known of each target, and by row of the conversation the targets it names. */
  private readonly kept = new Map<string, Kept>();
  private readonly rows = new Map<string, Row>();
  private uses = 0;
  private files = 0;
  /** Calls with no result yet. */
  private readonly waits = new Map<string, { line: Seen; name: string }>();
  private others: Seen[] = [];
  /** The lines that publish artifacts or take them away, and what they come to. */
  private published: { pos: number; lines: [string, string] }[] = [];
  private made = new Map<string, { title: string; n: number; url: string }>();
  /** Those lines aren't what they came to any more: it is found out once in an answer, however many there are. */
  private unmade = false;

  /** `names`: a new one each time, never told before. */
  constructor(private readonly names: () => string) { this.name = names(); }

  /** Whether all of the file was looked through, as far as it was read for the page. */
  get done(): boolean { return this.is !== null && this.from === 0; }

  /** Looks further: what was added first, then back; true: nothing is left, for now. `start`: when whoever asks began to wait. */
  async go(file: ChatFile, start: number, chunk = PIECE): Promise<boolean> {
    const { turns, end } = await file.outline(null), fh = await openNoFollow(file.path), had = this.rev;
    try {
      const { ino, dev } = await fh.stat({ bigint: true });
      if (this.is && (this.file !== file || this.to !== end)) {
        // Cut short, or written again: another file by the same name.
        if (ino !== this.is.ino || dev !== this.is.dev || end < this.to || !(await readAt(fh, this.to - this.mark.length, this.mark.length)).equals(this.mark)) this.anew();
      }
      this.file = file;
      this.turns = turns;
      this.rev++;
      let news = this.leave();
      if (!this.is) {
        this.is = { ino, dev };
        this.from = this.to = end;
      } else if (end > this.to) {
        for await (const { lines } of linesOn(fh, this.to, end, chunk)) { const now = this.take(lines.map(seen), this.others); this.others = now.others; news ||= now.news; }
        this.to = end;
        // In a conversation that goes on for very long, a good part of them at a time.
        if (this.uses > MOST * 1.1) this.trim();
      }
      this.mark = Buffer.from(await readAt(fh, Math.max(0, this.to - MARK), Math.min(MARK, this.to)));
      if (this.from > 0) news = await this.back(fh, start, news, chunk) || news;
      if (this.unmade) news = this.publishing() || news;
      if (!news) this.rev = had;
      return this.from === 0;
    } finally { await fh.close(); }
  }

  /** From where it is towards the beginning, until it has something to say or has taken long enough. */
  private async back(fh: Parameters<typeof linesBack>[0], start: number, news: boolean, chunk: number): Promise<boolean> {
    const some: Seen[] = [];
    for await (const lines of linesBack(fh, this.from, chunk, 0, chunk)) {
      for (const l of lines) some.push(seen(l));
      const n = together(some) || (some[0]!.pos - some.at(-1)!.pos > FAR ? some.length : 0);
      if (n === 0) continue;
      news = this.before(some.splice(0, n)) || news;
      if (this.uses > MOST) { this.trim(); this.from = 0; return news; }
      const ms = performance.now() - start;
      if (this.from > 0 && (ms > LATE_MS || (ms > SOON_MS && news))) return news;
    }
    news = this.before(some) || news;
    this.from = 0;
    return news;
  }

  /** Lines before all those read so far, the last first. */
  private before(lines: Seen[]): boolean {
    const last = this.from === this.to, now = this.take(lines.reverse(), []);
    this.from = lines[0]?.pos ?? this.from;
    // Only the last ones of the file are gone on from.
    if (last) this.others = now.others;
    return now.news;
  }

  private anew(): void {
    this.name = this.names();
    this.is = null;
    this.from = this.to = this.uses = this.files = 0;
    this.left = new Set();
    this.others = [];
    this.published = [];
    this.unmade = this.more = false;
    for (const m of [this.kept, this.rows, this.waits, this.made]) m.clear();
  }

  /** The turns gone back from since the last time take what they have away, and give it back to nobody. */
  private leave(): boolean {
    const left = new Set(this.turns.flatMap((t) => (t.left ? [t.id] : []))), was = this.left;
    if (left.size === was.size && [...left].every((id) => was.has(id))) return false;
    this.left = left;
    const moved = (p: { turn: string }) => left.has(p.turn) !== was.has(p.turn);
    for (const k of this.kept.values()) if (k.uses.some(moved) || k.steps.some(moved)) k.rev = this.rev;
    this.unmade = this.published.length > 0;
    return true;
  }

  /** Lines that go together, in their order, after some `others` that aren't Claude's. `news`: they name something new; `others`: those they end with. */
  private take(lines: readonly Seen[], others: Seen[]): { news: boolean; others: Seen[] } {
    let news = false;
    const heard = () => { if (others.length > 0) news = this.hear(others) || news; };
    for (const l of lines) {
      if (!l.work) { others.push(l); continue; }
      heard();
      others = [];
      if (l.gave.length > 0) { for (const id of l.gave) news = this.gave(id, l) || news; continue; }
      if (l.bytes.includes(TEXT) && SIGNS.some((s) => l.bytes.includes(s))) news = this.says(l) || news;
      for (const { id, name } of l.calls) {
        if (FILES.test(name) || TELLS.test(name) || name === 'Artifact') this.waits.set(id, { line: apart(l), name });
        // A plan is there to be read as soon as it is made.
        else if (name === 'ExitPlanMode') news = this.says(l) || news;
      }
    }
    heard();
    return { news, others: others.slice(-KEPT).map(apart) };
  }

  private read(lines: readonly { value: unknown; pos: number }[]): ChatModel {
    const model = new ChatModel(this.file!.who);
    for (const { value, pos } of lines) model.push(value, pos);
    return model;
  }
  private itemsOf(...lines: { value: unknown; pos: number }[]): ChatItem[] { return this.read(lines).turns.flatMap((t) => t.items); }

  /** What Claude says in a line: its texts, and a plan. */
  private says(l: Seen): boolean {
    let news = false, first = 0;
    for (const i of this.itemsOf({ value: valueOf(l), pos: l.pos })) {
      if (i.k !== 'text' && i.k !== 'plan') continue;
      const uses = usesIn(i.id, i.md);
      news = this.add(i.id, i.id, l.pos, i.at, uses, first) || news;
      first += uses.length;
    }
    return news;
  }

  /** What a call came to. */
  private gave(id: string, result: Seen): boolean {
    const call = this.waits.get(id);
    if (!call) return false;
    this.waits.delete(id);
    const { line, name } = call, wrong = result.bytes.includes(WRONG);
    if (name === 'Artifact') {
      this.published.push({ pos: result.pos, lines: [line.bytes.toString('utf8'), result.bytes.toString('utf8')] });
      this.published = this.published.sort((a, b) => a.pos - b.pos).slice(-MOST_PUBLISHED);
      this.unmade = true;
      return false;
    }
    if (FILES.test(name)) {
      if (wrong) return false;
      // That it went well is all its result is wanted for: one with a whole file in it isn't read.
      const ok = { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: '' }] } };
      return this.worked(result.pos, this.itemsOf({ value: valueOf(line), pos: line.pos }, { value: ok, pos: result.pos }).filter((i) => i.id === id));
    }
    return this.worked(result.pos, this.itemsOf({ value: valueOf(line), pos: line.pos }, { value: valueOf(result), pos: result.pos }).filter((i) => i.id === id));
  }

  /** Lines that aren't Claude's, one after the other: prompts, and agents that are done. */
  private hear(lines: readonly Seen[]): boolean {
    const model = this.read(lines.map((l) => ({ value: valueOf(l), pos: l.pos })));
    let news = false;
    for (const t of model.turns) {
      const pos = model.placeOf(t.id) ?? (t.id.startsWith('@') ? Number(t.id.slice(1)) : null);
      if (t.prompt && pos !== null) { const turn = this.turnAt(pos)?.id ?? t.id; news = this.add(`prompt:${turn}`, null, pos, t.at, promptUses(turn, t.prompt)) || news; }
      for (const i of t.items) if (i.k === 'note' && i.note.t === 'background') news = this.worked(model.placesOf(i.id)[0] ?? pos ?? 0, [i]) || news;
    }
    return news;
  }

  private turnAt(pos: number): Turn | undefined {
    const { turns } = this;
    let [low, high] = [0, turns.length - 1];
    while (low < high) { const mid = Math.ceil((low + high) / 2); if (turns[mid]!.pos <= pos) low = mid; else high = mid - 1; }
    return turns[low];
  }

  private keep(target: Target): Kept {
    const id = idOf(target)!;
    let k = this.kept.get(id);
    if (!k) this.kept.set(id, k = { target, uses: [], steps: [], rev: 0 });
    if (target.t === 'file' && target.sure && k.target.t === 'file' && !k.target.sure) k.target = target;
    k.rev = this.rev;
    return k;
  }

  /**
   * What a row names, in the place of what it was known to name: one written twice, or told again with more of it, is one.
   * `first`: so many of its line were before.
   */
  private add(row: string, item: string | null, pos: number, when: number | null, uses: readonly Use[], first = 0): boolean {
    const was = this.rows.get(row), ids = uses.map((u) => idOf(u.target)!);
    // The first of two lines that say the same is the one the page has.
    if (was && was.pos <= pos && ids.length === was.ids.length && ids.every((id, i) => id === was.ids[i])) return false;
    if (was) this.drop(row, was);
    const turn = this.turnAt(pos)?.id;
    if (turn === undefined || uses.length === 0) return was !== undefined;
    for (const [i, use] of uses.entries()) this.keep(use.target).uses.push({ turn, n: placeOf(pos, first + i), row, use, item, when });
    this.uses += uses.length;
    this.rows.set(row, { pos, ids });
    return true;
  }

  private drop(row: string, { ids }: Row): void {
    for (const id of new Set(ids)) {
      const k = this.kept.get(id)!, uses = k.uses.filter((u) => u.row !== row);
      this.uses -= k.uses.length - uses.length;
      k.uses = uses;
      k.rev = this.rev;
    }
    this.rows.delete(row);
  }

  private worked(pos: number, items: readonly ChatItem[]): boolean {
    const turn = this.turnAt(pos)?.id;
    let news = false;
    if (turn !== undefined) for (const [i, { path, sure }] of items.flatMap(stepFiles).entries()) {
      const target: Target = { t: 'file', path, sure }, n = placeOf(pos, i), had = this.kept.get(idOf(target)!);
      if (!had?.steps.length && this.files >= MOST_STEPS && !had?.uses.length) { this.more = true; continue; }
      const k = this.keep(target);
      if (k.steps.length === 0) this.files++;
      if (k.steps.some((s) => s.n === n)) continue;
      k.steps.push({ turn, n });
      news = true;
    }
    return news;
  }

  /** What is published now, by the same rules as everywhere else; true: that changed. */
  private publishing(): boolean {
    this.unmade = false;
    const log = new ArtifactLog(), made = new Map<string, { title: string; n: number; url: string }>();
    let had: ReadonlySet<SessionArtifact> = new Set();
    for (const { pos, lines } of this.published) {
      if (this.left.has(this.turnAt(pos)?.id ?? '')) continue;
      for (const l of lines) log.line(l);
      const all = log.list();
      for (const a of all) if (!had.has(a)) { const id = idOf({ t: 'page', url: a.url }); if (id) made.set(id, { title: a.title, n: placeOf(pos, 0), url: a.url }); }
      had = new Set(all);
    }
    const there = new Set([...had].map((a) => idOf({ t: 'page', url: a.url })));
    for (const id of made.keys()) if (!there.has(id)) made.delete(id);
    const was = this.made;
    let news = false;
    for (const id of new Set([...was.keys(), ...made.keys()])) {
      const [a, b] = [was.get(id), made.get(id)];
      if (a?.title === b?.title && a?.n === b?.n) continue;
      this.keep({ t: 'page', url: (b ?? a)!.url });
      news = true;
    }
    this.made = made;
    return news;
  }

  /** Of too many the oldest mentions go. */
  private trim(): void {
    this.more = true;
    for (const [row, r] of [...this.rows].sort((a, b) => a[1].pos - b[1].pos)) { if (this.uses <= MOST) break; this.drop(row, r); }
  }

  /** The targets with news since an answer. */
  since(rev: number): string[] { return [...this.kept].flatMap(([id, k]) => (k.rev > rev ? [id] : [])); }

  /** One of them, as it is now; null: this file has nothing of it. `by`: how much further on its places are than the files' before. */
  of(id: string, by: number): Written | null {
    const k = this.kept.get(id), made = this.made.get(id);
    if (!k) return null;
    const is = (p: { turn: string }) => !this.left.has(p.turn), uses = k.uses.filter(is).sort((a, b) => b.n - a.n), steps = k.steps.filter(is), { target } = k;
    const mentions = uses.slice(0, MOST_TOLD).map(({ turn, n, use, item, when }): Mention => {
      const { at, from, to, line, label, around } = use, url = use.target.t === 'page' ? use.target.url : null;
      return { turn, item, at, from, to, n: n + by, who: item === null ? 'you' : 'claude', when, line, ...(url !== null && target.t === 'page' && url !== target.url ? { url } : {}), label, around };
    });
    return {
      id, target, count: uses.length, mentions,
      ...(steps.length > 0 ? { step: by + steps.reduce((n, s) => Math.max(n, s.n), 0) } : {}), ...(made ? { made: { title: made.title, n: made.n + by } } : {})
    };
  }
}

/** The places of a file are all before those of the one after it. */
const A_FILE = 2 ** 46;

/** A target of more than one file as one. */
function joined(all: readonly Written[]): Written {
  const [last, ...before] = [...all].reverse() as [Written, ...Written[]];
  return before.reduce((a, b) => {
    const step = a.step ?? b.step, made = a.made ?? b.made, target = a.target.t === 'file' && b.target.t === 'file' ? { ...a.target, sure: a.target.sure || b.target.sure } : a.target;
    return { id: a.id, target, count: a.count + b.count, mentions: [...a.mentions, ...b.mentions.map((m) => address(m, b, target))].slice(0, MOST_TOLD), ...(step === undefined ? {} : { step }), ...(made ? { made } : {}) };
  }, last);
}
/** The address a mention has is told beside the target's when it is another. */
function address(m: Mention, of: Written, target: Target): Mention {
  const url = m.url ?? (of.target.t === 'page' ? of.target.url : undefined);
  return url === undefined || (target.t === 'page' && url === target.url) ? m : { ...m, url };
}

/** What a conversation's files have together, or what is new since `next` was told. */
export function listed(files: readonly Collector[], done: boolean, next?: string): Omit<Mentioned, 'key'> {
  const now = files.map((c) => `${c.name}.${c.rev}`).join(' '), was = new Map((next ?? '').split(' ').map((w) => [w.split('.')[0]!, Number(w.split('.')[1])] as const));
  // Of each file whoever asks had heard something, and of no others.
  const all = next === undefined || [...was.keys()].some((name) => !files.some((c) => c.name === name));
  const ids = new Set(files.flatMap((c) => c.since(all ? -1 : was.get(c.name) ?? -1)));
  const rows = [...ids].flatMap((id) => {
    const its = files.flatMap((c, i) => c.of(id, i * A_FILE) ?? []), row = joined(its);
    return all && row.count === 0 && row.step === undefined && !row.made ? [] : [row];
  });
  return { rows, ...(all ? { all: true as const } : {}), next: now, done, ...(files.some((c) => c.more) ? { more: true as const } : {}) };
}
