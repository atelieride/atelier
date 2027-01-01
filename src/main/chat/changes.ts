// Which of the prompts far from the end changed files: said by what was done after each, as the line at the end of a turn
// says it. Looked for a little at a time, the latest prompt first, and in each only up to a change that is sure to stay one.
import type { FileHandle } from 'node:fs/promises';
import { didOf, type Changed } from '@shared/chat/did';
import { stripOf } from '@shared/chat/strip';
import { Tally } from '@shared/chat/tally';
import { noCounts, type Counts } from '@shared/recap/counts';
import type { Aside, Job } from './aside';

/** A prompt, and where in the file what was done after it is: in one piece, unless the person went back over some of it. */
export interface Far { id: string; at: number | null; pieces: { from: number; to: number }[] }

export class Changes {
  /** Those found so far. */
  readonly found = new Set<string>();
  /** How many of them, from the first one on, nobody has looked at. */
  private left: number;
  /** What is left to read of the one being looked at. */
  private now: { counts: Counts; jobs: Job[] } | null = null;

  constructor(private readonly prompts: readonly Far[], private readonly o: { round: number; root: string }, private readonly aside: Aside) { this.left = prompts.length; }

  get more(): boolean { return this.left > 0; }

  /** Reads on; `fh`: the conversation's transcript, at `path`. Those found with it. */
  async read(fh: FileHandle, path: string): Promise<string[]> {
    const found: string[] = [];
    for (let left = this.o.round; left > 0 && this.left > 0;) {
      const { id, pieces } = this.prompts[this.left - 1]!, { counts, jobs } = this.now ??= this.start(pieces), job = jobs[0];
      if (job) {
        const { read, more } = await this.aside.on(job, fh, path, left);
        left -= read;
        if (!more) jobs.shift();
        if (!job.enough!() && jobs.length > 0) continue;
      }
      if (this.shows(counts)) found.push(...this.add(id));
      this.now = null;
      this.left--;
    }
    return found;
  }

  /** Files somebody saw change while a command ran: of the prompt at work then, however little of it is told by its lines. */
  saw(changed: Iterable<Changed>): string[] {
    return [...changed].flatMap((c) => {
      const prompt = this.prompts.findLast((p) => (p.at ?? Infinity) <= c.at);
      return prompt && this.shows(noCounts(), [c]) ? this.add(prompt.id) : [];
    });
  }

  private start(pieces: Far['pieces']): { counts: Counts; jobs: Job[] } {
    const counts = noCounts(), jobs: Job[] = [];
    // An edit of Claude's own stays one; of what a command changed, a later one may bring a doubt.
    const enough = () => counts.files.size > 0 && this.shows({ ...counts, files: new Map([...counts.files].filter(([, f]) => !f.by)) });
    const work = (agent: string | null, from: number | null) => ({ agent, from, tally: new Tally(counts, (other, at) => { jobs.push({ work: work(other, at), pos: 0, to: 0, enough }); }), read: () => {} });
    const own = work(null, null);
    for (const { from, to } of pieces) jobs.push({ work: own, pos: from, to, enough });
    return { counts, jobs };
  }

  private shows(counts: Counts, seen: readonly Changed[] = []): boolean {
    return stripOf({ end: { at: null, ms: null, how: 'done' }, did: didOf(counts, new Map(seen.map((c) => [c.path, c])), this.o.root) ?? undefined }) !== null;
  }
  private add(id: string): string[] { if (this.found.has(id)) return []; this.found.add(id); return [id]; }
}
