// Claude Code started in a home made up for it, with the chat's bridge as Atelier gives it to a session and Atelier's own
// end of its line.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FromBridge, Hello, Order } from '@shared/chat/bridge';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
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
import { AnswerBook } from '../../src/main/session-control/answers';
import { BIN, LINE, WINDOWS, claudeHome, ofThisComputer } from './home';
import { model, type Script } from './model';

export { BIN };
export const VERSION = await installedVersion(BIN);
/** Whether this Claude Code gets the whole bridge, or its requests alone. */
export const KIND = kindFor(VERSION);

/** A line of a transcript, as far as these checks look. */
export interface Row { type: string; uuid: string; isSidechain?: boolean; isMeta?: boolean; message?: { model?: string; content: string | { type: string; text?: string; id?: string; name?: string; input?: unknown }[] }; attachment?: { type: string; prompt?: string } }

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** `files`: what is in its project, by path. `others`: modules of somebody else's plugins, by name. `settings`: the user's own. `slow`: how many milliseconds late Atelier hears something. */
export async function claude(o: { slow?: (m: FromBridge) => number; script: Script; renderer?: 'fullscreen' | 'classic'; bridge?: boolean; cols?: number; rows?: number; args?: string[]; env?: Record<string, string>; files?: Record<string, string | Buffer>; others?: Record<string, string>; settings?: object }) {
  const cols = o.cols ?? 110, rows = o.rows ?? 40, home = realpathSync(mkdtempSync(join(tmpdir(), 'c-'))), project = join(home, 'shop'), atelier = join(home, 'atelier');
  for (const dir of [project, atelier]) mkdirSync(dir);
  for (const [path, text] of Object.entries(o.files ?? {})) { mkdirSync(dirname(join(project, path)), { recursive: true }); writeFileSync(join(project, path), text); }
  const api = await model(o.script);
  cleanup.push(() => api.close());
  const its = claudeHome({ home, project, api: api.url, version: VERSION, settings: o.settings });
  // Its hooks tell which session it is in, as they tell atelierd.
  const told = join(home, 'told');
  writeFileSync(told, '');
  const tells = WINDOWS
    ? { command: process.execPath, args: ['-e', "let all = ''; process.stdin.on('data', (d) => { all += d; }).on('end', () => require('node:fs').appendFileSync(process.argv[1], all.trim() + '\\n'));", told] }
    : { command: `{ cat; echo; } >> '${told}'` };
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', ...tells }] }] } }));
  const session = () => { const last = readFileSync(told, 'utf8').trim().split('\n').at(-1); return last ? JSON.parse(last) as { session_id: string; transcript_path: string } : null; };

  let heard = Promise.resolve();
  const said: FromBridge[] = [], bridges: (Hello | null)[] = [], asks: { line: Socket; said: string }[] = [], kept = new Map<string, string>(), log: string[] = [];
  const orders: Orders = new Orders((id, m) => server.say(id, m)), lives = new Lives({ without: () => 'away', screen: () => Promise.resolve(lines()), told: () => {} });
  const server: BridgeServer = new BridgeServer({
    sock: chatSock(atelier), sign: signOf(atelier, chatSock(atelier)), sessionOf: (id) => (id === 'a1' ? session()?.session_id ?? null : undefined),
    secretOf: (id) => kept.get(id), keep: (id, hash) => { kept.set(id, hash); },
    bridge: (id, hello) => { bridges.push(hello); if (!hello) lives.gone(id); orders.bridge(id, hello); },
    said: (id, messages) => {
      const hear = () => { said.push(...messages); lives.said(id, messages); orders.said(id, messages); };
      if (o.slow) heard = heard.then(() => sleep(Math.max(...messages.map(o.slow!)))).then(hear); else hear();
    },
    ask: (line, _id, first) => { const ask = { line, said: first }; asks.push(ask); line.on('data', (d: string) => { ask.said += d; }); },
    log: (m) => { log.push(m); }
  });
  await server.listen(true);
  cleanup.push(() => server.listen(false));
  const watch = setInterval(() => server.sessions(), 50);
  cleanup.push(() => clearInterval(watch));

  const plugin = o.bridge === false || KIND === null ? [] : ['--plugin-dir', await new BridgePlugin(atelier, chatSock(atelier), LINE).dir(KIND)];
  for (const [name, module] of Object.entries(o.others ?? {})) {
    const dir = join(home, name);
    for (const f of ['.claude-plugin', 'hooks']) mkdirSync(join(dir, f), { recursive: true });
    writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name, version: '1.0.0', description: name }));
    writeFileSync(join(dir, 'hooks', 'hooks.json'), JSON.stringify({ modules: ['./register.js'], hooks: {} }));
    writeFileSync(join(dir, 'hooks', 'register.js'), module);
    plugin.push('--plugin-dir', dir);
  }
  const child = pty.spawn(BIN!, ['--settings', join(home, 'settings.json'), ...plugin, '--model', 'claude-sonnet-5-6', '--permission-mode', 'default', ...(o.args ?? [])], {
    name: 'xterm-256color', cols, rows, cwd: project,
    env: {
      ...ofThisComputer(), ...its, TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'en_US.UTF-8',
      ATELIER_TERMINAL_ID: 'a1', CLAUDE_CODE_NO_FLICKER: o.renderer === 'classic' ? '0' : '1', ...o.env
    }
  });
  const terminal = new Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true });
  let over = false;
  const gone = new Promise<void>((r) => { child.onExit(() => { over = true; r(); }); });
  child.onData((d) => { terminal.write(d); });
  terminal.onData((d) => { child.write(d); });
  cleanup.push(async () => { child.kill(); await Promise.race([gone, sleep(2000)]); });

  const lines = () => { const b = terminal.buffer.active; return Array.from({ length: rows }, (_, i) => b.getLine(b.viewportY + i)?.translateToString(true) ?? ''); };
  const screen = () => lines().join('\n').trimEnd();
  const until = async <T>(what: string, look: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000): Promise<T> => {
    for (const end = Date.now() + ms; ; await sleep(20)) {
      const found = await look();
      if (found) return found;
      if (over || Date.now() > end) throw new Error(`${over ? 'Claude Code is over' : 'Too long'}, waiting for: ${what}\n${log.join('\n')}\n${screen()}`);
    }
  };
  const schedules: ScheduledPrompt[] = [], hand = new Hand({
    orders, lock: new AnswerBook(), live: (id) => lives.of(id), session: () => session()?.session_id ?? null, key: (_, data) => { child.write(data); },
    screen: () => Promise.resolve({ lines: lines() }), schedules: () => schedules
  });
  const transcript = (path = session()?.transcript_path): Row[] => (path && existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Row) : []);
  // The field is there, and nothing moves any more.
  await until('its prompt', () => /^\s*❯/m.test(screen()));
  if (plugin.length > 0 && KIND === 'full') await until('its bridge', () => said.some((m) => m.t === 'now'));
  await sleep(500);
  return {
    home, project, server, said, bridges, asks, log, lines, screen, until, transcript, session, sleep,
    key: (k: string) => { child.write(k); },
    /** As Atelier sends a message: pasted, then its Enter. */
    type: async (text: string) => { child.write(`\x1b[200~${text}\x1b[201~`); await sleep(250); child.write('\r'); },
    /** Something Atelier asks of its bridge, and how it went. */
    order: (o: Order) => orders.ask('a1', o), free: () => orders.free('a1'),
    /** The chat's hand on its terminal, and the scheduled prompts it knows of. */
    hand, schedules,
    /** What the bridge has to show, as Atelier keeps it. */
    kept: () => kept.get('a1'),
    /** How many turns are over. */
    ends: () => said.filter((m) => m.t === 'end').length
  };
}
export type Claude = Awaited<ReturnType<typeof claude>>;
