import { spawn, type ChildProcess } from 'node:child_process';
import { childOptions, signalTree } from '../proc-tree';
import { encodeCommand, parseEvent, type SpeechCommand, type SpeechErrorCode, type SpeechEvent } from '@shared/speech/protocol';

// The native speech helper (atelier-speech) kept as one child process: JSON lines over its stdin and stdout, no network.
// It starts when the first command is sent and stops after `idleMs` without a capture or a pending question (null =
// it stays). If it dies, a capture in progress ends with an `error internal` event, questions in flight are answered
// as failures, and the next command starts a new one. One told to quit is no longer heard.

const LINE_CAP = 64 * 1024;
/** The helper's stderr logged per capture: it stays loaded across many, and each start's diagnostics are logged. */
const STDERR_CAP = 8 * 1024;
const KILL_AFTER_MS = 2000;
/**
 * Commands that only end, quiet or adjust what a running helper does: with none running they have nothing to act on,
 * and starting one just to hear them would leave a fresh helper idling (a stop after a crash, say).
 */
const NO_SPAWN: ReadonlySet<SpeechCommand['t']> = new Set(['cancel', 'stop', 'stopPlayback', 'playEnd', 'mute', 'unmute', 'context']);

type Listener = (e: SpeechEvent) => void;
interface Waiter<T> { locale: string; resolve: (v: T) => void; onProgress?: (p: number) => void; onError?: (text: string) => void }

export class SpeechHelper {
  private proc: ChildProcess | null = null;
  private readonly listeners = new Set<Listener>();
  private isCapturing = false;
  /** The stderr logged since the helper started or the last capture started: up to `STDERR_CAP`. */
  private errBytes = 0;
  private leases = 0;
  private idle: NodeJS.Timeout | null = null;
  private readonly preparing: Waiter<'ready' | SpeechErrorCode>[] = [];
  private readonly asking: Waiter<'installed' | 'supported' | 'unsupported'>[] = [];
  private readonly installing: Waiter<boolean>[] = [];

  constructor(private readonly o: {
    bin: string;
    idleMs: () => number | null;
    log: (m: string) => void;
    spawnFn?: typeof spawn;
  }) {}

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /**
   * Sends one command, starting the helper if it is not running; the process reads it once it is up. A command that only
   * ends, quiets or adjusts what a running helper does (cancel, stop, stopPlayback, playEnd, mute, unmute, context) has
   * nothing to act on in a helper that isn't running, and starts none.
   */
  send(c: SpeechCommand): void {
    if (!this.proc && NO_SPAWN.has(c.t)) return;
    const proc = this.proc ?? this.spawnProc();
    if (c.t === 'start') this.errBytes = 0;
    try { proc.stdin?.write(encodeCommand(c)); } catch (e) { this.o.log(`speech helper: write failed: ${String(e)}`); }
    this.touch();
  }

  /** Loads a language. Resolves with `ready`, or with the helper's error code (`internal` if it died). */
  prepare(locale: string, words: string[]): Promise<'ready' | SpeechErrorCode> {
    return new Promise((resolve) => {
      this.preparing.push({ locale, resolve });
      this.send({ t: 'prepare', locale, words });
    });
  }

  /** What the recognizer has for a language. A helper that dies before answering counts as `unsupported`. */
  assets(locale: string): Promise<'installed' | 'supported' | 'unsupported'> {
    return new Promise((resolve) => {
      this.asking.push({ locale, resolve });
      this.send({ t: 'assets', locale });
    });
  }

  /**
   * Asks the system to install a language's model. True once installed; false on an error (`onError` gets its message
   * first) or if the helper died.
   */
  installAssets(locale: string, onProgress: (p: number) => void, onError?: (text: string) => void): Promise<boolean> {
    return new Promise((resolve) => {
      this.installing.push({ locale, resolve, onProgress, onError });
      this.send({ t: 'installAssets', locale });
    });
  }

  /**
   * Keeps the helper running for something that uses it now (voice mode): while any lease is held, `quit` and the idle
   * timer leave it alone. The returned function releases the lease (once); the idle timer starts again with the last one.
   */
  lease(): () => void {
    this.leases++;
    this.clearIdle();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.leases--;
      this.touch();
    };
  }

  /** Whether a lease is held. */
  leased(): boolean { return this.leases > 0; }

  /** True between `listening` and `stopped` or an error. */
  capturing(): boolean { return this.isCapturing; }

  /** Whether the helper's process is up (one told to quit no longer counts). */
  running(): boolean { return this.proc !== null; }

  /**
   * Quits the helper unless something still uses it: a lease, or a language load, a question or an install waiting for
   * its answer (those keep it until the idle timer finds it unused).
   */
  quitIfUnused(): void {
    if (this.leases > 0 || this.preparing.length || this.asking.length || this.installing.length) return;
    this.quit();
  }

  /**
   * Asks the helper to quit (nothing while a lease is held); its whole process group is killed 2 s later if it is still there. From now on it is not
   * heard: what it still says (a microphone that opened late, a stop's last words) is dropped, its capture no longer
   * counts, and a quit asked for is no failure (no error event).
   */
  quit(): void {
    const proc = this.proc;
    if (!proc || this.leases > 0) return;
    this.clearIdle();
    try { proc.stdin?.write(encodeCommand({ t: 'quit' })); } catch { /* already gone */ }
    const timer = setTimeout(() => { if (proc.exitCode === null && proc.signalCode === null) signalTree(proc, 'SIGKILL'); }, KILL_AFTER_MS);
    timer.unref();
    proc.once('exit', () => clearTimeout(timer));
    this.isCapturing = false;
    // The next command starts a new helper rather than writing to one that is leaving.
    this.gone(proc);
  }

  /**
   * Ends a helper that stopped answering (a start that never listens, a voice that never finishes playing): its whole
   * process group is killed at once, even under a lease, and whoever holds the lease hears an `error internal` as for
   * any death. The next command starts a new one.
   */
  kill(): void {
    const proc = this.proc;
    if (!proc) return;
    this.o.log('speech helper: it stopped answering and was killed');
    try { signalTree(proc, 'SIGKILL'); } catch { /* already gone */ }
    this.gone(proc);
  }

  private spawnProc(): ChildProcess {
    const spawnFn = this.o.spawnFn ?? spawn;
    const proc = spawnFn(this.o.bin, [], { stdio: ['pipe', 'pipe', 'pipe'], ...childOptions() });
    this.proc = proc;
    let out = '';
    let dropping = false;
    proc.stdout?.setEncoding('utf8');
    proc.stdout?.on('data', (chunk: string) => {
      out += chunk;
      for (let i = out.indexOf('\n'); i >= 0; i = out.indexOf('\n')) {
        // A helper told to quit, or replaced, is no longer heard (a listener may have quit it within this chunk).
        if (this.proc !== proc) return;
        const line = out.slice(0, i);
        out = out.slice(i + 1);
        if (dropping) dropping = false;
        else this.line(line);
      }
      if (out.length > LINE_CAP) { this.o.log('speech helper: a line over 64 KB was dropped'); out = ''; dropping = true; }
    });
    this.errBytes = 0;
    proc.stderr?.setEncoding('utf8');
    proc.stderr?.on('data', (chunk: string) => {
      if (this.errBytes >= STDERR_CAP) return;
      const part = chunk.slice(0, STDERR_CAP - this.errBytes);
      this.errBytes += part.length;
      this.o.log(`speech helper stderr: ${part.trimEnd()}`);
    });
    proc.stdin?.on('error', () => { /* the helper is gone: its exit is handled below */ });
    proc.on('error', (e) => { this.o.log(`speech helper: ${e.message}`); this.gone(proc); });
    proc.on('exit', () => this.gone(proc));
    return proc;
  }

  private line(line: string): void {
    if (!line.trim()) return;
    const e = parseEvent(line);
    if (!e) { this.o.log(`speech helper: dropped a line that is not an event: ${line.slice(0, 200)}`); return; }
    this.handle(e);
    this.tell(e);
    this.touch();
  }

  /** Every listener hears the event; one that throws is logged and skipped, and the others still hear it. */
  private tell(e: SpeechEvent): void {
    for (const l of [...this.listeners]) {
      try { l(e); } catch (err) { this.o.log(`speech helper: a listener failed on ${e.t}: ${err instanceof Error ? err.message : String(err)}`); }
    }
  }

  private handle(e: SpeechEvent): void {
    switch (e.t) {
      case 'listening': this.isCapturing = true; break;
      case 'stopped': this.isCapturing = false; break;
      case 'ready': this.take(this.preparing, e.locale)?.resolve('ready'); break;
      case 'assets':
        // Progress goes to every install of the language: the helper starts one and lets later ones share it.
        if (e.state === 'installing') {
          for (const w of this.installing) if (w.locale === e.locale) w.onProgress?.(e.progress ?? 0);
          break;
        }
        this.take(this.asking, e.locale)?.resolve(e.state);
        // Installed is true for every install of the language, whichever command prompted the event (a model that
        // was already there is answered with this event alone). `supported` and `unsupported` only answer a question.
        if (e.state === 'installed') for (const w of this.takeAll(this.installing, e.locale)) w.resolve(true);
        break;
      case 'error':
        // An error naming a language answers that language's oldest prepare, else its installs.
        if (e.locale !== undefined) {
          const prepare = this.take(this.preparing, e.locale);
          if (prepare) prepare.resolve(e.code);
          else for (const w of this.takeAll(this.installing, e.locale)) { w.onError?.(e.text); w.resolve(false); }
          if (e.code === 'mic-lost') this.isCapturing = false;
          break;
        }
        switch (e.code) {
          // Capture errors: a refused start, or no microphone permission. Nothing waiting is theirs, and the capture
          // (if any) goes on.
          case 'busy': case 'mic-denied': break;
          // The capture is closed.
          case 'mic-lost':
            this.o.log(`speech helper: mic-lost: ${e.text}`);
            this.isCapturing = false;
            break;
          // Any other failure, with no language named. While a capture runs it is the capture's, which it ends: a
          // prepare refused meanwhile and an install's failures name their language, so what waits is left to its own
          // answer. Otherwise it answers the oldest prepare, else the oldest install.
          default:
            if (this.isCapturing) this.isCapturing = false;
            else if (this.preparing.length) this.preparing.shift()?.resolve(e.code);
            else if (this.installing.length) { const w = this.installing.shift(); w?.onError?.(e.text); w?.resolve(false); }
        }
        break;
      default: break;
    }
  }

  private take<T>(list: Waiter<T>[], locale: string): Waiter<T> | undefined {
    const i = list.findIndex((w) => w.locale === locale);
    return i < 0 ? undefined : list.splice(i, 1)[0];
  }

  private takeAll<T>(list: Waiter<T>[], locale: string): Waiter<T>[] {
    const out = list.filter((w) => w.locale === locale);
    for (const w of out) list.splice(list.indexOf(w), 1);
    return out;
  }

  private gone(proc: ChildProcess): void {
    if (this.proc !== proc) return;
    this.proc = null;
    this.clearIdle();
    for (const w of this.preparing.splice(0)) w.resolve('internal');
    for (const w of this.asking.splice(0)) w.resolve('unsupported');
    for (const w of this.installing.splice(0)) w.resolve(false);
    // Under a lease (voice mode) the helper's death is told even before the microphone was listening: the user of
    // the lease is waiting on it.
    if (this.isCapturing || this.leases > 0) {
      this.isCapturing = false;
      this.tell({ t: 'error', code: 'internal', text: 'The speech helper stopped.' });
    }
  }

  private clearIdle(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = null;
  }

  /** Re-arms the idle timer: the helper quits once nothing has happened for idleMs and nothing is being asked. */
  private touch(): void {
    this.clearIdle();
    const ms = this.o.idleMs();
    if (!this.proc || ms === null || this.leases > 0) return;
    this.idle = setTimeout(() => {
      this.idle = null;
      if (this.isCapturing || this.preparing.length || this.asking.length || this.installing.length) this.touch();
      else this.quit();
    }, ms);
    this.idle.unref();
  }
}
