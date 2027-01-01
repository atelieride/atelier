// The chat's own line to each Claude Code that has its bridge (plugin.ts), on a socket in Atelier's home. Whoever comes
// says first which terminal it is in, and is let in once that terminal's hooks tell the same session, if its Claude was
// started with a bridge; coming back, it shows what it was given. What it says is taken as it is meant or not at all: it
// never makes Atelier do anything.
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
  /** SHA-256, in hex, of what the terminal's bridge has to show; undefined: the first one that comes is let in; null: its Claude was given none. */
  secretOf(terminalId: string): string | null | undefined;
  /** Whether what runs there was started with one all the same, by its person: then the first one that comes is let in. */
  find(terminalId: string): Promise<boolean>;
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
/** A line that goes while its session goes on is there again in a tenth of a second. One that isn't after this is missed. */
const MISSED_MS = 3000;
/** Where nothing was started with a bridge, that isn't looked at again before this. */
const LOOKED_MS = 5000;

const id = z.string().min(1).max(200), word = z.string().min(1).max(100), number = z.number().int().min(0).max(1_000_000), text = z.string().max(MOST_CHARS);
const status = z.enum(['busy', 'idle', 'waiting']), kind = z.enum(['text', 'thinking', 'tool']);
const helloSchema = z.object({ t: z.literal('hello'), v: z.literal(1), terminal: id, session: id, version: word, can: z.array(word).max(50), code: z.boolean().optional(), secret: z.string().max(200).optional() });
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
const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;
const TOO_MUCH = 'cut, it said too much at once', TOO_FAST = 'cut, it said it too fast';

/** Whoever came: not heard yet, waiting for its session, or a terminal's bridge. */
interface Line {
  socket: Socket;
  hello: Hello | null;
  in: boolean;
  /** What runs in its terminal is being looked at, or was. */
  looked: boolean;
  /** Given to it, to be kept once it says something after its welcome. */
  given: string | null;
  timer: ReturnType<typeof setTimeout> | null;
  /** When it came; when it was let in, once it is. */
  at: number;
}
/** One that went: `missed` once the log has it. */
interface Gone { session: string; at: number; missed: boolean; timer: ReturnType<typeof setTimeout> }

export class BridgeServer {
  #server: Server | null = null;
  readonly #lines = new Set<Line>();
  readonly #bridges = new Map<string, Line>();
  /** The session a terminal had when its bridge was last there. */
  readonly #had = new Map<string, string>();
  readonly #gone = new Map<string, Gone>();
  /** What the log has of each terminal, last: a line that is kept out comes again and again. */
  readonly #logged = new Map<string, string>();
  readonly #looks = new Map<string, Promise<boolean>>();
  /** Listening and not are done one at a time. */
  #last: Promise<void> = Promise.resolve();
  #wanted = false;
  #again: ReturnType<typeof setTimeout> | null = null;
  #why = '';

  constructor(private readonly d: BridgeDeps, private readonly t: { firstMs?: number; sessionMs?: number; againMs?: number; missedMs?: number } = {}) {}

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
    for (const all of [this.#had, this.#gone, this.#logged]) for (const terminal of all.keys()) if (this.d.sessionOf(terminal) === undefined) all.delete(terminal);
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
    const line: Line = { socket, hello: null, in: false, looked: false, given: null, timer: null, at: Date.now() };
    this.#lines.add(line);
    this.#wait(line, this.t.firstMs ?? FIRST_MS);
    socket.setEncoding('utf8');
    let lines = new LineDecoder(FIRST_CHARS), since = Date.now(), chars = 0, many = 0;
    const onData = (chunk: string) => {
      const now = Date.now();
      if (now - since >= 1000) { since = now; chars = many = 0; }
      if ((chars += chunk.length) > MOST_A_SECOND) { this.#cut(line, TOO_FAST); return; }
      let whole: string[];
      try { whole = lines.push(chunk); } catch { this.#cut(line, TOO_MUCH); return; }
      if ((many += whole.length) > MANY_A_SECOND) { this.#cut(line, TOO_FAST); return; }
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
      this.#wait(line, this.t.sessionMs ?? SESSION_MS, 'kept out, its hooks tell another session');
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
      this.#goes(line);
      this.#tell(line, () => this.d.bridge(line.hello!.terminal, null));
    });
  }

  #cut(line: Line, why: string): void {
    if (line.hello) this.#log(line.hello.terminal, why);
    line.socket.destroy();
  }

  /** It went. If its session didn't, the log says so. */
  #goes({ hello, at }: Line): void {
    const { terminal, session } = hello!, now = Date.now();
    const timer = setTimeout(() => {
      if (this.d.sessionOf(terminal) !== session || !this.#server) { this.#gone.delete(terminal); return; }
      gone.missed = true;
      this.#log(terminal, `gone after ${seconds(now - at)}, and its session goes on`);
    }, this.t.missedMs ?? MISSED_MS), gone: Gone = { session, at: now, missed: false, timer };
    timer.unref?.();
    this.#gone.set(terminal, gone);
  }
  #isBack({ terminal, session }: Hello): void {
    const gone = this.#gone.get(terminal);
    this.#gone.delete(terminal);
    if (gone) clearTimeout(gone.timer);
    if (gone?.missed && gone.session === session) this.#log(terminal, `back after ${seconds(Date.now() - gone.at)}`);
  }

  /** The same is said once, and nothing of a terminal that isn't there. */
  #log(terminal: string, what: string): void {
    if (this.#logged.get(terminal) === what || this.d.sessionOf(terminal) === undefined) return;
    this.#logged.set(terminal, what);
    this.d.log(`the bridge of terminal ${terminal}: ${what}`);
  }

  /** Let in: the first one for its terminal, with the session its hooks tell, and what it was given if it comes back. */
  #letIn(line: Line): void {
    const { terminal, session, secret } = line.hello!, had = this.#had.get(terminal), its = this.d.secretOf(terminal);
    // With nothing to show, in another session than its last one's: another Claude, that started there.
    const kept = its != null && secret === undefined && had !== undefined && had !== session ? null : its;
    if (this.#bridges.has(terminal)) { this.#cut(line, 'another one kept out, one is there'); return; }
    if (kept != null && hashOf(secret ?? '') !== kept) { this.#cut(line, 'kept out, it doesn’t have what it was given'); return; }
    if (this.d.sessionOf(terminal) !== session) return;
    // Atelier gave that one none. It may have been started with it by hand, or this is another program, that merely connects.
    if (kept === null) { this.#look(line); return; }
    this.#settle(line);
    line.in = true;
    line.at = Date.now();
    this.#bridges.set(terminal, line);
    this.#isBack(line.hello!);
    this.#had.set(terminal, session);
    if (kept === undefined) line.given = randomBytes(32).toString('base64url');
    this.say(terminal, { t: 'welcome', ...(line.given ? { secret: line.given } : {}) });
    this.#tell(line, () => this.d.bridge(terminal, line.hello));
  }

  #look(line: Line): void {
    if (line.looked) return;
    line.looked = true;
    const { terminal } = line.hello!;
    let look = this.#looks.get(terminal);
    if (!look) {
      this.#looks.set(terminal, look = this.d.find(terminal).catch(() => false));
      void look.then((is) => { setTimeout(() => this.#looks.delete(terminal), is ? 0 : LOOKED_MS).unref?.(); });
    }
    void look.then((is) => {
      if (!this.#lines.has(line)) return;
      if (is) this.#letIn(line); else this.#cut(line, 'kept out, its Claude was started without one');
    });
  }

  #heard(line: Line, whole: readonly string[]): void {
    if (whole.length === 0) return;
    if (!line.in || whole.some((w) => w.length > MOST_CHARS)) { this.#cut(line, line.in ? TOO_MUCH : 'kept out, it said something before it was let in'); return; }
    const { terminal } = line.hello!;
    if (line.given) { this.d.keep(terminal, hashOf(line.given)); line.given = null; }
    const messages = whole.flatMap((w) => { const m = saidSchema.safeParse(read(w)); return m.success ? [m.data as FromBridge] : []; });
    if (messages.length > 0) this.#tell(line, () => this.d.said(terminal, messages));
  }

  #tell(line: Line, tell: () => void): void {
    try { tell(); } catch (e) { this.d.log(`the bridge of terminal ${line.hello!.terminal}: ${whyOf(e)}`); }
  }

  /** It is closed unless it gets further before then. `why`: for the log. */
  #wait(line: Line, ms: number, why?: string): void {
    this.#settle(line);
    line.timer = setTimeout(() => { if (why) this.#cut(line, why); else line.socket.destroy(); }, ms);
    line.timer.unref?.();
  }

  #settle(line: Line): void {
    if (line.timer) clearTimeout(line.timer);
    line.timer = null;
  }
}
