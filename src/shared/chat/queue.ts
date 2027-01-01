// Claude Code's own line: what was written while it worked, and hasn't gone in yet. Its transcript tells it in rows of
// their own, one for each message that comes or goes, in their order. Pure.
import { pastedIn } from '../prompt-text';
import type { Span } from './spans';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A message in it. `id`: where its row begins in the file. `text`: null for a command, or what an agent or another session
 * says, of which nothing more is told.
 * `pasted`: where in it something was pasted. `gone`: it left, for Claude ('in') or for the box it was written in ('back');
 * 'never': Claude rests, and it didn't.
 */
export interface Queued { id: string; text: string | null; pasted?: Span[]; at: number | null; gone?: 'in' | 'back' | 'never' }

/** Claude Code puts there what others tell it as well. */
const OWN = /^\s*<(?:task-notification|cross-session-message|agent-message|teammate-message|channel)[\s>]/;
/** That something in the background is over: it waits until nothing else does. */
const ENDED = /^\s*<task-notification[\s>]/;

export class QueueReader {
  private line: Queued[] = [];
  /** Those that came or left since they were last asked for. */
  private news = new Map<Queued, Queued['gone']>();

  /** The lines of a transcript, in their order. `pos`: where one begins. */
  push(line: unknown, pos: number): void {
    if (!isObj(line)) return;
    if (line.type === 'attachment') this.became(line);
    if (line.type !== 'queue-operation') return;
    const { content } = line;
    if (content !== undefined && typeof content !== 'string') return;
    const { text, pasted } = content === undefined ? { text: null, pasted: [] } : pastedIn(content), is = (m: Queued) => m.text === text;
    switch (line.operation) {
      case 'enqueue': {
        const at = Date.parse(String(line.timestamp)), m: Queued = { id: String(pos), text, ...(pasted.length > 0 ? { pasted } : {}), at: Number.isFinite(at) ? at : null };
        this.line.push(m);
        this.news.set(m, undefined);
        return;
      }
      case 'dequeue': this.leaves(this.line.find((m) => m.text === null || !ENDED.test(m.text)) ?? this.line[0], 'in'); return;
      case 'remove': this.leaves(this.line.find(is), 'in'); return;
      case 'popAll': this.leaves(this.line.findLast(is), 'back');
    }
  }

  /**
   * What went in in the middle of a turn, as the conversation has it. Of what came without its words the row that leaves
   * has them, and can't say which it was: this one has the time it came at.
   */
  private became({ timestamp, attachment: a }: Obj): void {
    if (!isObj(a) || a.type !== 'queued_command') return;
    const at = Date.parse(String(timestamp));
    this.leaves(this.line.find((m) => m.text === null && m.at === at), 'in');
  }

  /** Claude rested at this time, all lines written until then read. */
  rested(at: number): void { for (const m of this.line.filter((x) => x.at === null || x.at <= at)) this.leaves(m, 'never'); }

  /** What left it since the last time, then all that is in line, first come first; null: nothing changed. */
  take(): Queued[] | null {
    const news = [...this.news].filter(([m]) => isTheirs(m));
    this.news.clear();
    if (news.length === 0) return null;
    return [...news.flatMap(([m, gone]) => (gone ? { ...m, gone } : [])), ...this.line.filter(isTheirs)];
  }

  private leaves(m: Queued | undefined, gone: Queued['gone']): void {
    if (!m) return;
    this.line.splice(this.line.indexOf(m), 1);
    this.news.set(m, gone);
  }
}

/** Whether a person wrote it. */
const isTheirs = (m: Queued): boolean => m.text === null || !OWN.test(m.text);
