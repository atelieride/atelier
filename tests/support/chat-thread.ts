// The thread that reads the chat's transcripts, in the test's own: the real reader, with what it was asked.
import { ChatReads, replyTo, type ChatMessage, type ChatReply } from '../../src/main/chat/reads';
import type { ChatWorker } from '../../src/main/chat/hub';

export class InThread implements ChatWorker {
  readonly reads = new ChatReads(Date.now);
  readonly asked: ChatMessage[] = [];
  private readonly cbs = new Map<string, ((x: unknown) => void)[]>();
  busy = 0; dead = false;
  /** It takes what it is asked, and never answers. */
  stuck = false;
  postMessage(m: ChatMessage): void {
    if (this.dead) return;
    this.asked.push(m);
    if (this.stuck) return;
    this.busy++;
    void replyTo(this.reads, m).then((r: ChatReply) => { this.busy--; if (!this.dead) this.say('message', structuredClone(r)); });
  }
  on(ev: string, cb: (x: unknown) => void): void { this.cbs.set(ev, [...(this.cbs.get(ev) ?? []), cb]); }
  say(ev: string, x?: unknown): void { for (const cb of this.cbs.get(ev) ?? []) cb(x); }
  terminate(): Promise<number> { this.dead = true; return Promise.resolve(0); }
  /** It dies by itself. */
  die(): void { this.dead = true; this.say('error', new Error('out of memory')); this.say('exit', 1); }
  count(ask: ChatMessage['ask']): number { return this.asked.filter((m) => m.ask === ask).length; }
}
