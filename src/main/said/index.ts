// The messages of one project's conversations, kept in the search worker's memory: a transcript is read once, then only
// what was added to it, so every key typed after the first is answered from memory. Transcripts are read the latest
// first, and a question asked meanwhile is answered with what is there.
import type { FileHandle } from 'node:fs/promises';
import { SAID_LIMIT, saidFit, saidQuery, saidSnippet, type SaidAnswer, type SaidHit } from '@shared/said';
import { openNoFollow } from '../transcript-lines';
import { messagesIn, type Message } from './messages';

/** A conversation as main lists it: what a hit says of it, and its transcript. */
export interface SaidFile extends Pick<SaidHit, 'sessionId' | 'account' | 'title' | 'cwd' | 'branch' | 'active'> { path: string; mtimeMs: number }

/** `read`: the bytes of whole lines read so far. */
interface Kept { read: number; mtimeMs: number; messages: Message[]; chars: number }

/** One left out: nothing to find in it until it changes, then read from its start. */
const nothingOf = ({ mtimeMs }: { mtimeMs: number }): Kept => ({ read: 0, mtimeMs, messages: [], chars: 0 });

const CHUNK = 4 * 1024 * 1024;
/** Characters of messages kept: past it the older conversations are not searched. */
const MAX_CHARS = 128 * 1024 * 1024;

export class SaidIndex {
  private readonly kept = new Map<string, Kept>();
  /** The conversations last asked about: the ones being read. */
  private files: SaidFile[] = [];
  private reading: Promise<void> | null = null;

  constructor(private readonly maxChars = MAX_CHARS, private readonly chunk = CHUNK) {}

  /**
   * What `query` finds in these conversations, the latest first. Those not read yet are waited for up to `waitMs`; the
   * reading goes on after the answer. What is no longer among them is forgotten.
   */
  async ask(files: SaidFile[], query: string, waitMs: number): Promise<SaidAnswer> {
    this.files = files;
    const paths = new Set(files.map((f) => f.path));
    for (const p of this.kept.keys()) if (!paths.has(p)) this.kept.delete(p);
    if (files.some((f) => !this.upToDate(f))) {
      this.reading ??= this.readAll().finally(() => { this.reading = null; });
      if (waitMs > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([this.reading, new Promise<void>((r) => { timer = setTimeout(r, waitMs); })]);
        clearTimeout(timer);
      }
    }
    return { hits: this.find(files, query), done: files.every((f) => this.upToDate(f)) };
  }

  private find(files: SaidFile[], query: string): SaidHit[] {
    const q = saidQuery(query);
    const out: SaidHit[] = [];
    if (!q) return out;
    for (const f of files) {
      const messages = this.kept.get(f.path)?.messages ?? [];
      // The last message with the words in a row, else the last one with all of them.
      let best: Message | null = null;
      let phrase = false;
      let count = 0;
      for (let i = messages.length - 1; i >= 0; i--) {
        const fit = saidFit(messages[i]!.folded, q);
        if (!fit) continue;
        count++;
        if (best === null || (fit === 'phrase' && !phrase)) { best = messages[i]!; phrase = fit === 'phrase'; }
      }
      if (!best) continue;
      const { sessionId, account, title, cwd, branch, active } = f;
      out.push({ sessionId, ...(account ? { account } : {}), title, cwd, branch, ...(active ? { active } : {}), who: best.who, at: best.at, ...saidSnippet(best.text, q), more: count - 1 });
      if (out.length === SAID_LIMIT) break;
    }
    return out;
  }

  private upToDate(f: SaidFile): boolean {
    return this.kept.get(f.path)?.mtimeMs === f.mtimeMs;
  }

  /** One transcript at a time, of whatever was asked about last. */
  private async readAll(): Promise<void> {
    for (let next = this.files.find((f) => !this.upToDate(f)); next; next = this.files.find((f) => !this.upToDate(f))) {
      this.kept.set(next.path, this.roomFor(next) ? await this.read(next) : nothingOf(next));
      this.trim();
    }
  }

  /** The conversations later than this one leave it some. */
  private roomFor(f: SaidFile): boolean {
    let chars = 0;
    for (const later of this.files) {
      if (later.path === f.path) break;
      chars += this.kept.get(later.path)?.chars ?? 0;
    }
    return chars < this.maxChars;
  }

  /** Past what is kept in memory the older conversations are let go, never the one just read for being the last to come. */
  private trim(): void {
    let chars = 0;
    for (const f of this.files) {
      const k = this.kept.get(f.path);
      if (!k) continue;
      if (chars >= this.maxChars) this.kept.set(f.path, nothingOf(k)); else chars += k.chars;
    }
  }

  private async read(f: SaidFile): Promise<Kept> {
    const before = this.kept.get(f.path);
    const out: Kept = { read: 0, mtimeMs: f.mtimeMs, messages: [], chars: 0 };
    let fh: FileHandle | null = null;
    try {
      fh = await openNoFollow(f.path);
      const { size } = await fh.stat();
      // Claude Code only adds to a transcript: one that got shorter is another one.
      if (before && size >= before.read) Object.assign(out, { read: before.read, messages: before.messages, chars: before.chars });
      let rest: Buffer[] = [];
      const buffer = Buffer.allocUnsafe(this.chunk);
      for (let pos = out.read; ;) {
        const { bytesRead } = await fh.read(buffer, 0, this.chunk, pos);
        if (bytesRead === 0) break;
        const chunk = buffer.subarray(0, bytesRead);
        let start = 0;
        for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
          const line = rest.length > 0 ? Buffer.concat([...rest, chunk.subarray(start, end)]) : chunk.subarray(start, end);
          rest = [];
          for (const m of messagesIn(line)) { out.messages.push(m); out.chars += m.text.length; }
          start = end + 1;
          out.read = pos + start;
        }
        if (start < bytesRead) rest.push(Buffer.from(chunk.subarray(start)));
        pos += bytesRead;
      }
    } catch { /* gone, or not readable: what was read of it stays */ } finally {
      await fh?.close().catch(() => undefined);
    }
    return out;
  }
}

/** One index a project: two windows searching at once keep what each has read. */
export class SaidIndexes {
  private readonly by = new Map<string, SaidIndex>();

  of(project: string): SaidIndex {
    let index = this.by.get(project);
    if (!index) this.by.set(project, index = new SaidIndex());
    return index;
  }
}
