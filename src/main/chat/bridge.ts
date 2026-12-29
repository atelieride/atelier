// The chat's own line to each Claude Code that has its bridge (plugin.ts), on a socket in Atelier's home. Whoever comes
// says first which terminal it is in, and is let in once that terminal's hooks tell the same session; coming back, it
// shows what it was given. What it says is taken as it is meant or not at all: it never makes Atelier do anything.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import type { FromBridge, Hello, ToBridge } from '@shared/chat/bridge';
import { LineDecoder } from '@shared/protocol';
import { z } from 'zod';
import { listenAt, notThere } from './sock';

export interface BridgeDeps {
  sock: string;
  /** A file that is there while somebody listens (sock.ts). */
  sign: string;
  /** The Claude session a terminal has, by its hooks; null: none now; undefined: there is no such terminal. */
  sessionOf(terminalId: string): string | null | undefined;
  /** SHA-256, in hex, of what the terminal's bridge has to show; undefined: the first one that comes is let in. */
  secretOf(terminalId: string): string | undefined;
  keep(terminalId: string, hash: string): void;
  /** A terminal's bridge is there, or isn't any more (null). */
  bridge(terminalId: string, hello: Hello | null): void;
  said(terminalId: string, messages: FromBridge[]): void;
  /** A request of Claude Code's, on a line of its own: `said`, then what the line says from now on. Whoever takes it closes it. */
  ask(line: Socket, terminalId: string, said: string): void;
  log(message: string): void;
}

/** Whoever comes has this long to say who it is, in this many characters. */
const FIRST_MS = 2000, FIRST_CHARS = 64 * 1024;
/** The hooks may tell the session a little later than the bridge does. */
const SESSION_MS = 5000;
/** One message, and all those of a second. */
const MOST_CHARS = 1_000_000, MOST_A_SECOND = 4_000_000, MANY_A_SECOND = 10_000;
/** When it can't listen, how long before it tries again. */
const AGAIN_MS = 10_000;

const id = z.string().min(1).max(200), word = z.string().min(1).max(100), number = z.number().int().min(0).max(1_000_000), text = z.string().max(MOST_CHARS);
const status = z.enum(['busy', 'idle', 'waiting']), kind = z.enum(['text', 'thinking', 'tool']);
const helloSchema = z.object({ t: z.literal('hello'), v: z.literal(1), terminal: id, session: id, version: word, can: z.array(word).max(50), secret: z.string().max(200).optional() });
const askSchema = z.object({ ask: z.literal(1), terminal: id });
const turn = { id, line: id.nullable() };
const command = z.object({ name: id, about: z.string().max(300), from: word });
/** Of many things, those that can be right. */
const good = <T>(one: z.ZodType<T>) => (all: unknown[]): T[] => all.flatMap((x) => { const r = one.safeParse(x); return r.success ? [r.data] : []; });
const saidSchema = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('now'), status, for: word.optional(), mode: word.optional(), turn: z.object(turn).nullable(),
    step: z.object({ n: number, blocks: z.array(z.object({ i: number, kind, tool: word.optional(), id: id.optional(), s: text, row: id.optional(), done: z.literal(true).optional() })).max(500) }).nullable(), retry: number.optional()
  }),
  z.object({ t: z.literal('state'), status, for: word.optional() }),
  z.object({ t: z.literal('mode'), mode: word }),
  z.object({ t: z.literal('turn'), ...turn }),
  z.object({ t: z.literal('step'), n: number }),
  z.object({ t: z.literal('block'), i: number, kind, tool: word.optional(), id: id.optional() }),
  z.object({ t: z.literal('text'), i: number, s: text }),
  z.object({ t: z.literal('row'), n: number, i: number, id }),
  z.object({ t: z.literal('done'), id }),
  z.object({ t: z.literal('retry'), n: number }),
  z.object({ t: z.literal('end'), how: word, ms: z.number().min(0) }),
  z.object({
    t: z.literal('did'), n: number, ok: z.boolean(), why: z.string().max(300).optional(), text: text.optional(),
    commands: z.array(z.unknown()).max(2000).transform(good(command)).optional()
  }),
  z.object({ t: z.literal('box'), by: z.enum(['clear', 'history', 'engine']) }),
  z.object({ t: z.literal('heard'), waits: z.literal(true).optional() }),
  z.object({ t: z.literal('stray'), text })
]);

const read = (line: string): unknown => { try { return JSON.parse(line); } catch { return null; } };
const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');
const whyOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Whoever came: not heard yet, waiting for its session, or a terminal's bridge. */
interface Line {
  socket: Socket;
  hello: Hello | null;
  in: boolean;
  /** Given to it, to be kept once it says something after its welcome. */
  given: string | null;
  timer: ReturnType<typeof setTimeout> | null;
}

export class BridgeServer {
  #server: Server | null = null;
  readonly #lines = new Set<Line>();
  readonly #bridges = new Map<string, Line>();
  /** The session a terminal had when its bridge was last there. */
  readonly #had = new Map<string, string>();
  /** Listening and not are done one at a time. */
  #last: Promise<void> = Promise.resolve();
  #wanted = false;
  #again: ReturnType<typeof setTimeout> | null = null;
  #why = '';

  constructor(private readonly d: BridgeDeps, private readonly t: { firstMs?: number; sessionMs?: number; againMs?: number } = {}) {}

  /** The chat is on, or off: then nothing is there. Resolves once that is so. */
  listen(on: boolean): Promise<void> {
    this.#wanted = on;
    return this.#last = this.#last.then(() => (on ? this.#start() : this.#stop()));
  }

  /** The terminals' sessions, or the terminals, are others. */
  sessions(): void {
    for (const line of [...this.#lines]) {
      if (!line.hello) continue;
      if (!line.in) { this.#letIn(line); continue; }
      const { terminal } = line.hello, session = this.d.sessionOf(terminal);
      if (session === undefined) line.socket.destroy(); else if (session !== null) this.#had.set(terminal, session);
    }
    for (const terminal of this.#had.keys()) if (this.d.sessionOf(terminal) === undefined) this.#had.delete(terminal);
  }

  /** Whether its bridge is there to be told. */
  say(terminalId: string, m: ToBridge): boolean {
    const line = this.#bridges.get(terminalId);
    line?.socket.write(JSON.stringify(m) + '\n');
    return line !== undefined;
  }

  async #start(): Promise<void> {
    if (this.#server) return;
    if (this.#again) clearTimeout(this.#again);
    // A request's line says all it has and waits: its end is ours to say.
    const server = createServer({ allowHalfOpen: true }, (socket) => this.#came(socket));
    try {
      await listenAt(server, this.d.sock, this.d.sign);
      this.#server = server;
      this.#why = '';
      server.on('error', (e) => this.d.log(`the bridge's socket: ${e.message}`));
    } catch (e) {
      server.close();
      if (whyOf(e) !== this.#why) this.d.log(`the bridge's socket: ${this.#why = whyOf(e)}`);
      this.#again = setTimeout(() => { if (this.#wanted) void this.listen(true); }, this.t.againMs ?? AGAIN_MS);
      this.#again.unref?.();
    }
  }

  async #stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    if (!server) return;
    notThere(this.d.sign);
    const closed = new Promise<void>((resolve) => { server.close(() => resolve()); });
    for (const line of this.#lines) line.socket.destroy();
    await closed;
  }

  #came(socket: Socket): void {
    const line: Line = { socket, hello: null, in: false, given: null, timer: null };
    this.#lines.add(line);
    this.#wait(line, this.t.firstMs ?? FIRST_MS);
    socket.setEncoding('utf8');
    let lines = new LineDecoder(FIRST_CHARS), since = Date.now(), chars = 0, many = 0;
    const onData = (chunk: string) => {
      const now = Date.now();
      if (now - since >= 1000) { since = now; chars = many = 0; }
      if ((chars += chunk.length) > MOST_A_SECOND) { socket.destroy(); return; }
      let whole: string[];
      try { whole = lines.push(chunk); } catch { socket.destroy(); return; }
      if ((many += whole.length) > MANY_A_SECOND) { socket.destroy(); return; }
      if (line.hello) { this.#heard(line, whole); return; }
      const [first, ...rest] = whole;
      if (first === undefined) return;
      const m = read(first), ask = askSchema.safeParse(m);
      if (ask.success) {
        socket.off('data', onData);
        this.#settle(line);
        if (this.d.sessionOf(ask.data.terminal) == null) socket.destroy(); else this.d.ask(socket, ask.data.terminal, rest.map((l) => `${l}\n`).join('') + lines.rest());
        return;
      }
      const hello = helloSchema.safeParse(m);
      // Nothing is said before the welcome.
      if (!hello.success || rest.length > 0 || lines.rest()) { socket.destroy(); return; }
      lines = new LineDecoder(MOST_CHARS);
      line.hello = hello.data;
      this.#wait(line, this.t.sessionMs ?? SESSION_MS);
      this.#letIn(line);
    };
    socket.on('data', onData);
    socket.on('end', () => { if (line.hello) socket.destroy(); });
    socket.on('error', () => { /* its close says it */ });
    socket.on('close', () => {
      this.#settle(line);
      this.#lines.delete(line);
      if (!line.in) return;
      this.#bridges.delete(line.hello!.terminal);
      this.#tell(line, () => this.d.bridge(line.hello!.terminal, null));
    });
  }

  /** Let in: the first one for its terminal, with the session its hooks tell, and what it was given if it comes back. */
  #letIn(line: Line): void {
    const { terminal, session, secret } = line.hello!, had = this.#had.get(terminal);
    // With nothing to show, in another session than its last one's: another Claude, that started there.
    const kept = secret === undefined && had !== undefined && had !== session ? undefined : this.d.secretOf(terminal);
    if (this.#bridges.has(terminal) || (kept !== undefined && hashOf(secret ?? '') !== kept)) { line.socket.destroy(); return; }
    if (this.d.sessionOf(terminal) !== session) return;
    this.#settle(line);
    line.in = true;
    this.#bridges.set(terminal, line);
    this.#had.set(terminal, session);
    if (kept === undefined) line.given = randomBytes(32).toString('base64url');
    this.say(terminal, { t: 'welcome', ...(line.given ? { secret: line.given } : {}) });
    this.#tell(line, () => this.d.bridge(terminal, line.hello));
  }

  #heard(line: Line, whole: readonly string[]): void {
    if (whole.length === 0) return;
    if (!line.in || whole.some((w) => w.length > MOST_CHARS)) { line.socket.destroy(); return; }
    const { terminal } = line.hello!;
    if (line.given) { this.d.keep(terminal, hashOf(line.given)); line.given = null; }
    const messages = whole.flatMap((w) => { const m = saidSchema.safeParse(read(w)); return m.success ? [m.data as FromBridge] : []; });
    if (messages.length > 0) this.#tell(line, () => this.d.said(terminal, messages));
  }

  #tell(line: Line, tell: () => void): void {
    try { tell(); } catch (e) { this.d.log(`the bridge of terminal ${line.hello!.terminal}: ${whyOf(e)}`); }
  }

  /** It is closed unless it gets further before then. */
  #wait(line: Line, ms: number): void {
    this.#settle(line);
    line.timer = setTimeout(() => line.socket.destroy(), ms);
    line.timer.unref?.();
  }

  #settle(line: Line): void {
    if (line.timer) clearTimeout(line.timer);
    line.timer = null;
  }
}
