// The conversations of a project's history that are read with no terminal, and with no Claude started: one for each window,
// by a name of its own that is no terminal's. What is asked of a conversation is asked of these by that name; what is done
// in a terminal finds none.
import type { PastRead } from '@shared/api';
import { HISTORY_ACTIVE_MS } from '@shared/history';
import type { WrittenConversation } from '../claude-history';
import type { ChatTerminal } from './last';

export interface PastDeps {
  on(): boolean;
  /** A conversation of the project's: where it ran and its transcript, by what the history itself looks through. */
  find(project: string, sessionId: string, account?: string): Promise<Pick<WrittenConversation, 'cwd' | 'branch' | 'at' | 'active' | 'path' | 'mtimeMs'> | null>;
}

export type PastConversation = ChatTerminal & { path: string };

export class PastConversations {
  readonly #all = new Map<number, PastConversation>();
  /** What each window asked for last, until it is found. */
  readonly #asked = new Map<number, object>();

  constructor(private readonly d: PastDeps) {}

  /** That window reads it from now on, in the place of the one before. Null: the project has no such conversation. */
  async find(wcId: number, project: string, sessionId: string, account?: string): Promise<PastRead | null> {
    if (!this.d.on()) return null;
    const ask = {};
    this.#asked.set(wcId, ask);
    const its = await this.d.find(project, sessionId, account);
    if (this.#asked.get(wcId) !== ask) return null;
    this.#asked.delete(wcId);
    if (!its) return null;
    const id = `past:${wcId}:${sessionId}`, { cwd, branch, at, active } = its;
    this.#all.set(wcId, { id, projectRoot: project, cwd, path: its.path, session: { sessionId, cwd, updatedAt: its.mtimeMs } });
    return { id, cwd, branch, at, ...(active ? { active } : {}) };
  }

  /** That window, of that project, was given it. */
  is(wcId: number, project: string, id: string): boolean { const p = this.#all.get(wcId); return p?.id === id && p.projectRoot === project; }

  of(id: string): PastConversation | undefined { return this.all().find((p) => p.id === id); }
  all(): PastConversation[] { return [...this.#all.values()]; }

  /** Until when nobody was at work on one of them, for sure: another program may have it open, and write in it. */
  rests(id: string): number | null {
    const its = this.of(id), since = Date.now() - HISTORY_ACTIVE_MS;
    return its?.session && its.session.updatedAt <= since ? since : null;
  }

  /** Its window has gone, or shows another page. */
  gone(wcId: number): void { this.#asked.delete(wcId); this.#all.delete(wcId); }
  clear(): void { this.#asked.clear(); this.#all.clear(); }
}
