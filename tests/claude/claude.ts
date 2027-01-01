// Claude Code started in a home made up for it, with the chat's bridge as Atelier gives it to a session and Atelier's own
// end of its line.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FromBridge, Hello, Order } from '@shared/chat/bridge';
import { DraftTracker } from '@shared/drafts';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Terminal } from '@xterm/headless';
import * as pty from 'node-pty';
import { afterEach } from 'vitest';
import { BridgeServer } from '../../src/main/chat/bridge';
import { installedVersion } from '../../src/main/chat/claude-install';
import { Hand } from '../../src/main/chat/hand';
import { Lives } from '../../src/main/chat/lives';
import { Orders } from '../../src/main/chat/orders';
import { BridgePlugin, kindFor } from '../../src/main/chat/plugin';
import { chatSock, signOf } from '../../src/main/chat/sock';
import { screenView, type ScreenView } from '../../src/main/remote/prompt';
import { AnswerBook } from '../../src/main/session-control/answers';
import { BIN, LINE, WINDOWS, claudeHome, ofThisComputer, shut, type Account } from './home';
import { model, type Script } from './model';

export { BIN, WINDOWS };
export const VERSION = await installedVersion(BIN);
/** Whether this Claude Code gets the whole bridge, or its requests alone. */
export const KIND = kindFor(VERSION);

/** A line of a transcript, as far as these checks look. */
export interface Row { type: string; uuid: string; isSidechain?: boolean; isMeta?: boolean; message?: { model?: string; content: string | { type: string; text?: string; id?: string; name?: string; input?: unknown }[] }; attachment?: { type: string; prompt?: string } }

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** `files`: what is in its project, by path; `own`: in the person's home. `others`: modules of somebody else's plugins, by name. `settings`: the user's own. `signedIn`: to an account, on macOS. */
export interface Options { script: Script; renderer?: 'fullscreen' | 'classic'; cols?: number; rows?: number; args?: string[]; env?: Record<string, string>; files?: Record<string, string | Buffer>; own?: Record<string, string>; others?: Record<string, string>; settings?: object; signedIn?: Account }
/** What there is of it before it starts: `atelier` is Atelier's own folder; what is in `log` is shown when something doesn't come. */
export interface Place {
  home: string; project: string; atelier: string; log: string[];
  session(): { session_id: string; transcript_path: string } | null;
  /** That one is over, and no other has begun yet. */
  ended(): boolean;
  /** The tool of the last thing it asked the person to allow, as its hooks tell atelierd. */
  asked(): string | null;
  lines(): string[];
  /** Its screen as Atelier reads it from atelierd. */
  view(): Promise<ScreenView>;
  key(k: string): void;
  /** It isn't running any more. */
  over(): boolean;
  /** Done once the check is over, the last first. */
  after(does: () => unknown): void;
}

/** Claude Code in a terminal; nothing of the chat's but what `before` makes, and gives it to start with. */
export async function started(o: Options, before: (p: Place) => Promise<string[]>) {
  const cols = o.cols ?? 110, rows = o.rows ?? 40, home = realpathSync(mkdtempSync(join(tmpdir(), 'c-'))), project = join(home, 'shop'), atelier = join(home, 'atelier');
  for (const dir of [project, atelier]) mkdirSync(dir);
  for (const [dir, files] of [[project, o.files], [home, o.own]] as const) for (const [path, text] of Object.entries(files ?? {})) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); }
  const api = await model(o.script);
  cleanup.push(() => api.close());
  const env = claudeHome({ home, project, api: api.url, version: VERSION, settings: o.settings, signedIn: o.signedIn });
  // Its hooks tell which session it is in, and what it asks, as they tell atelierd.
  const told = join(home, 'told'), requests = join(home, 'requests');
  for (const file of [told, requests]) writeFileSync(file, '');
  const tells = (file: string) => (WINDOWS
    ? { command: process.execPath, args: ['-e', "let all = ''; process.stdin.on('data', (d) => { all += d; }).on('end', () => require('node:fs').appendFileSync(process.argv[1], all.trim() + '\\n'));", file] }
    : { command: `{ cat; echo; } >> '${file}'` });
  const hook = (file: string) => [{ hooks: [{ type: 'command', ...tells(file) }] }];
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ hooks: { SessionStart: hook(told), SessionEnd: hook(told), PermissionRequest: hook(requests) } }));
  /** Whole lines only: the last one may still be on its way. */
  const read = <T>(file: string): T[] => readFileSync(file, 'utf8').split('\n').slice(0, -1).filter(Boolean).map((l) => JSON.parse(l) as T);
  const events = () => read<{ hook_event_name: string; session_id: string; transcript_path: string }>(told), asked = () => read<{ tool_name: string }>(requests).at(-1)?.tool_name ?? null;
  // One's end may be told after the beginning of the next.
  const session = () => events().findLast((e) => e.hook_event_name === 'SessionStart') ?? null;
  const ended = () => { const all = events(), i = all.findLastIndex((e) => e.hook_event_name === 'SessionStart'); return all.slice(i + 1).some((e) => e.hook_event_name === 'SessionEnd' && e.session_id === all[i]?.session_id); };

  const terminal = new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true }), snapshot = new SerializeAddon();
  terminal.loadAddon(snapshot);
  const lines = () => { const b = terminal.buffer.active; return Array.from({ length: rows }, (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) ?? ''); };
  const screen = () => lines().join('\n').trimEnd(), log: string[] = [];
  const its: Place = { home, project, atelier, log, session, ended, asked, lines, view: () => screenView(snapshot.serialize(), { cols, rows }), key: (k) => { child.write(k); }, over: () => over, after: (does) => { cleanup.push(does); } };
  const plugin = await before(its);
  for (const [name, module] of Object.entries(o.others ?? {})) {
    const dir = join(home, name);
    for (const f of ['.claude-plugin', 'hooks']) mkdirSync(join(dir, f), { recursive: true });
    writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version: '1.0.0', description: name }));
    writeFileSync(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ modules: ['./register.js'], hooks: {} }));
    writeFileSync(join(dir, 'hooks', 'register.js'), module);
    plugin.push('--plugin-dir', dir);
  }
  // The mode of the settings counts where none is asked for.
  const mode = JSON.stringify(o.settings ?? {}).includes('"defaultMode"') ? [] : ['--permission-mode', 'default'];
  const [program, ...first] = [...(o.signedIn ? shut() : []), BIN!];
  let child!: pty.IPty, over = false, gone = Promise.resolve();
  const begin = (flags: readonly string[], args: readonly string[] = []) => {
    const its = child = pty.spawn(program!, [...first, '--settings', join(home, 'settings.json'), ...flags, '--model', 'claude-sonnet-5-6', ...mode, ...args], {
      name: 'xterm-256color', cols, rows, cwd: project,
      env: {
        ...ofThisComputer(), ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'en_US.UTF-8',
        ATELIER_TERMINAL_ID: 'a1', CLAUDE_CODE_NO_FLICKER: o.renderer === 'classic' ? '0' : '1', ...o.env
      }
    });
    over = false;
    gone = new Promise<void>((r) => { its.onExit(() => { over = true; r(); }); });
    its.onData((d) => { terminal.write(d); });
  };
  begin(plugin, o.args);
  terminal.onData((d) => { child.write(d); });
  cleanup.push(async () => { child.kill(); await Promise.race([gone, sleep(2000)]); });

  const until = async <T>(what: string, look: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000): Promise<T> => {
    for (const end = Date.now() + ms; ; await sleep(20)) {
      const found = await look();
      if (found) return found;
      if (over || Date.now() > end) throw new Error(`${over ? 'Claude Code is over' : 'Too long'}, waiting for: ${what}\n${log.join('\n')}\n${screen()}`);
    }
  };
  const transcript = (path = session()?.transcript_path): Row[] => (path && existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row) : []);
  await until('its prompt', () => /^\s*❯/m.test(screen()));
  return {
    ...its, screen, until, transcript, sleep,
    /** It gets to nothing for so long, as on a computer with too much to do. */
    freeze: (ms: number) => { process.kill(child.pid, 'SIGSTOP'); setTimeout(() => { try { process.kill(child.pid, 'SIGCONT'); } catch { /* it is over */ } }, ms); },
    /** Another Claude Code begins in its terminal, once this one is over. */
    again: async (flags: readonly string[], args: readonly string[] = []) => {
      await Promise.race([gone, sleep(15_000).then(() => { throw new Error(`It isn't over\n${screen()}`); })]);
      terminal.reset();
      begin(flags, args);
    },
    /** It is ended from outside. */
    kill: async () => { child.kill(); await gone; },
    /** As Atelier sends a message: pasted, then its Enter. */
    type: async (text: string) => { child.write(`\x1b[200~${text}\x1b[201~`); await sleep(250); child.write('\r'); }
  };
}

/** `bridge`: whether it has one. `slow`: how many milliseconds late Atelier hears something. */
export async function claude(o: Options & { bridge?: boolean; slow?: (m: FromBridge) => number }) {
  const has = o.bridge !== false && KIND !== null;
  let heard = Promise.resolve();
  const said: FromBridge[] = [], bridges: (Hello | null)[] = [], asks: { line: Socket; said: string }[] = [], kept = new Map<string, string>(), schedules: ScheduledPrompt[] = [];
  const orders: Orders = new Orders((id, m) => server.say(id, m));
  let server!: BridgeServer, hand!: Hand, typed = 0;
  const drafts = new DraftTracker();
  let press!: (data: string) => void;
  const c = await started(o, async ({ atelier, log, session, view, key, after }) => {
    const lives: Lives = new Lives({ without: () => 'away', screen: async () => (await view()).lines, told: () => {} });
    server = new BridgeServer({
      sock: chatSock(atelier), sign: signOf(atelier, chatSock(atelier)), sessionOf: (id) => (id === 'a1' ? session()?.session_id ?? null : undefined),
      secretOf: (id) => kept.get(id), find: async () => false, keep: (id, hash) => { kept.set(id, hash); },
      bridge: (id, hello) => { bridges.push(hello); if (!hello) lives.gone(id); orders.bridge(id, hello); },
      said: (id, messages) => {
        const hear = () => { said.push(...messages); lives.said(id, messages); orders.said(id, messages); };
        if (o.slow) heard = heard.then(() => sleep(Math.max(...messages.map(o.slow!)))).then(hear); else hear();
      },
      ask: (line, _id, first) => { const ask = { line, said: first }; asks.push(ask); line.on('data', (d: string) => { ask.said += d; }); },
      log: (m) => { log.push(m); }
    });
    await server.listen(true);
    after(() => server.listen(false));
    const watch = setInterval(() => server.sessions(), 50);
    after(() => clearInterval(watch));
    press = (data) => { drafts.note('a1', data, lives.of('a1').status === 'waiting'); key(data); };
    hand = new Hand({
      orders, lock: new AnswerBook(), live: (id) => lives.of(id), session: () => session()?.session_id ?? null, key: (_, data) => press(data),
      screen: view, schedules: () => schedules, typed: () => typed
    });
    return has ? ['--plugin-dir', await new BridgePlugin(atelier, chatSock(atelier), LINE).dir(KIND!)] : [];
  });
  if (has && KIND === 'full') await c.until('its bridge', () => said.some((m) => m.t === 'now'));
  // Nothing moves any more.
  await sleep(500);
  return {
    ...c, server, said, bridges, asks,
    /** Something Atelier asks of its bridge, and how it went. */
    order: (m: Order) => orders.ask('a1', m), free: (late = false) => orders.free('a1', late),
    /** The chat's hand on its terminal, and the scheduled prompts it knows of. */
    hand, schedules,
    /** Keys, from anywhere; and a person's, in a window that shows the terminal. */
    key: (k: string) => press(k), types: (k: string) => { typed = Date.now(); press(k); },
    /** Whether there is something in its box for who follows all that is typed there, as atelierd does. */
    counts: () => drafts.has('a1'),
    /** What the bridge has to show, as Atelier keeps it. */
    kept: () => kept.get('a1'),
    /** How many turns are over. */
    ends: () => said.filter((m) => m.t === 'end').length
  };
}
export type Claude = Awaited<ReturnType<typeof claude>>;
