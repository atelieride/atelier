// What the turns of a page did that its lines don't tell: the work of the agents they sent, each in a transcript of its
// own next to the conversation's, and the lines of a turn too long for one page. It is read after the pages, a little at a
// time, and only for the files it changed and the tests it ran.
import type { FileHandle } from 'node:fs/promises';
import type { ChatModel, Elsewhere } from '@shared/chat/model';
import { join } from '../cpath';
import { openNoFollow } from '../transcript-lines';
import { linesOn, parsed, timeOf, type Line } from './lines';

/** Lines of the conversation read on a page: where they begin, and where the turn they begin in the middle of does. */
export interface AsidePage { model: ChatModel; from: number; cut: { pos: number } | null }

/** Some of the work, and how far it was read. `to`: up to where, of the conversation's own lines. `enough`: the rest of it adds nothing. */
export interface Job { work: Elsewhere; pos: number; to: number; enough?(): boolean }

/** An agent that has written nothing for this long isn't at work any more. */
const QUIET_MS = 60 * 60_000;
const AGENT = /^[\w-]{1,64}$/;

export class Aside {
  private jobs: Job[] = [];
  /** When each agent was written to again: what it did since is of whom wrote. */
  private readonly again = new Map<string, number[]>();

  /** `round`: how many bytes at a time, about: whoever asks something of the conversation waits that long. */
  constructor(private readonly o: { chunk: number; round: number }) {}

  /** An agent was written to again, by a turn that may be on no page. */
  wrote(agent: string, at: number): void {
    const times = this.again.get(agent) ?? [];
    if (!times.includes(at)) this.again.set(agent, [...times, at]);
  }

  /** Reads on; `fh`: the conversation's transcript, at `path`. true: there is more to read. */
  async read(fh: FileHandle, path: string, pages: readonly AsidePage[]): Promise<boolean> {
    const done = new Set<Job>();
    for (let left = this.o.round; ;) {
      this.gather(pages);
      // The latest work first: it is what one is looking at.
      const job = this.jobs.findLast((j) => !done.has(j));
      if (!job) return false;
      if (left <= 0) return true;
      const { read, more, over } = await this.on(job, fh, path, left);
      left -= read;
      if (job.pos > 0) job.work.read();
      if (!more) done.add(job);
      if (over) this.jobs = this.jobs.filter((j) => j !== job);
    }
  }

  /** Reads on in one piece of it, `left` bytes or so. `over`: there is nothing more to come of it. */
  on(job: Job, fh: FileHandle, path: string, left: number): Promise<{ read: number; more: boolean; over: boolean }> {
    return job.work.agent === null ? this.lines(job, fh, left) : this.agent(job, job.work.agent, path, left);
  }

  private gather(pages: readonly AsidePage[]): void {
    for (const { model, from, cut } of pages) {
      for (const work of model.takeElsewhere()) {
        if (work.agent !== null && work.from !== null) this.wrote(work.agent, work.from);
        this.jobs.push({ work, pos: work.agent === null ? cut!.pos : 0, to: from });
      }
    }
  }

  /** The lines of the conversation from where the turn begins up to its page. */
  private async lines(job: Job, fh: FileHandle, left: number): Promise<{ read: number; more: boolean; over: boolean }> {
    const from = job.pos;
    for await (const { lines, next } of linesOn(fh, job.pos, job.to, this.o.chunk)) {
      for (const l of lines) { this.push(job.work, l); if (job.enough?.()) return { read: next - from, more: false, over: true }; }
      job.pos = next;
      if (next - from >= left) break;
    }
    const over = job.pos >= job.to;
    if (over) job.work.end?.();
    return { read: job.pos - from, more: !over, over };
  }

  private async agent(job: Job, agent: string, path: string, left: number): Promise<{ read: number; more: boolean; over: boolean }> {
    const { pos: from, work } = job;
    if (!AGENT.test(agent)) return { read: 0, more: false, over: true };
    const until = Math.min(...(this.again.get(agent) ?? []).filter((t) => t > (work.from ?? -Infinity)), Infinity);
    let file: FileHandle;
    // Not there yet.
    try { file = await openNoFollow(join(path.slice(0, -'.jsonl'.length), 'subagents', `agent-${agent}.jsonl`)); } catch { return { read: 0, more: false, over: false }; }
    try {
      const { size, mtimeMs } = await file.stat();
      for await (const { lines, next } of linesOn(file, job.pos, size, this.o.chunk)) {
        job.pos = next;
        for (const l of lines) if (!this.push(work, l, until) || job.enough?.()) return { read: next - from, more: false, over: true };
        if (next - from >= left) return { read: next - from, more: true, over: false };
      }
      return { read: job.pos - from, more: false, over: Date.now() - mtimeMs > QUIET_MS };
    } finally { await file.close(); }
  }

  /** false: what comes from here on isn't of this work. */
  private push({ agent, from, tally }: Elsewhere, { bytes }: Line, until = Infinity): boolean {
    // Most of it is what tools gave back, and of little of it the result matters.
    const of = /"tool_use_id":"([\w-]+)"/.exec(bytes.toString('latin1', 0, 1000))?.[1];
    if (of !== undefined && !tally.waitsFor(of)) return true;
    const value = parsed(bytes), at = timeOf(value);
    if (at !== null && at >= until) return false;
    // An agent's lines all say they are beside a conversation; one that says so in the conversation's own isn't of its turns.
    if (agent === null && (value as { isSidechain?: unknown } | undefined)?.isSidechain === true) return true;
    if (at === null || from === null || at >= from) tally.push(value);
    return true;
  }
}
