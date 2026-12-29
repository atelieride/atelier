// The Claude Code installed on this Mac (or the one CLAUDE_BIN names), started in a home made up for it, with the chat's
// bridge as Atelier gives it to a session and Atelier's own end of its line.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { FromBridge, Hello } from '@shared/chat/bridge';
import { Terminal } from '@xterm/headless';
import * as pty from 'node-pty';
import { afterEach } from 'vitest';
import { BridgeServer } from '../../src/main/chat/bridge';
import { installedVersion } from '../../src/main/chat/claude-install';
import { BridgePlugin, kindFor } from '../../src/main/chat/plugin';
import { chatSock } from '../../src/main/chat/sock';
import { claudeCandidates } from '../../src/main/claude-bin';
import { model, type Script } from './model';

export const BIN = process.env.CLAUDE_BIN ?? claudeCandidates({ home: homedir(), path: process.env.PATH ?? '', atelierHome: '/nonexistent', platform: 'darwin' }).find((c) => existsSync(c)) ?? null;
export const VERSION = await installedVersion(BIN);
/** Whether this Claude Code gets the whole bridge, or its requests alone. */
export const KIND = kindFor(VERSION);

/** A line of a transcript, as far as these checks look. */
export interface Row { type: string; uuid: string; isSidechain?: boolean; isMeta?: boolean; message?: { model?: string; content: string | { type: string; text?: string; id?: string; name?: string; input?: unknown }[] }; attachment?: { type: string; prompt?: string } }

const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const c of cleanup.splice(0).reverse()) await c(); });

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

/** `files`: what is in its project, by path. */
export async function claude(o: { script: Script; renderer?: 'fullscreen' | 'classic'; bridge?: boolean; cols?: number; rows?: number; args?: string[]; env?: Record<string, string>; files?: Record<string, string | Buffer> }) {
  const cols = o.cols ?? 110, rows = o.rows ?? 40, home = realpathSync(mkdtempSync(join(tmpdir(), 'c-'))), project = join(home, 'shop'), atelier = join(home, 'atelier');
  for (const dir of ['.claude', 'shop', 'tmp', 'atelier']) mkdirSync(join(home, dir));
  for (const [path, text] of Object.entries(o.files ?? {})) { mkdirSync(dirname(join(project, path)), { recursive: true }); writeFileSync(join(project, path), text); }
  // Made up: the model is on this computer.
  const key = ['sk', 'ant', 'api03', 'made-up', '0'.repeat(40)].join('-');
  writeFileSync(join(home, '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true, lastOnboardingVersion: VERSION, theme: 'dark', numStartups: 5, customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] },
    projects: { [project]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 5, allowedTools: [] } }
  }));
  // Its hooks tell which session it is in, as they tell atelierd.
  const told = join(home, 'told');
  writeFileSync(told, '');
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `{ cat; echo; } >> '${told}'` }] }] } }));
  const session = () => { const last = readFileSync(told, 'utf8').trim().split('\n').at(-1); return last ? JSON.parse(last) as { session_id: string; transcript_path: string } : null; };

  const said: FromBridge[] = [], bridges: (Hello | null)[] = [], asks: { line: Socket; said: string }[] = [], kept = new Map<string, string>(), log: string[] = [];
  const server = new BridgeServer({
    sock: chatSock(atelier), sessionOf: (id) => (id === 't1' ? session()?.session_id ?? null : undefined),
    secretOf: (id) => kept.get(id), keep: (id, hash) => { kept.set(id, hash); },
    bridge: (_id, hello) => { bridges.push(hello); }, said: (_id, messages) => { said.push(...messages); },
    ask: (line, _id, first) => { const ask = { line, said: first }; asks.push(ask); line.on('data', (d: string) => { ask.said += d; }); },
    log: (m) => { log.push(m); }
  });
  await server.listen(true);
  cleanup.push(() => server.listen(false));
  const watch = setInterval(() => server.sessions(), 50);
  cleanup.push(() => clearInterval(watch));
  const api = await model(o.script);
  cleanup.push(() => api.close());

  const plugin = o.bridge === false ? [] : ['--plugin-dir', await new BridgePlugin(atelier, chatSock(atelier)).dir(KIND)];
  const child = pty.spawn(BIN!, ['--settings', join(home, 'settings.json'), ...plugin, '--model', 'claude-sonnet-5-6', '--permission-mode', 'default', ...(o.args ?? [])], {
    name: 'xterm-256color', cols, rows, cwd: project,
    env: {
      PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${dirname(process.execPath)}`, HOME: home, TMPDIR: join(home, 'tmp'), TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'en_US.UTF-8', SHELL: '/bin/bash', USER: 'me',
      ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: key, ATELIER_TERMINAL_ID: 't1', CLAUDE_CODE_NO_FLICKER: o.renderer === 'classic' ? '0' : '1',
      DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ...o.env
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
  const until = async <T>(what: string, look: () => T | null | undefined | false, ms = 15_000): Promise<T> => {
    for (const end = Date.now() + ms; ; await sleep(20)) {
      const found = look();
      if (found) return found;
      if (over || Date.now() > end) throw new Error(`${over ? 'Claude Code is over' : 'Too long'}, waiting for: ${what}\n${log.join('\n')}\n${screen()}`);
    }
  };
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
    /** How many turns are over. */
    ends: () => said.filter((m) => m.t === 'end').length
  };
}
export type Claude = Awaited<ReturnType<typeof claude>>;
