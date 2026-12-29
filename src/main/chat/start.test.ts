import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromBridge } from '@shared/chat/bridge';
import { NOT_LIVE } from '@shared/chat/live';
import type { TerminalInfo } from '@shared/protocol';
import { isWin, useMachinePlatform } from '../../../tests/support/platform';
import type { ScreenView } from '../remote/prompt';
import { chatSock, signOf } from './sock';
import { startChat, type ChatMain, type ChatTerminals } from './start';

useMachinePlatform();

let last: ChatMain | null = null;
beforeEach(() => { last = null; });
afterEach(() => { vi.useRealTimers(); last?.quit(); });
const SHELL = 700;
/** Whatever was under way has come to its end. */
const quiet = () => new Promise((r) => { setTimeout(r, 60); });

function setup(on = false) {
  const home = mkdtempSync(join(tmpdir(), 'atl-start-')), sock = chatSock(home), setting = { on };
  const terminals = new Map<string, TerminalInfo>(), lists: (() => void)[] = [], shown: (() => void)[] = [], asked: string[] = [], reads = { n: 0 };
  const hub: ChatTerminals = {
    bridge: null, words: null,
    allTerminals: () => { reads.n++; return [...terminals.values()]; },
    onTerminals: (cb) => { lists.push(cb); return () => {}; },
    onShown: (cb) => { shown.push(cb); return () => {}; },
    screenView: async (id) => { asked.push(`screen of ${id}`); return { lines: [], undimmed: [], cols: 80, bracketedPaste: true } as unknown as ScreenView; },
    permissionScreen: async (id) => { asked.push(`rows of ${id}`); return []; },
    runInShell: (id) => { asked.push(`run in ${id}`); },
    sessionsOf: () => ({ attributions: [], terminals: [] }),
    wordsChanged: () => { asked.push('words'); }
  };
  const chat = last = startChat({
    home, userHome: null, on: () => setting.on, hub, program: null,
    version: async () => { asked.push('version'); return '2.1.358'; },
    managed: async () => { asked.push('managed'); return 'free'; },
    // Nothing runs from the shell of any terminal.
    procs: { tree: async () => { asked.push('processes'); return new Map([[1, [SHELL]]]); }, args: async () => [] },
    transcriptOf: (t) => { asked.push(`transcript of ${t.id}`); return null; },
    spawn: () => { asked.push('thread'); throw new Error('no thread here'); },
    emit: () => { asked.push('window'); }, log: (m) => { asked.push(m); }
  });
  /** atelierd's list: a terminal with a session (null: a shell). */
  const list = (id: string, session: string | null) => {
    terminals.set(id, { id, projectRoot: '/Users/me/shop', cwd: '/Users/me/shop', title: id, name: null, foreground: session ? 'claude' : 'zsh', pid: SHELL, session: session && { sessionId: session, state: 'running', activity: null, updatedAt: 1 } } as unknown as TerminalInfo);
    for (const cb of [...lists, ...shown]) cb();
  };
  /** The setting is another. */
  const turn = (to: boolean) => { setting.on = to; chat.changed(); };
  /** A folder of the plugin's that nobody has asked for in a long time. */
  const old = () => { const dir = join(home, 'chat', 'plugin-0123456789ab'); mkdirSync(dir, { recursive: true }); utimesSync(dir, 1, 1); return dir; };
  return { home, sock, sign: signOf(home, sock), hub, chat, terminals, asked, reads, list, turn, old };
}

describe('the chat’s parts, put together', () => {
  it('off, there is nothing of them: no file, no socket, nothing asked of a terminal, of Claude Code or of the computer', async () => {
    const c = setup();
    c.list('t1', 's1');
    c.chat.changed();
    expect((await c.hub.bridge!.start('/Users/me/.claude', 't1')).flags).toEqual([]);
    c.hub.bridge!.typed('t1', 'x'); c.hub.bridge!.failed('t1');
    c.list('t1', null); c.list('t1', 's2');
    const all = [...c.terminals.values()];
    expect(c.hub.words!.apply(all)).toBe(all);
    expect(await c.chat.chats.open(1, 't1')).toBeNull();
    await quiet();
    c.chat.quit();
    await quiet();
    expect([readdirSync(c.home), c.asked, c.reads.n]).toEqual([[], [], 0]);
  });

  it('on, the bridges of sessions are heard; off again, nobody is there and nothing of what they told is left', async () => {
    const c = setup();
    c.list('t1', 's1');
    c.turn(true);
    await vi.waitFor(() => expect(existsSync(c.sign)).toBe(true));
    const line = connect(c.sock), said = (...all: FromBridge[]) => { line.write(all.map((m) => `${JSON.stringify(m)}\n`).join('')); };
    let told = '', closed = false;
    line.on('data', (d) => { told += String(d); }); line.on('close', () => { closed = true; }); line.on('error', () => {});
    said({ t: 'hello', v: 1, terminal: 't1', session: 's1', version: '2.1.358', can: [] });
    await vi.waitFor(() => expect(told).toContain('welcome'));
    said({ t: 'now', status: 'busy', mode: 'plan', turn: { id: 'T', line: 'p' }, step: { n: 1, blocks: [{ i: 0, kind: 'text', s: 'Hello' }] } });
    await vi.waitFor(() => expect(c.chat.chats.live('t1')).toMatchObject({ bridge: 'on', mode: 'plan', blocks: [{ item: { md: 'Hello' } }] }));
    // It is known again by this Atelier's successor.
    await vi.waitFor(() => expect(readFileSync(join(c.home, 'chat', 'bridges.json'), 'utf8')).toMatch(/"t1":\{"dir":null,"why":null,"secret":"[0-9a-f]{64}"\}/));
    c.turn(false);
    await vi.waitFor(() => expect([existsSync(c.sign), closed]).toEqual([false, true]));
    expect(c.chat.chats.live('t1')).toEqual(NOT_LIVE);
  });

  it('only that setting counts, and only when it is another: what sessions are at is said anew then', () => {
    const c = setup();
    c.turn(true); c.chat.changed(); c.chat.changed();
    expect(c.asked).toEqual(['words']);
    c.turn(false); c.chat.changed();
    expect(c.asked).toEqual(['words', 'words']);
  });

  it('what the last Atelier left is looked through once the terminals are known: what is of none goes', async () => {
    const c = setup(true), old = c.old(), book = join(c.home, 'chat', 'bridges.json'), of = { dir: null, why: 'old' };
    writeFileSync(book, JSON.stringify({ v: 1, terminals: { t1: of, t2: of } }));
    await quiet();
    expect([existsSync(old), Object.keys(JSON.parse(readFileSync(book, 'utf8')).terminals)]).toEqual([true, ['t1', 't2']]);
    c.list('t1', 's1');
    await vi.waitFor(() => expect([existsSync(old), Object.keys(JSON.parse(readFileSync(book, 'utf8')).terminals)]).toEqual([false, ['t1']]));
    // Once in a run.
    c.old(); c.list('t1', 's1');
    await quiet();
    expect(existsSync(old)).toBe(true);
  });

  it('nothing goes when what they were started with can’t be read', async () => {
    const c = setup(true), old = c.old();
    writeFileSync(join(c.home, 'chat', 'bridges.json'), 'not json');
    c.list('t1', 's1');
    await quiet();
    expect(existsSync(old)).toBe(true);
  });

  it('and when it is turned on later, at once', async () => {
    const c = setup(), old = c.old();
    c.list('t1', 's1');
    await quiet();
    expect(existsSync(old)).toBe(true);
    c.turn(true);
    await vi.waitFor(() => expect(existsSync(old)).toBe(false));
  });

  it('a start that was followed isn’t any more once it is off', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const c = setup(true);
    c.list('t1', null);
    (await c.hub.bridge!.start('/Users/me/.claude')).in('t1', 'claude');
    await vi.advanceTimersByTimeAsync(1000);
    // Windows doesn't say what is in front of a terminal: its processes do.
    expect(c.asked.splice(0)).toEqual(['words', 'managed', 'version', ...(isWin ? ['processes'] : []), 'screen of t1']);
    c.turn(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(c.asked).toEqual(['words']);
  });

  it('what isn’t written yet when Atelier quits is written then, and nobody listens any more', async () => {
    const c = setup(true);
    await vi.waitFor(() => expect(existsSync(c.sign)).toBe(true));
    c.list('t1', null);
    const start = await c.hub.bridge!.start('/Users/me/.claude');
    start.in('t1', 'claude');
    c.chat.quit();
    expect(JSON.parse(readFileSync(join(c.home, 'chat', 'bridges.json'), 'utf8'))).toMatchObject({ terminals: { t1: { dir: start.flags[0]![1], why: null } } });
    await null; await null;
    expect(existsSync(c.sign)).toBe(false);
  });
});
