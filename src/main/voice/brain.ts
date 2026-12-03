import { spawn as nodeSpawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { tmpdir } from 'node:os';
import { controlLine } from '@shared/context-usage';
import { currentPlatform } from '@shared/platform';
import { eventTurn } from '@shared/voice/prompt';
import { ReplyParser, type Header } from '@shared/voice/reply';
import { polishEnv } from '../dictation/polish';
import { childOptions, signalTree } from '../proc-tree';

// The voice's brain: one long-lived `claude -p` (the argv it is handed: stream-json in and out, no tools, settings or
// saved session) that stays warm between turns, on the session's own account. It is given one message at a time and
// answers each with a one-line JSON header, then at most a short spoken line (`ReplyParser` reads it as it streams).
// This module only runs the process and orders its turns: what a header means and what is said is the caller's.

const LINE_MAX = 1024 * 1024;
const STDERR_MAX = 4096;
const KILL_GRACE_MS = 2_000;
const TURN_TIMEOUT_MS = 20_000;

export type TurnKind = 'user' | 'event';
export type TurnCallbacks = { onHeader(h: Header): void; onSpeech(s: string): void };
export type TurnResult = { header: Header; speech: string; inputTokens: number };

type Turn = {
  kind: TurnKind;
  text: string;
  cb: TurnCallbacks;
  resolve: (r: TurnResult) => void;
  reject: (e: Error) => void;
  parser: ReplyParser;
  headerSent: boolean;
  interrupted: boolean;
};

export class Brain {
  private child: ChildProcessWithoutNullStreams | undefined;
  private current: Turn | undefined;
  private readonly waiting: Turn[] = [];
  private readonly exits = new Set<(code: number | null) => void>();
  private pending = '';
  private stderr = '';
  private latestTokens = 0;
  private interrupts = 0;
  private gone = false;
  private started = false;
  private turnTimer: ReturnType<typeof setTimeout> | undefined;
  private killTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly o: {
    claudeBin: string; args: string[]; configDir?: string; log: (m: string) => void; spawnFn?: typeof nodeSpawn;
    /** How long a turn may go without its result before the brain gives up and closes (default 20 s). */
    turnTimeoutMs?: number;
  }) {}

  /**
   * Starts the process and gives it the first message, then a warm-up turn: the brain answers both with a header that
   * says nothing is to be spoken, so the first real turn finds the prompt already cached.
   */
  async start(first: string): Promise<void> {
    if (this.started) throw new Error("The voice's brain was already started");
    this.started = true;
    this.spawnChild();
    const quiet = { onHeader: () => {}, onSpeech: () => {} };
    await this.enqueue('event', first, quiet);
    const warm = await this.enqueue('event', eventTurn({ lines: ['The session is ready; nothing has happened yet.'], state: 'idle' }), quiet);
    if (!('speak' in warm.header) || warm.header.speak) this.o.log('the warm-up turn did not answer {"speak":false}');
  }

  /**
   * One turn: the message goes to Claude once the turns before it are done. `onHeader` fires once, as soon as the
   * header is known (for a reply with no newline, when the reply ends), always before the turn resolves; the resolved
   * header is the final one. A user turn runs right after the turn in flight, ahead of the events waiting (several user
   * turns keep their order), and interrupts that turn when it is an event. A turn the process's exit finds in flight or
   * waiting rejects; so does one with no result in `turnTimeoutMs`, which also closes the brain. Before `start()` a turn
   * rejects at once.
   */
  turn(kind: TurnKind, text: string, cb: TurnCallbacks): Promise<TurnResult> {
    if (!this.started) return Promise.reject(new Error("The voice's brain is not started"));
    return this.enqueue(kind, text, cb);
  }

  private enqueue(kind: TurnKind, text: string, cb: TurnCallbacks): Promise<TurnResult> {
    if (this.gone) return Promise.reject(this.stopped());
    return new Promise<TurnResult>((resolve, reject) => {
      const t: Turn = { kind, text, cb, resolve, reject, parser: new ReplyParser(kind), headerSent: false, interrupted: false };
      if (kind === 'user') {
        const firstEvent = this.waiting.findIndex((w) => w.kind === 'event');
        this.waiting.splice(firstEvent < 0 ? this.waiting.length : firstEvent, 0, t);
        this.interruptEvent();
      } else {
        this.waiting.push(t);
      }
      this.pump();
    });
  }

  /**
   * The event turn in flight, if any, is told to stop and its speech is dropped from then on. Its promise resolves
   * (not rejects) once Claude ends it, with the header read so far and no speech: the caller asked for the stop, so
   * it is not an error.
   */
  interruptEvent(): void {
    const t = this.current;
    if (!t || t.kind !== 'event' || t.interrupted || this.gone) return;
    t.interrupted = true;
    this.write(controlLine(`interrupt-${++this.interrupts}`, 'interrupt'));
  }

  /** The context size of the latest finished turn: its input, cache-read and cache-creation tokens. */
  inputTokens(): number { return this.latestTokens; }

  close(): void { this.shutdown(); }

  private shutdown(detail?: string): void {
    const c = this.child;
    if (!c || this.gone) return;
    try { c.stdin.end(); } catch { /* already gone */ }
    signalTree(c, 'SIGTERM');
    // A moment later the whole group gets SIGKILL, unless the process already left (its exit clears this timer).
    const win = currentPlatform() === 'win32';
    this.killTimer = setTimeout(() => { if (!win) signalTree(c, 'SIGKILL'); }, KILL_GRACE_MS);
    this.killTimer.unref?.();
    this.finish(null, detail);
  }

  onExit(cb: (code: number | null) => void): () => void {
    this.exits.add(cb);
    return () => { this.exits.delete(cb); };
  }

  private spawnChild(): void {
    const env = { ...polishEnv(this.o.claudeBin, process.env, this.o.configDir), CLAUDE_CODE_ENTRYPOINT: 'atelier-voice' };
    const spawnFn = this.o.spawnFn ?? nodeSpawn;
    const child = spawnFn(this.o.claudeBin, this.o.args, { cwd: tmpdir(), env, ...childOptions(), stdio: ['pipe', 'pipe', 'pipe'] }) as ChildProcessWithoutNullStreams;
    this.child = child;
    child.stdin.on('error', () => { /* claude exited before reading it all: its exit tells */ });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (s: string) => this.read(s));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (s: string) => { if (this.stderr.length < STDERR_MAX) this.stderr += s; });
    child.on('error', (err) => { this.o.log(`the brain failed to start: ${err.message}`); this.finish(null, err.message); });
    child.on('close', (code) => {
      if (this.killTimer) clearTimeout(this.killTimer);
      this.finish(code);
    });
  }

  private write(line: string): void {
    const c = this.child;
    if (c && !this.gone && c.stdin.writable) c.stdin.write(line);
  }

  private pump(): void {
    if (this.current || this.gone) return;
    const t = this.waiting.shift();
    if (!t) return;
    this.current = t;
    this.turnTimer = setTimeout(() => {
      this.o.log('the brain did not answer in time');
      this.shutdown('it did not answer in time');
    }, this.o.turnTimeoutMs ?? TURN_TIMEOUT_MS);
    this.turnTimer.unref?.();
    this.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: t.text } })}\n`);
  }

  private read(s: string): void {
    this.pending += s;
    let nl: number;
    while ((nl = this.pending.indexOf('\n')) >= 0) {
      const line = this.pending.slice(0, nl);
      this.pending = this.pending.slice(nl + 1);
      if (line) this.take(line);
    }
    if (this.pending.length > LINE_MAX) {
      this.o.log('the brain wrote a line that is too long');
      this.pending = '';
      this.shutdown('it wrote a line that is too long');
    }
  }

  private take(line: string): void {
    let m: { type?: unknown; event?: { type?: unknown; delta?: { type?: unknown; text?: unknown } }; subtype?: unknown; is_error?: unknown; usage?: Record<string, unknown>; result?: unknown };
    try { m = JSON.parse(line); } catch { return; }
    const t = this.current;
    if (!t) return;
    if (m.type === 'stream_event') {
      const d = m.event?.type === 'content_block_delta' ? m.event.delta : undefined;
      if (d?.type !== 'text_delta' || typeof d.text !== 'string' || t.interrupted) return;
      const r = t.parser.push(d.text);
      if (r.header) { t.headerSent = true; this.guard(() => t.cb.onHeader(r.header!)); }
      if (r.speech) this.guard(() => t.cb.onSpeech(r.speech!));
    } else if (m.type === 'result') {
      this.current = undefined;
      clearTimeout(this.turnTimer);
      const used = tokenCount(m.usage?.input_tokens) + tokenCount(m.usage?.cache_read_input_tokens) + tokenCount(m.usage?.cache_creation_input_tokens);
      // A turn cut short reports no usage: the last whole turn's size stays.
      if (!t.interrupted) this.latestTokens = used;
      if (m.is_error === true && !t.interrupted) {
        t.reject(new Error(typeof m.result === 'string' && m.result ? `The voice's brain failed: ${m.result.slice(0, 200)}` : "The voice's brain failed"));
      } else {
        const end = t.parser.end();
        if (!t.headerSent && !t.interrupted) { t.headerSent = true; this.guard(() => t.cb.onHeader(end.header)); }
        t.resolve({ header: end.header, speech: t.interrupted ? '' : end.speech, inputTokens: used });
      }
      this.pump();
    }
  }

  /** A callback of the caller's that throws is logged: it never stops the turn or the reading of the next line. */
  private guard(fn: () => void): void {
    try { fn(); } catch (err) { this.o.log(`a callback threw: ${err instanceof Error ? err.message : String(err)}`); }
  }

  private stopped(detail?: string): Error {
    return new Error(`The voice's brain stopped${detail ? `: ${detail}` : ''}`);
  }

  /** The process is gone: every turn in flight or waiting rejects, once, and the exit listeners hear of it. */
  private finish(code: number | null, detail?: string): void {
    if (this.gone) return;
    this.gone = true;
    clearTimeout(this.turnTimer);
    const why = detail ?? (this.stderr.split('\n').map((l) => l.trim()).find((l) => l && !/^warning\b/i.test(l))?.slice(0, 200));
    const turns = [...(this.current ? [this.current] : []), ...this.waiting.splice(0)];
    this.current = undefined;
    for (const t of turns) t.reject(this.stopped(why));
    for (const cb of [...this.exits]) this.guard(() => cb(code));
  }
}

const tokenCount = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
