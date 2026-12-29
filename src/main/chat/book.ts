// Which bridge each terminal's Claude was started with, for after Atelier restarts: its plugin's folder, why it goes
// without the live words, and what its bridge shows to be known again (a hash of it). ATELIER_HOME/chat/bridges.json, 0600
// in a 0700 folder, written atomically.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
  readonly #terminals: Map<string, Started>;
  /** What an earlier Atelier wrote can't be read. */
  #lost = false;

  constructor(home: string) {
    this.#dir = join(home, 'chat');
    this.#file = join(this.#dir, 'bridges.json');
    this.#terminals = new Map(Object.entries(this.#read()));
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
    return this.#lost ? null : new Set([...this.#terminals.values()].flatMap((s) => s.dir ?? []));
  }

  #read(): Record<string, Started> {
    let text: string;
    try { text = readFileSync(this.#file, 'utf8'); } catch (e) { this.#lost = (e as NodeJS.ErrnoException).code !== 'ENOENT'; return {}; }
    try { return fileSchema.parse(JSON.parse(text)).terminals; } catch { this.#lost = true; return {}; }
  }

  #write(): void {
    // A disk with no room: known here, and written with the next change.
    try {
      ensureDir(this.#dir, 0o700);
      writeFileAtomic(this.#file, `${JSON.stringify({ v: 1, terminals: Object.fromEntries(this.#terminals) })}\n`, 0o600);
    } catch { /* as before */ }
  }
}
