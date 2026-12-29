// Which bridge each terminal's Claude was started with, for after Atelier restarts: its plugin's folder, why it goes
// without the live words, and what its bridge shows to be known again (a hash of it). ATELIER_HOME/chat/bridges.json, 0600
// in a 0700 folder, written atomically and in the background: it changes as sessions start, and a disk takes its time.
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync } from 'node:fs';
import { chmod, mkdir, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathStyle } from '@shared/platform';
import { z } from 'zod';
import { ensureDir, writeFileAtomic } from '../../daemon/fsutil';

/** Claude Code is too old, or of an unknown version; its organization keeps plugins out; it wouldn't start with it. */
export type Without = 'old' | 'managed' | 'failed';
export interface Started {
  /** The folder it was started with; null: none. */
  dir: string | null;
  /** Why it goes without the live words; null when it has them. */
  why: Without | null;
  /** SHA-256, in hex, of what its bridge shows when it comes back. */
  secret?: string;
}

const fileSchema = z.object({
  v: z.literal(1),
  terminals: z.record(z.string().min(1).max(64), z.object({
    dir: z.string().max(4096).nullable(), why: z.enum(['old', 'managed', 'failed']).nullable(), secret: z.string().regex(/^[0-9a-f]{64}$/).optional()
  }).strict())
}).strict();

export class BridgeBook {
  readonly #dir: string;
  readonly #file: string;
  /** Null: not read yet. */
  #known: Map<string, Started> | null = null;
  /** What an earlier Atelier wrote can't be read. */
  #lost = false;
  /** Something changed since it was last written; and the writing under way. */
  #due = false;
  #writing: Promise<void> | null = null;
  #over = false;

  /** `put`: what writes it, for tests. */
  constructor(home: string, private readonly put: (file: string, text: string) => Promise<void> = (file, text) => this.#put(file, text)) {
    this.#dir = join(home, 'chat');
    this.#file = join(this.#dir, 'bridges.json');
  }

  get(id: string): Started | undefined { return this.#terminals.get(id); }

  set(id: string, s: Started | null): void {
    if (JSON.stringify(s ?? undefined) === JSON.stringify(this.#terminals.get(id))) return;
    if (s) this.#terminals.set(id, s); else this.#terminals.delete(id);
    this.#write();
  }

  /** These are the terminals there are. */
  keep(ids: ReadonlySet<string>): void {
    const gone = [...this.#terminals.keys()].filter((id) => !ids.has(id));
    if (!gone.length) return;
    for (const id of gone) this.#terminals.delete(id);
    this.#write();
  }

  /** The folders something may run from; null when that isn't known. */
  dirs(): ReadonlySet<string> | null {
    const all = [...this.#terminals.values()];
    return this.#lost ? null : new Set(all.flatMap((s) => s.dir ?? []));
  }

  /** Once all that changed so far is written, or can't be. */
  saved(): Promise<void> { return this.#writing ?? Promise.resolve(); }

  /** Atelier quits, and waits for nothing: what isn't written yet is, now. */
  last(): void {
    this.#over = true;
    if (!this.#writing) return;
    try {
      ensureDir(this.#dir, 0o700);
      writeFileAtomic(this.#file, this.#text(), 0o600);
    } catch { /* as before */ }
  }

  get #terminals(): Map<string, Started> { return this.#known ??= new Map(Object.entries(this.#read())); }

  #text(): string { return `${JSON.stringify({ v: 1, terminals: Object.fromEntries(this.#terminals) })}\n`; }

  #read(): Record<string, Started> {
    let text: string;
    try { text = readFileSync(this.#file, 'utf8'); } catch (e) { this.#lost = (e as NodeJS.ErrnoException).code !== 'ENOENT'; return {}; }
    try { return fileSchema.parse(JSON.parse(text)).terminals; } catch { this.#lost = true; return {}; }
  }

  #write(): void {
    this.#due = true;
    this.#writing ??= this.#go();
  }

  async #go(): Promise<void> {
    // What changes in the same moment is written together.
    await null;
    while (this.#due) {
      this.#due = false;
      // A disk with no room: known here, and written with the next change.
      await this.put(this.#file, this.#text()).catch(() => {});
    }
    this.#writing = null;
  }

  /** Beside it first, and in its place once it is on the disk. */
  async #put(file: string, text: string): Promise<void> {
    await mkdir(this.#dir, { recursive: true, mode: 0o700 });
    await chmod(this.#dir, 0o700);
    const fresh = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      const f = await open(fresh, 'w', 0o600);
      try { await f.writeFile(text); await f.sync(); } finally { await f.close(); }
      // An antivirus on Windows holds what has just been written, for a moment.
      for (let left = pathStyle() === 'win32' ? 20 : 0; !this.#over; left--) {
        try { renameSync(fresh, file); return; } catch (e) { if (left === 0) throw e; }
        await new Promise((r) => { setTimeout(r, 50); });
      }
      await unlink(fresh);
    } catch (e) {
      await unlink(fresh).catch(() => {});
      throw e;
    }
  }
}
