import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { join as cjoin, toOut } from './cpath';
import { posixTest } from '../../tests/support/platform';

// Electron stand-ins: windows looked up from their webContents, notifications recorded.
const fake = vi.hoisted(() => ({
  windows: new Map<unknown, { focused: boolean; show: () => void; focus: () => void; isFocused: () => boolean }>(),
  banners: [] as string[],
  overlays: new Map<number, (string | null)[]>()
}));
// The interrupt check's read of Claude's settings (real I/O), each one kept so a test can let it finish before fake
// time moves on. It is made as slow as a busy Windows runner's disk (150 ms of real time, on the timer fake time
// doesn't replace): longer than the test's fake seconds take to pass.
const settingsReads = vi.hoisted(() => ({ reads: [] as Promise<unknown>[], realTimeout: globalThis.setTimeout }));
vi.mock('./claude-config', async (importOriginal) => {
  const m = await importOriginal<typeof import('./claude-config')>();
  const claudeReducesMotion: typeof m.claudeReducesMotion = (...a) => {
    const read = (async () => {
      await new Promise((r) => settingsReads.realTimeout(r, 150));
      return m.claudeReducesMotion(...a);
    })();
    settingsReads.reads.push(read);
    return read;
  };
  return { ...m, claudeReducesMotion };
});
vi.mock('electron', () => {
  class Notification {
    static isSupported() { return true; }
    constructor(readonly o: { title: string; body: string }) {}
    on() { return this; }
    show() { fake.banners.push(this.o.title); }
  }
  return {
    app: { dock: undefined },
    BrowserWindow: {
      fromWebContents: (wc: unknown) => fake.windows.get(wc) ?? null,
      // Windows' taskbar overlay, recorded per window (its webContents id).
      getAllWindows: () => [...fake.windows.keys()].map((wc) => ({
        isDestroyed: () => false,
        setOverlayIcon: (icon: unknown, text: string) => {
          const id = (wc as { id: number }).id;
          fake.overlays.set(id, [...(fake.overlays.get(id) ?? []), icon ? text : null]);
        }
      }))
    },
    nativeImage: { createFromBitmap: () => ({}) },
    Notification,
    Menu: { buildFromTemplate: vi.fn() },
    dialog: {},
    ipcMain: { handle: vi.fn(), on: vi.fn() }
  };
});

import { ipcMain } from 'electron';
import { IPC } from '@shared/api';
import { setTestDefaultPlatform } from '@shared/platform';
import type { TerminalInfo } from '@shared/protocol';
import type { DaemonClient } from './daemon-client';
import { defaultConfigDirNow } from './claude-accounts';
import { TerminalHub } from './terminal-hub';
import { WindowScope } from './window-scope';
import type { Note } from './attention';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { claudeResumeCommand } from '@shared/shell';
import type { SessionArtifact } from '@shared/artifacts';

const term = (id: string, projectRoot = '/p'): TerminalInfo => ({
  id, projectRoot, cwd: projectRoot, title: id, name: null, color: '#fff', foreground: 'claude', createdAt: 0, session: null
});

interface Wc { id: number; send: ReturnType<typeof vi.fn>; isDestroyed(): boolean; once(): void }
const wc = (id: number): Wc => ({ id, send: vi.fn(), isDestroyed: () => false, once: () => {} });
const win = (w: Wc, focused = false) => {
  const b = { focused, show: vi.fn(), focus: vi.fn(), isFocused: () => b.focused };
  fake.windows.set(w, b);
  return b;
};

function setup(scope?: WindowScope) {
  const client = Object.assign(new EventEmitter(), { connected: true, daemonVersion: null, hasCapability: () => true, request: vi.fn(async () => ({})), send: vi.fn() });
  const hub = new TerminalHub(client as unknown as DaemonClient, { version: '1.0.0', build: 'x' }, () => true, scope);
  const register = (w: Wc, root = '/p') => hub.register(w as unknown as Electron.WebContents, root);
  const priv = hub as unknown as { showNotes(n: Note[]): void; reveal(id: string, root: string): void };
  return { hub, register, priv, client };
}

const selects = (w: Wc) => w.send.mock.calls.filter((c) => c[0] === IPC.evSelect);

describe('TerminalHub with pop-out windows', () => {
  beforeEach(() => { fake.windows.clear(); fake.banners.length = 0; delete process.env.ATELIER_TEST_NOTIFY_LOG; });

  test('a banner is dropped while any window of its project is focused, shown when none is', () => {
    const { register, priv } = setup();
    const main = wc(1); const pop = wc(2);
    win(main, false);
    const p = win(pop, true);
    register(main); register(pop);
    const note: Note = { term: term('a'), kind: 'waiting', body: 'Waiting for you', silent: false };
    priv.showNotes([note]);
    expect(fake.banners).toEqual([]);
    p.focused = false;
    priv.showNotes([note]);
    expect(fake.banners).toEqual(['a']);
  });

  test('reveal: a popped-out session brings its window forward, nothing is selected in the main window', () => {
    const { hub, register, priv } = setup();
    const main = wc(1);
    const b = win(main);
    register(main);
    const focusPopout = vi.fn();
    hub.popoutFor = (root, id) => (root === '/p' && id === 'a' ? focusPopout : null);
    priv.reveal('a', '/p');
    expect(focusPopout).toHaveBeenCalledTimes(1);
    expect(selects(main)).toEqual([]);
    expect(b.show).not.toHaveBeenCalled();
  });

  test('reveal: otherwise the project window (never a pop-out) comes forward and selects the session', () => {
    const { hub, register, priv } = setup();
    const pop = wc(2); const main = wc(1);
    const pb = win(pop); const mb = win(main);
    // The pop-out registered first: the lookup must skip it.
    register(pop); register(main);
    hub.isPopout = (id) => id === 2;
    hub.popoutFor = () => null;
    priv.reveal('b', '/p');
    expect(mb.show).toHaveBeenCalled();
    expect(selects(main)).toEqual([[IPC.evSelect, 'b']]);
    expect(pb.show).not.toHaveBeenCalled();
    expect(selects(pop)).toEqual([]);
  });

  test("terminalIds: the project's terminals from atelierd's list (what a pop-out restore checks)", () => {
    const { hub } = setup();
    expect(hub.terminalIds('/p')).toEqual([]);
    (hub as unknown as { client: EventEmitter }).client.emit('terminals', [term('a'), term('b', '/q'), term('c')]);
    expect(hub.terminalIds('/p')).toEqual(['a', 'c']);
  });
});

describe('Windows: the taskbar badge', () => {
  beforeEach(() => { fake.windows.clear(); fake.overlays.clear(); });

  test('a window opened while sessions wait gets the badge too: each window has its own taskbar button', () => {
    setTestDefaultPlatform('win32');
    try {
      const { hub, register } = setup();
      const a = wc(1);
      win(a);
      register(a);
      const waiting = term('w');
      (hub as unknown as { lastList: TerminalInfo[] }).lastList = [{ ...waiting, session: { sessionId: 's', cwd: '/p', state: 'waiting', since: 0, activity: null, waitingFor: 'permission' } as unknown as TerminalInfo['session'] }];
      hub.refreshBadge();
      expect(fake.overlays.get(1)?.at(-1)).toBe('1 waiting');
      const b = wc(2);
      win(b);
      register(b);
      expect(fake.overlays.get(2)?.at(-1)).toBe('1 waiting');
    } finally {
      setTestDefaultPlatform('darwin');
    }
  });
});

describe('Windows: a terminal’s current folder from OSC 7 (no lsof there)', () => {
  test('read from the data relayed to windows, forgotten when the terminal exits; macOS reads none', () => {
    setTestDefaultPlatform('win32');
    try {
      const { hub, client } = setup();
      const live = hub as unknown as { liveCwd(id: string): string | null };
      client.emit('data', 'a', 'PS> cd x\r\n\x1b]7;file:///C:/dev/x\x07PS C:\\dev\\x> ');
      expect(live.liveCwd('a')).toBe('C:/dev/x');
      client.emit('exit', 'a');
      expect(live.liveCwd('a')).toBe(null);
    } finally {
      setTestDefaultPlatform('darwin');
    }
    const { hub, client } = setup();
    client.emit('data', 'a', '\x1b]7;file:///Users/me/x\x07');
    expect((hub as unknown as { liveCwd(id: string): string | null }).liveCwd('a')).toBe(null);
  });
});

describe('Windows: a session from the Jump List (--reveal)', () => {
  beforeEach(() => { fake.windows.clear(); });

  test('asked before atelierd’s first list (the app starting from the Jump List): shown once the list arrives', () => {
    const { hub, register, client } = setup();
    const main = wc(1);
    win(main);
    register(main);
    hub.popoutFor = () => null;
    expect(hub.revealTerminal('a')).toBe(false);
    client.emit('terminals', [term('a')]);
    expect(selects(main)).toEqual([[IPC.evSelect, 'a']]);
  });

  test('a session that is gone (a stale entry): false, and nothing is shown later', () => {
    const { hub, register, client } = setup();
    const main = wc(1);
    win(main);
    register(main);
    hub.popoutFor = () => null;
    client.emit('terminals', [term('b')]);
    expect(hub.revealTerminal('a')).toBe(false);
    client.emit('terminals', [term('b'), term('a')]);
    expect(selects(main)).toEqual([]);
    expect(hub.revealTerminal('b')).toBe(true);
    expect(selects(main)).toEqual([[IPC.evSelect, 'b']]);
  });
});

describe('the pane size survives a reconnection to atelierd', () => {
  beforeEach(() => { fake.windows.clear(); });

  // installIpc's handlers, called as the window would (sender = its webContents id).
  async function attached() {
    const { hub, register, client } = setup();
    const { ipcMain } = await import('electron');
    vi.mocked(ipcMain.handle).mockClear(); vi.mocked(ipcMain.on).mockClear();
    hub.installIpc();
    const handler = (mock: unknown, channel: string) => (mock as { mock: { calls: [string, (e: unknown, arg: unknown) => unknown][] } }).mock.calls.find((c) => c[0] === channel)![1];
    const ev = { sender: { id: 1 } };
    const attach = () => handler(ipcMain.handle, IPC.termAttach)(ev, 'a') as Promise<void>;
    const resize = (cols: number, rows: number) => handler(ipcMain.on, IPC.termResize)(ev, { id: 'a', cols, rows });
    const w = wc(1); win(w); register(w);
    client.emit('terminals', [term('a')]);
    const first = attach();
    await Promise.resolve();
    client.emit('snapshot', 'a', 'screen');
    await first;
    resize(100, 30);
    client.send.mockClear();
    const resizes = () => client.send.mock.calls.map((c) => c[0] as { t: string }).filter((m) => m.t === 'resize');
    return { client, resize, resizes };
  }

  test('a resize while the window re-attaches (the Mac waking on another display) reaches the PTY once attached', async () => {
    const { client, resize, resizes } = await attached();
    client.emit('reconnected');
    resize(140, 40);
    await Promise.resolve();
    client.emit('snapshot', 'a', 'screen again');
    expect(resizes().at(-1)).toEqual({ t: 'resize', id: 'a', cols: 140, rows: 40 });
  });

  test('a resize while atelierd is unreachable (sent into nothing) is sent again once re-attached', async () => {
    const { client, resize, resizes } = await attached();
    client.connected = false;
    resize(120, 36);
    client.send.mockClear();
    client.connected = true;
    client.emit('reconnected');
    await Promise.resolve();
    client.emit('snapshot', 'a', 'screen again');
    expect(resizes()).toEqual([{ t: 'resize', id: 'a', cols: 120, rows: 36 }]);
  });
});

describe('screens sent again after the Mac wakes or a display changes', () => {
  beforeEach(() => { fake.windows.clear(); });

  const session = (id: string, foreground: string): TerminalInfo => ({ ...term(id), foreground, session: { sessionId: id, state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } } as TerminalInfo);

  async function windowWith(list: TerminalInfo[], ids: string[]) {
    const { hub, register, client } = setup();
    const { ipcMain } = await import('electron');
    vi.mocked(ipcMain.handle).mockClear(); vi.mocked(ipcMain.on).mockClear();
    hub.installIpc();
    const attach = vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === IPC.termAttach)![1] as (e: unknown, id: string) => Promise<void>;
    const resize = vi.mocked(ipcMain.on).mock.calls.find((c) => c[0] === IPC.termResize)![1] as (e: unknown, arg: unknown) => void;
    const w = wc(1); win(w); register(w);
    client.emit('terminals', list);
    for (const id of ids) { const p = attach({ sender: { id: 1 } }, id); await Promise.resolve(); client.emit('snapshot', id, 'old'); await p; }
    client.request.mockClear(); client.send.mockClear(); w.send.mockClear();
    return { hub, client, w, attach, resize };
  }

  test("a Claude session's screen is asked again from atelierd and sent to the window; plain terminals keep their own", async () => {
    const list = [session('claude', '2.1.302'), session('back-at-zsh', 'zsh'), { ...term('dev'), foreground: 'npm' }, { ...term('shell'), foreground: 'zsh' }, session('not-shown', '2.1.302')];
    const { hub, client, w, resize } = await windowWith(list, ['claude', 'back-at-zsh', 'dev', 'shell']);
    resize({ sender: { id: 1 } }, { id: 'claude', cols: 100, rows: 30 });
    client.send.mockClear();
    hub.resyncScreens();
    await Promise.resolve();
    // Only the attached Claude session: never a plain terminal, even running a command (its command blocks would go).
    expect(client.request.mock.calls.map((c) => (c as unknown[])[0])).toEqual([{ t: 'attach', id: 'claude' }]);
    client.emit('snapshot', 'claude', 'fresh');
    expect(w.send.mock.calls.filter((c) => c[0] === IPC.evSnapshot)).toEqual([[IPC.evSnapshot, 'claude', 'fresh']]);
    // The size reached atelierd already: not sent again (a same-size resize can repaint a Windows console).
    expect(client.send.mock.calls.filter((c) => (c[0] as { t: string }).t === 'resize')).toEqual([]);
  });

  test('an attach superseded by a later one (no reply, timed out) never cancels the attach that follows it', async () => {
    const { client, w, attach } = await windowWith([session('claude', '2.1.302')], []);
    let failFirst!: (e: Error) => void;
    client.request.mockImplementationOnce(() => new Promise((_r, reject) => { failFirst = reject; }));
    const first = attach({ sender: { id: 1 } }, 'claude');
    await Promise.resolve();
    client.emit('snapshot', 'claude', 'one');
    await first;
    // Redraw Terminal: a new attach on its way when the first request's timeout finally lands.
    void attach({ sender: { id: 1 } }, 'claude');
    await Promise.resolve();
    failFirst(new Error('timeout'));
    await Promise.resolve(); await Promise.resolve();
    client.emit('snapshot', 'claude', 'two');
    expect(w.send.mock.calls.filter((c) => c[0] === IPC.evSnapshot).map((c) => c[2])).toEqual(['one', 'two']);
  });
});

describe('for the automations\' runner', () => {
  test('every project\'s terminals, "listed" once atelierd\'s first list is in, a call on every list', () => {
    const { hub, client } = setup();
    const calls: number[] = [];
    const off = hub.onTerminals(() => calls.push(hub.allTerminals().length));
    expect(hub.daemonListed()).toBe(false);
    client.emit('terminals', [term('a', '/p'), term('b', '/q')]);
    expect(hub.daemonListed()).toBe(true);
    expect(hub.allTerminals().map((t) => t.id)).toEqual(['a', 'b']);
    off();
    client.emit('terminals', [term('a', '/p')]);
    expect(calls).toEqual([2]);
  });

  test('interruptSession: Esc into that terminal, as a user pressing it', () => {
    const { hub, client } = setup();
    hub.interruptSession('t1');
    expect(client.send).toHaveBeenCalledWith({ t: 'input', id: 't1', data: '\x1b' });
  });

  test('interruptSession: the interruption it draws brings the session back to ready, as a typed Esc does', () => {
    const { hub, client } = setup();
    const running = { ...term('t1'), session: { sessionId: 's', state: 'running', title: null, activity: 'Bash', contextPct: null, unread: false, updatedAt: Date.now() } } as TerminalInfo;
    client.emit('terminals', [running]);
    hub.interruptSession('t1');
    client.emit('data', 't1', '  \u23bf  Interrupted \u00b7 What should Claude do instead?');
    expect(hub.allTerminals()[0]!.session).toMatchObject({ state: 'idle', waitingFor: 'input' });
  });

  test('usageFor: an account\'s 5h percent from its config dir\'s entry; the default account\'s is keyed by its dir too', () => {
    const { hub, client } = setup();
    const home = '/Users/me/.claude';
    expect(hub.usageFor(undefined, home)).toBeNull();
    // atelierd keys each entry by the dir of the session's transcript, the default account's included.
    client.emit('usageByConfigDir', [
      { configDir: home, usage: { fiveHour: { pct: 41, resetsAt: 0 }, sevenDay: null, updatedAt: 1 } },
      { configDir: '/Users/me/.claude-work', usage: { fiveHour: { pct: 86, resetsAt: 0 }, sevenDay: null, updatedAt: 1 } }
    ]);
    expect(hub.usageFor(undefined, home)).toBe(41);
    expect(hub.usageFor('/Users/me/.claude-work', home)).toBe(86);
    expect(hub.usageFor('/Users/me/.claude-other', home)).toBeNull();
    // An older atelierd sent the default's entry with no dir.
    client.emit('usageByConfigDir', [{ configDir: null, usage: { fiveHour: { pct: 12, resetsAt: 0 }, sevenDay: null, updatedAt: 1 } }]);
    expect(hub.usageFor(undefined, home)).toBe(12);
    expect(hub.usageFor('/Users/me/.claude-work', home)).toBeNull();
  });
});

describe('accountDirOf: a terminal\'s Claude account dir (✦, dictation and Ask run as it, Ask reads its transcript there)', () => {
  test('a configured account\'s launch dir; the default\'s, a removed or unknown one only hook data names, another project\'s terminal: none', async () => {
    const { hub, client } = setup();
    const WORK = '/Users/x/.claude-work';
    hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeAccounts: { ...DEFAULT_SETTINGS.claudeAccounts, list: [...DEFAULT_SETTINGS.claudeAccounts.list, { id: 'work', name: 'Work', dir: WORK, color: 2 }] } });
    const at = (id: string, configDir: string, root = '/p') => ({ ...term(id, root), configDir });
    client.emit('terminals', [at('a', WORK), at('b', defaultConfigDirNow()), at('c', '/Users/x/.claude-removed'), at('d', '/etc'), term('e'), at('f', WORK, '/q')]);
    expect(hub.accountDirOf('/p', 'a')).toBe(WORK);
    for (const id of ['b', 'c', 'd', 'e', 'f', 'gone']) expect(hub.accountDirOf('/p', id), id).toBeUndefined();
  });
});

describe('kept sessions, for Ask\'s retention', () => {
  const withSession = (id: string, sessionId: string) => ({ ...term(id), session: { sessionId, state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } }) as TerminalInfo;
  const resumable = (sessionId: string) => ({ id: `r-${sessionId}`, projectRoot: '/p', cwd: '/p', title: 'R', color: '#fff', sessionId, endedAt: 0 });

  test('unknown until both of atelierd\'s lists are in since it connected; then live terminals\' and Resume\'s sessions', () => {
    const { hub, client } = setup();
    const calls: number[] = [];
    hub.onKeptSessions(() => calls.push(hub.keptSessions()?.size ?? -1));
    expect(hub.keptSessions()).toBeNull();
    client.emit('status', 'connected');
    client.emit('terminals', [withSession('a', 's1'), term('b'), withSession('c', 's2')]);
    expect(hub.keptSessions()).toBeNull();
    client.emit('resumables', [resumable('s3')]);
    expect([...hub.keptSessions()!].sort()).toEqual(['s1', 's2', 's3']);
    // A reconnection (an atelierd restart): unknown again until both lists come back.
    client.emit('status', 'disconnected');
    expect(hub.keptSessions()).toBeNull();
    client.emit('status', 'connected');
    client.emit('resumables', [resumable('s1'), resumable('s2')]);
    expect(hub.keptSessions()).toBeNull();
    client.emit('terminals', []);
    expect([...hub.keptSessions()!].sort()).toEqual(['s1', 's2']);
    // Called after every list of either kind.
    expect(calls).toEqual([-1, 3, -1, 2]);
  });

  test('open sessions, for Ask\'s thread cap: the terminals\' and the ones being resumed, never Resume\'s', () => {
    const { hub, client } = setup();
    const priv = hub as unknown as { resuming: Set<string>; resumed: Map<string, string> };
    client.emit('status', 'connected');
    client.emit('terminals', [withSession('a', 's1'), term('b')]);
    client.emit('resumables', [resumable('s3')]);
    priv.resuming.add('s4');
    priv.resumed.set('s5', 't5');
    expect([...hub.openSessions()].sort()).toEqual(['s1', 's4', 's5']);
  });

  test('those a project\'s window can\'t go to: at work in another project, or on their way back', () => {
    const { hub, client } = setup();
    const priv = hub as unknown as { resuming: Set<string>; resumed: Map<string, string> };
    client.emit('status', 'connected');
    client.emit('terminals', [withSession('a', 's1'), { ...withSession('b', 's2'), projectRoot: '/other' }, term('c')]);
    priv.resuming.add('s4');
    priv.resumed.set('s5', 't5');
    expect([...hub.runningElsewhere(withSession('a', 's1').projectRoot)].sort()).toEqual(['s2', 's4', 's5']);
    expect([...hub.runningElsewhere('/other')].sort()).toEqual(['s1', 's4', 's5']);
    // Reported by its terminal here: it is one to go to.
    client.emit('terminals', [withSession('t5', 's5')]);
    expect([...hub.runningElsewhere(withSession('a', 's1').projectRoot)]).toEqual(['s4']);
  });

  test('a conversation being resumed from Claude\'s history counts before its terminal exists, and once Claude reports it', () => {
    const { hub, client } = setup();
    const priv = hub as unknown as { resuming: Set<string>; resumed: Map<string, string> };
    client.emit('status', 'connected');
    client.emit('terminals', []);
    client.emit('resumables', []);
    priv.resuming.add('s4');
    expect([...hub.keptSessions()!]).toEqual(['s4']);
    priv.resuming.delete('s4');
    priv.resumed.set('s4', 't9');
    expect([...hub.keptSessions()!]).toEqual(['s4']);
  });
});

describe('createAutomatedSession: New Session\'s request, for a project with no window', () => {
  test('the automation\'s project and folder, the run\'s command and name, 120×36 until a window attaches', async () => {
    const { mkdtempSync, mkdirSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join, posix } = await import('node:path');
    // Real folders: the machine's platform (Windows: main's canonical C:/ paths).
    initPlatform(process.platform);
    try {
      const project = toOut(realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-auto-'))));
      const wt = posix.join(project, '.claude', 'worktrees', 'auto-cu-1');
      mkdirSync(wt, { recursive: true });
      const same = (a: unknown, b: string) => String(a).replace(/\\/g, '/').toLowerCase() === b.toLowerCase();
      const { hub, client } = setup();
      const made = term('t9', project);
      client.request.mockImplementation((async (build: () => unknown) => {
        const req = build() as { projectRoot: string; cwd: string };
        expect(req).toMatchObject({ t: 'create', cols: 120, rows: 36, name: 'CU-1 Fix', command: ". '/r/launch.sh'" });
        expect(same(req.projectRoot, project) && same(req.cwd, wt), JSON.stringify(req)).toBe(true);
        return made;
      }) as never);
      expect((await hub.createAutomatedSession({ project, cwd: wt, name: 'CU-1 Fix', command: ". '/r/launch.sh'" })).id).toBe('t9');
      expect(client.request).toHaveBeenCalledTimes(1);
    } finally {
      resetPlatformForTests();
    }
  });

  test('a folder outside the project, or inside .git, is refused before atelierd is asked', async () => {
    const { mkdtempSync, mkdirSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-auto-')));
    mkdirSync(join(project, '.git', 'x'), { recursive: true });
    const { hub, client } = setup();
    for (const cwd of [tmpdir(), join(project, '.git', 'x')]) {
      await expect(hub.createAutomatedSession({ project, cwd, name: 'x', command: '. x' })).rejects.toThrow();
    }
    expect(client.request).not.toHaveBeenCalled();
  });
});

describe('closing a terminal: the page asked already', () => {
  beforeEach(() => { fake.windows.clear(); });
  const handler = (channel: string) => {
    const call = (vi.mocked(ipcMain.handle).mock.calls as unknown as [string, (e: unknown, arg: unknown) => unknown][]).findLast((c) => c[0] === channel);
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1];
  };

  test('term:close kills a busy Claude session at once, with no native dialog; another project\'s terminal is refused', async () => {
    const { hub, register, client } = setup();
    const w = wc(1); win(w); register(w);
    (hub as unknown as { client: EventEmitter }).client.emit('terminals', [term('a'), term('b', '/q')]);
    hub.installIpc();
    const close = handler(IPC.termClose);
    await close({ sender: w }, 'a');
    expect(client.request).toHaveBeenCalledWith({ t: 'kill', id: 'a' });
    await expect(async () => close({ sender: w }, 'b')).rejects.toThrow();
    expect(client.request).not.toHaveBeenCalledWith({ t: 'kill', id: 'b' });
  });

  // On Windows a second kill while ConPTY closes kills atelierd: whoever asks (two windows, a pop-out, Close Run), a
  // terminal is killed once, until it leaves the list; a kill atelierd never received can be sent again.
  test('a terminal is killed once across windows and callers; one never sent can be tried again', async () => {
    const { hub, register, client } = setup();
    const kills = () => (vi.mocked(client.request).mock.calls as unknown as [{ t: string }][]).filter(([m]) => m.t === 'kill');
    const w1 = wc(1); win(w1); register(w1);
    const w2 = wc(2); win(w2); register(w2);
    const c = (hub as unknown as { client: EventEmitter }).client;
    c.emit('terminals', [term('a'), term('b')]);
    hub.installIpc();
    await handler(IPC.termClose)({ sender: w1 }, 'a');
    await handler(IPC.termClose)({ sender: w2 }, 'a');
    await handler(IPC.termKill)({ sender: w2 }, 'a');
    await hub.closeAutomatedSession('a');
    expect(kills()).toEqual([[{ t: 'kill', id: 'a' }]]);
    vi.mocked(client.request).mockRejectedValueOnce(new Error('atelierd not connected'));
    await expect(hub.closeAutomatedSession('b')).rejects.toThrow('not connected');
    await hub.closeAutomatedSession('b');
    expect(kills()).toHaveLength(3);
    // Gone from the list: forgotten.
    c.emit('terminals', [term('b')]);
    expect((hub as unknown as { closing: Set<string> }).closing).toEqual(new Set(['b']));
  });

  // Close Workspace's Stop stops its terminals as a window close does (atelierd keeps a resume
  // entry for what has one, whatever "Keep closed sessions" says), once each, only this window's project's.
  test('term:stop stops the listed terminals resumable, once; another project\'s terminal refuses the whole call', async () => {
    const { hub, register, client } = setup();
    const kills = () => (vi.mocked(client.request).mock.calls as unknown as [{ t: string }][]).filter(([m]) => m.t === 'kill').map(([m]) => m);
    const w = wc(1); win(w); register(w);
    (hub as unknown as { client: EventEmitter }).client.emit('terminals', [term('a'), term('b'), term('q', '/q')]);
    hub.installIpc();
    const stop = handler(IPC.termStop);
    await stop({ sender: w }, ['a', 'b', 'a']);
    expect(kills()).toEqual([{ t: 'kill', id: 'a', resumable: true }, { t: 'kill', id: 'b', resumable: true }]);
    vi.mocked(client.request).mockClear();
    await expect(async () => stop({ sender: w }, ['b', 'q'])).rejects.toThrow();
    expect(kills()).toEqual([]);
    // One that exited meanwhile (no longer listed) is skipped; the others stop.
    (hub as unknown as { closing: Set<string> }).closing.clear();
    await stop({ sender: w }, ['gone', 'b']);
    expect(kills()).toEqual([{ t: 'kill', id: 'b', resumable: true }]);
    for (const bad of [[], 'a', [1], Array.from({ length: 201 }, (_, i) => `t${i}`)]) await expect(async () => stop({ sender: w }, bad)).rejects.toThrow();
  });

  // Main decides from its own settings and list (the page never asks for resumable).
  test('term:close keeps a Claude session under Resume only with the setting on and kill-resumable', async () => {
    const { hub, register, client } = setup();
    const kills = () => (vi.mocked(client.request).mock.calls as unknown as [{ t: string }][]).filter(([m]) => m.t === 'kill').map(([m]) => m);
    const w = wc(1); win(w); register(w);
    const c = (hub as unknown as { client: EventEmitter }).client;
    const withSession = (id: string, lastMessageAt: number | null) => ({ ...term(id), session: { sessionId: id, state: 'done', lastMessageAt } }) as unknown as TerminalInfo;
    // s: a conversation; e: no message yet; r: a resume whose Claude hasn't started (no session yet); sh: a shell.
    const list = () => [withSession('s', 1), withSession('e', null), term('r'), { ...term('sh'), foreground: 'zsh' }];
    c.emit('terminals', list());
    // e has no conversation in Claude's history either (a stand-in: never the user's ~/.claude).
    (hub as unknown as { history: unknown }).history = { hasConversation: async () => false };
    hub.installIpc();
    const close = handler(IPC.termClose);

    // Off (the default): today's request.
    await close({ sender: w }, 's');
    expect(kills()).toEqual([{ t: 'kill', id: 's' }]);

    // On: everything but a session with no message yet asks for a resume entry; atelierd gives back only what has one
    // (the conversation, the starting resume — nothing for the shell), as for window closes.
    vi.mocked(client.request).mockClear();
    (hub as unknown as { closing: Set<string> }).closing.clear();
    hub.settings = () => ({ ...DEFAULT_SETTINGS, keepClosedSessions: true });
    for (const id of ['s', 'e', 'r', 'sh']) await close({ sender: w }, id);
    expect(kills()).toEqual([{ t: 'kill', id: 's', resumable: true }, { t: 'kill', id: 'e' }, { t: 'kill', id: 'r', resumable: true }, { t: 'kill', id: 'sh', resumable: true }]);

    // On, but an atelierd without kill-resumable: today's request.
    vi.mocked(client.request).mockClear();
    (hub as unknown as { closing: Set<string> }).closing.clear();
    (client as unknown as { hasCapability: (c: string) => boolean }).hasCapability = (cap) => cap !== 'kill-resumable';
    await close({ sender: w }, 's');
    expect(kills()).toEqual([{ t: 'kill', id: 's' }]);
  });

  // Restart Session, /resume, `claude -c`: the conversation starts again with no last-message time (only atelierd's own
  // resumes seed it). Its transcript says it has one: kept. Never the user's ~/.claude here: the history is a stand-in.
  test('term:close: no last-message time yet, but a conversation in Claude\'s history → kept; none → for good', async () => {
    const { hub, register, client } = setup();
    const kills = () => (vi.mocked(client.request).mock.calls as unknown as [{ t: string }][]).filter(([m]) => m.t === 'kill').map(([m]) => m);
    const w = wc(1); win(w); register(w);
    const c = (hub as unknown as { client: EventEmitter }).client;
    const fresh = (id: string) => ({ ...term(id), session: { sessionId: `sid-${id}`, state: 'done', lastMessageAt: null } }) as unknown as TerminalInfo;
    c.emit('terminals', [fresh('restarted'), fresh('new')]);
    const asked: string[] = [];
    (hub as unknown as { history: unknown }).history = { hasConversation: async (q: { root: string }, sid: string) => { asked.push(`${q.root}:${sid}`); return sid === 'sid-restarted'; } };
    hub.installIpc();
    hub.settings = () => ({ ...DEFAULT_SETTINGS, keepClosedSessions: true });
    await handler(IPC.termClose)({ sender: w }, 'restarted');
    await handler(IPC.termClose)({ sender: w }, 'new');
    expect(kills()).toEqual([{ t: 'kill', id: 'restarted', resumable: true }, { t: 'kill', id: 'new' }]);
    expect(asked).toEqual(['/p:sid-restarted', '/p:sid-new']);
  });

  test('term:close: a history that can\'t be read keeps nothing extra; the setting off never reads it', async () => {
    const { hub, register, client } = setup();
    const kills = () => (vi.mocked(client.request).mock.calls as unknown as [{ t: string }][]).filter(([m]) => m.t === 'kill').map(([m]) => m);
    const w = wc(1); win(w); register(w);
    const c = (hub as unknown as { client: EventEmitter }).client;
    const fresh = (id: string) => ({ ...term(id), session: { sessionId: `sid-${id}`, state: 'done', lastMessageAt: null } }) as unknown as TerminalInfo;
    c.emit('terminals', [fresh('a'), fresh('b')]);
    const read = vi.fn(async () => { throw new Error('EACCES'); });
    (hub as unknown as { history: unknown }).history = { hasConversation: read };
    hub.installIpc();
    await handler(IPC.termClose)({ sender: w }, 'a');
    expect(read).not.toHaveBeenCalled();
    hub.settings = () => ({ ...DEFAULT_SETTINGS, keepClosedSessions: true });
    await handler(IPC.termClose)({ sender: w }, 'b');
    expect(kills()).toEqual([{ t: 'kill', id: 'a' }, { t: 'kill', id: 'b' }]);
  });

  test('with the setting on, term:kill and Close Run still end the session for good', async () => {
    const { hub, register, client } = setup();
    const kills = () => (vi.mocked(client.request).mock.calls as unknown as [{ t: string }][]).filter(([m]) => m.t === 'kill').map(([m]) => m);
    const w = wc(1); win(w); register(w);
    const c = (hub as unknown as { client: EventEmitter }).client;
    const s = (id: string) => ({ ...term(id), session: { sessionId: id, state: 'done', lastMessageAt: 1 } }) as unknown as TerminalInfo;
    c.emit('terminals', [s('a'), s('b')]);
    hub.installIpc();
    hub.settings = () => ({ ...DEFAULT_SETTINGS, keepClosedSessions: true });
    await handler(IPC.termKill)({ sender: w }, 'a');
    await hub.closeAutomatedSession('b');
    expect(kills()).toEqual([{ t: 'kill', id: 'a' }, { t: 'kill', id: 'b' }]);
  });

  // A window closing stops its project's terminals: sessions come back under Resume.
  // atelierd decides which have something to give back: a session, or a resume whose Claude hasn't started yet (main's
  // list may not show its session yet).
  test('stopProject kills the project’s terminals once, all with resumable; never another project’s', async () => {
    const { hub, client } = setup();
    const kills = () => (vi.mocked(client.request).mock.calls as unknown as [{ t: string }][]).filter(([m]) => m.t === 'kill').map(([m]) => m);
    const c = (hub as unknown as { client: EventEmitter }).client;
    const session = { ...term('s'), session: { sessionId: 'x', state: 'idle' } } as unknown as TerminalInfo;
    c.emit('terminals', [session, term('sh'), term('other', '/q')]);
    await hub.stopProject('/p');
    await hub.stopProject('/p');
    expect(kills()).toEqual([{ t: 'kill', id: 's', resumable: true }, { t: 'kill', id: 'sh', resumable: true }]);
  });

  test('stopProject: one terminal’s kill failing doesn’t keep the others running', async () => {
    const { hub, client } = setup();
    const c = (hub as unknown as { client: EventEmitter }).client;
    c.emit('terminals', [term('a'), term('b')]);
    vi.mocked(client.request).mockRejectedValueOnce(new Error('unknown terminal'));
    await expect(hub.stopProject('/p')).resolves.toBeUndefined();
    expect((vi.mocked(client.request).mock.calls as unknown as [{ t: string; id: string }][]).map(([m]) => m.id)).toEqual(['a', 'b']);
  });

  test('there is no "close many" handler any more (tabs only close tabs)', () => {
    const { hub } = setup();
    hub.installIpc();
    expect((IPC as Record<string, string>).termCloseMany).toBeUndefined();
  });
});

describe('the Claude Code signals notebook', () => {
  beforeEach(() => { fake.windows.clear(); });
  const handler = (channel: string) => {
    const call = (vi.mocked(ipcMain.handle).mock.calls as unknown as [string, (e: unknown, arg?: unknown) => unknown][]).findLast((c) => c[0] === channel);
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1];
  };
  const book = { lastVersion: '2.1.320', since: 1, entries: [{ kind: 'notification', event: 'Notification', value: 'quota_new_thing', version: '2.1.320', first: 1, last: 1, count: 1 }] };
  const sent = (w: Wc) => w.send.mock.calls.filter((c) => c[0] === IPC.evClaudeSignals).map((c) => c[1]);

  test("atelierd's book is kept and sent to every window; a window asks for it; daemonState says it is available", async () => {
    const { hub, register, client } = setup();
    const a = wc(1); win(a); register(a, '/p');
    const b = wc(2); win(b); register(b, '/q');
    hub.installIpc();
    expect(await handler(IPC.claudeSignals)({ sender: a })).toBeNull();
    client.emit('signals', book);
    expect(sent(a)).toEqual([book]);
    expect(sent(b)).toEqual([book]);
    expect(await handler(IPC.claudeSignals)({ sender: b })).toEqual(book);
    expect(hub.daemonState().signalsAvailable).toBe(true);
  });

  test('without the capability: null, nothing sent to atelierd, and daemonState says so', async () => {
    const { hub, register, client } = setup();
    (client as unknown as { hasCapability: (c: string) => boolean }).hasCapability = (cap) => cap !== 'signals';
    const a = wc(1); win(a); register(a);
    hub.installIpc();
    client.emit('signals', book);
    expect(await handler(IPC.claudeSignals)({ sender: a })).toBeNull();
    await handler(IPC.claudeSignalsClear)({ sender: a });
    expect(client.request).not.toHaveBeenCalled();
    expect(hub.daemonState().signalsAvailable).toBe(false);
  });

  test('Clear asks atelierd; a connection lost forgets the book (the next atelierd may be another one)', async () => {
    const { hub, register, client } = setup();
    const a = wc(1); win(a); register(a);
    hub.installIpc();
    client.emit('signals', book);
    await handler(IPC.claudeSignalsClear)({ sender: a });
    expect(client.request).toHaveBeenCalledWith({ t: 'signalsClear' });
    client.emit('status', 'disconnected');
    expect(await handler(IPC.claudeSignals)({ sender: a })).toBeNull();
  });

  test('both take no argument; an unknown sender is refused', async () => {
    const { hub, register, client } = setup();
    const a = wc(1); win(a); register(a);
    hub.installIpc();
    client.emit('signals', book);
    await expect(async () => handler(IPC.claudeSignals)({ sender: a }, { x: 1 })).rejects.toThrow();
    await expect(async () => handler(IPC.claudeSignalsClear)({ sender: a }, 'all')).rejects.toThrow();
    await expect(async () => handler(IPC.claudeSignals)({ sender: wc(9) })).rejects.toThrow('unauthorized sender');
    expect(client.request).not.toHaveBeenCalled();
  });
});

describe("atelierd's guarded submit", () => {
  const capable = (client: unknown, on: boolean) => {
    (client as { hasCapability: (c: string) => boolean }).hasCapability = (cap) => (cap === 'submit-guard' ? on : true);
  };

  test('without the capability guardedSubmit is unsupported and sends nothing', async () => {
    const { hub, client } = setup();
    capable(client, false);
    expect(hub.canGuardSubmit()).toBe(false);
    expect(await hub.guardedSubmit('t1', 4)).toBe('unsupported');
    expect(client.request).not.toHaveBeenCalled();
  });

  test('with the capability it sends submit with the id and the seq, and maps sent, waiting and not-found', async () => {
    const { hub, client } = setup();
    capable(client, true);
    expect(hub.canGuardSubmit()).toBe(true);
    client.request.mockResolvedValueOnce({ sent: true });
    expect(await hub.guardedSubmit('t1', 4)).toBe('sent');
    expect(client.request).toHaveBeenCalledWith({ t: 'submit', id: 't1', sinceSeq: 4 });
    client.request.mockRejectedValueOnce(new Error('waiting'));
    expect(await hub.guardedSubmit('t1', 5)).toBe('waiting');
    client.request.mockRejectedValueOnce(new Error('not-found'));
    expect(await hub.guardedSubmit('t1', 6)).toBe('gone');
    client.request.mockRejectedValueOnce(new Error('atelierd disconnected'));
    expect(await hub.guardedSubmit('t1', 7)).toBe('waiting');
    client.request.mockRejectedValueOnce(new Error('atelierd not responding'));
    expect(await hub.guardedSubmit('t1', 8)).toBe('waiting');
  });
});

// Moving a terminal to another project's window.
describe('a terminal moved to another project\'s window', () => {
  beforeEach(() => { fake.windows.clear(); });

  test('rehomed: the old project\'s windows stop watching it at once (no output, no input), atelierd keeps its listener', async () => {
    const { hub, register, client } = setup();
    const { ipcMain } = await import('electron');
    vi.mocked(ipcMain.handle).mockClear(); vi.mocked(ipcMain.on).mockClear();
    hub.installIpc();
    const handler = (mock: unknown, channel: string) => (mock as { mock: { calls: [string, (e: unknown, arg: unknown) => unknown][] } }).mock.calls.find((c) => c[0] === channel)![1];
    const a = wc(1); win(a); register(a, '/p');
    client.emit('terminals', [term('t1', '/p')]);
    const first = handler(ipcMain.handle, IPC.termAttach)({ sender: { id: 1 } }, 't1') as Promise<void>;
    await Promise.resolve();
    client.emit('snapshot', 't1', 'screen');
    await first;
    client.emit('data', 't1', 'one');
    expect(a.send.mock.calls.filter((c) => c[0] === IPC.evData)).toHaveLength(1);
    client.request.mockClear();
    hub.rehomed('t1', '/q');
    client.emit('data', 't1', 'two');
    expect(a.send.mock.calls.filter((c) => c[0] === IPC.evData)).toHaveLength(1);
    expect(client.request.mock.calls.map((c) => ((c as unknown[])[0] as { t?: string } | undefined)?.t)).not.toContain('detach');
  });

  test('a moved terminal\'s session resumed in its new window: the reply goes through onResumed (its home)', async () => {
    const { hub, register, client } = setup();
    const { ipcMain } = await import('electron');
    vi.mocked(ipcMain.handle).mockClear();
    hub.installIpc();
    const handler = (channel: string) => vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === channel)![1] as (e: unknown, arg: unknown) => Promise<TerminalInfo>;
    const b = wc(2); win(b); register(b, '/q');
    client.emit('resumables', [{ id: 'old', projectRoot: '/q', cwd: '/p', title: 'x', color: '#fff', sessionId: '0b5c8f0e-1111-4222-8333-944455556666', endedAt: 1 }]);
    client.request.mockResolvedValue(term('new', '/p') as never);
    hub.onResumed = (oldId, info) => (oldId === 'old' ? { ...info, projectRoot: '/q' } : info);
    const info = await handler(IPC.termResume)({ sender: { id: 2 } }, { id: 'old', cols: 80, rows: 24 });
    expect(info.projectRoot).toBe('/q');
    expect(hub.allTerminals().find((t) => t.id === 'new')?.projectRoot).toBe('/q');
  });
});

describe('a turn interrupted before Claude wrote anything', () => {
  beforeEach(() => { fake.windows.clear(); });
  afterEach(() => { vi.useRealTimers(); });

  /**
   * Fake time in steps, with real turns of the event loop in between. A settings read the key started (real I/O)
   * finishes first, however slow the disk: otherwise fake seconds could pass before it and end the check early.
   */
  const pass = async (ms: number) => {
    await Promise.allSettled(settingsReads.reads.splice(0));
    for (let t = 0; t < ms; t += 50) {
      await vi.advanceTimersByTimeAsync(50);
      await new Promise((r) => setImmediate(r));
    }
  };

  /**
   * A running session (its account's settings.json, its folder's .claude/settings.local.json as given) in a window that
   * shows it, or in none.
   */
  async function interrupted(o: { settings?: object; local?: object; shown?: boolean; extra?: boolean } = {}) {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const configDir = mkdtempSync(join(tmpdir(), 'atl-claude-'));
    if (o.settings) writeFileSync(join(configDir, 'settings.json'), JSON.stringify(o.settings));
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'atl-prj-')));
    // With `extra`, the session works in an extra folder of the window, which holds the local settings.
    const extra = o.extra ? realpathSync(mkdtempSync(join(tmpdir(), 'atl-prjx-'))) : null;
    const folder = extra ?? project;
    if (o.local) { mkdirSync(join(folder, '.claude')); writeFileSync(join(folder, '.claude', 'settings.local.json'), JSON.stringify(o.local)); }
    const scope = new WindowScope();
    if (extra) scope.set(project, [{ path: extra, color: 3 }]);
    const { hub, register, client } = setup(scope);
    vi.mocked(ipcMain.handle).mockClear(); vi.mocked(ipcMain.on).mockClear();
    hub.installIpc();
    const on = (channel: string) => vi.mocked(ipcMain.on).mock.calls.find((c) => c[0] === channel)![1] as (e: unknown, arg: unknown) => void;
    const handle = (channel: string) => vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === channel)![1] as (e: unknown, arg: unknown) => Promise<void>;
    const w = wc(1); win(w); register(w, project);
    client.emit('status', 'connected');
    const running = { ...term('a', project), cwd: folder, configDir, session: { sessionId: 's', state: 'running', title: null, activity: null, contextPct: null, unread: false, updatedAt: Date.now() } } as TerminalInfo;
    client.emit('terminals', [running]);
    if (o.shown !== false) {
      const attached = handle(IPC.termAttach)({ sender: { id: 1 } }, 'a');
      await Promise.resolve();
      client.emit('snapshot', 'a', 'screen');
      await attached;
    }
    const type = (data: string) => on(IPC.termInput)({ sender: { id: 1 } }, { id: 'a', data });
    const state = () => hub.allTerminals()[0]!.session!.state;
    return { hub, client, type, state };
  }

  test('Esc, Claude puts the prompt back and goes quiet with no hook: ready ~1.5 s later; the next prompt is its own state', async () => {
    const { hub, client, type, state } = await interrupted();
    type('\x1b');
    client.emit('data', 'a', '\x1b[2K> fix the test');
    await pass(1000);
    expect(state()).toBe('running');
    await pass(1000);
    expect(state()).toBe('idle');
    type('\r');
    client.emit('terminals', [{ ...hub.allTerminals()[0]!, session: { sessionId: 's', state: 'running', title: null, activity: null, contextPct: null, unread: false, updatedAt: Date.now() + 1 } } as TerminalInfo]);
    expect(state()).toBe('running');
  });

  test('the quiet counts from the last output: a redraw 0.8 s after the key moves the check on, it waits again', async () => {
    const { client, type, state } = await interrupted();
    type('\x1b');
    await pass(800);
    client.emit('data', 'a', '\x1b[2K> fix the test');
    await pass(900);
    // 1.7 s after the key but only 0.9 s after the redraw.
    expect(state()).toBe('running');
    await pass(800);
    expect(state()).toBe('idle');
  });

  test('main cut off from atelierd right after the key (no output can come): still working', async () => {
    const { client, type, state } = await interrupted();
    type('\x1b');
    client.emit('status', 'disconnected');
    await pass(3000);
    expect(state()).toBe('running');
  });

  test('the spinner still drawing (the Esc closed a menu), reduced motion, or no window showing it: still working', async () => {
    const spinning = await interrupted();
    spinning.type('\x1b');
    for (let i = 0; i < 20; i++) { spinning.client.emit('data', 'a', '\x1b[1G✻ Thinking…'); await pass(300); }
    await pass(3000);
    expect(spinning.state()).toBe('running');
    for (const o of [{ settings: { prefersReducedMotion: true } }, { local: { prefersReducedMotion: true } }]) {
      vi.useRealTimers();
      const reduced = await interrupted(o);
      reduced.type('\x1b');
      await pass(3000);
      expect(reduced.state(), JSON.stringify(o)).toBe('running');
    }
    // A session working in an extra folder of the window: that folder's settings.
    vi.useRealTimers();
    const there = await interrupted({ local: { prefersReducedMotion: true }, extra: true });
    there.type('\x1b');
    await pass(3000);
    expect(there.state()).toBe('running');
    // Stop Run on an automated session no window shows (the only Esc that reaches a terminal with no window).
    vi.useRealTimers();
    const unseen = await interrupted({ shown: false });
    unseen.hub.interruptSession('a');
    await pass(3000);
    expect(unseen.state()).toBe('running');
  });
});

describe('the artifacts a session published', () => {
  test('ride on its terminal; a change from the hub sends the list again, an equal one does not', () => {
    const { hub, register, client } = setup();
    const w = wc(1); win(w); register(w);
    client.emit('status', 'connected');
    let list: SessionArtifact[] | undefined;
    const source = { onChange: () => {}, terminals: vi.fn(), artifacts: (id: string, sid: string) => (id === 'a' && sid === 's1' ? list : undefined) };
    hub.useArtifactHub(source);
    const a = { ...term('a'), session: { sessionId: 's1', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } } as TerminalInfo;
    client.emit('terminals', [a, term('b')]);
    // The hub follows every list atelierd sends.
    expect(source.terminals).toHaveBeenLastCalledWith([expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' })]);
    const sent = () => w.send.mock.calls.filter((c) => c[0] === IPC.evTerminals).map((c) => c[1] as TerminalInfo[]);
    expect(sent().at(-1)!.find((t) => t.id === 'a')!.artifacts).toBeUndefined();
    list = [{ url: 'https://claude.ai/artifact/Kq3vT8xYzW2mNpR5sLd9Fa', title: 'Concept board', at: 1 }];
    source.onChange();
    expect(sent().at(-1)!.find((t) => t.id === 'a')!.artifacts).toEqual(list);
    expect('artifacts' in sent().at(-1)!.find((t) => t.id === 'b')!).toBe(false);
    const n = sent().length;
    source.onChange();
    expect(sent()).toHaveLength(n);
  });
});

describe('remote viewers (a paired phone): watched like a window, with one size per terminal', () => {
  beforeEach(() => { fake.windows.clear(); });

  /**
   * A hub with one window attached to terminal 'a' at 120×40, and a phone viewer recording what it gets. `windowSized:
   * false`: the window attached it without ever giving it its size (a tab not shown since Atelier started).
   */
  async function withWindow(o: { windowAttached?: boolean; windowSized?: boolean } = {}) {
    const { hub, register, client } = setup();
    const { ipcMain } = await import('electron');
    vi.mocked(ipcMain.handle).mockClear(); vi.mocked(ipcMain.on).mockClear();
    hub.installIpc();
    const handler = (mock: unknown, channel: string) => (mock as { mock: { calls: [string, (e: unknown, arg: unknown) => unknown][] } }).mock.calls.find((c) => c[0] === channel)![1];
    const ev = { sender: { id: 1 } };
    const winAttach = () => handler(ipcMain.handle, IPC.termAttach)(ev, 'a') as Promise<void>;
    const winDetach = () => handler(ipcMain.handle, IPC.termDetach)(ev, 'a') as Promise<void>;
    const winResize = (cols: number, rows: number) => handler(ipcMain.on, IPC.termResize)(ev, { id: 'a', cols, rows });
    // `pressed`: the renderer says a key pressed in the window (or a paste there) sent it.
    const winType = (data: string, pressed = false) => handler(ipcMain.on, IPC.termInput)(ev, pressed ? { id: 'a', data, pressed: true } : { id: 'a', data });
    const w = wc(1); win(w); register(w);
    client.emit('status', 'connected');
    client.emit('terminals', [term('a'), term('b', '/q')]);
    if (o.windowAttached !== false) {
      const p = winAttach();
      await Promise.resolve();
      client.emit('snapshot', 'a', 'win screen');
      await p;
      if (o.windowSized !== false) winResize(120, 40);
    }
    const got: unknown[][] = [];
    const key = hub.addRemoteViewer({
      snapshot: (id, data, size) => got.push(['snapshot', id, data, size]),
      data: (id, data) => got.push(['data', id, data]),
      size: (id, cols, rows) => got.push(['size', id, cols, rows]),
      exit: (id) => got.push(['exit', id])
    });
    client.send.mockClear(); client.request.mockClear();
    const sent = () => client.send.mock.calls.map((c) => c[0] as Record<string, unknown>);
    const requests = () => client.request.mock.calls.map((c) => (c as unknown[])[0] as Record<string, unknown>);
    const phoneAttach = async (id = 'a', cols = 60, rows = 30, take = true) => {
      const p = hub.remoteAttach(key, id, cols, rows, take);
      await Promise.resolve();
      client.emit('snapshot', id, `screen of ${id}`);
      await p;
    };
    return { hub, client, w, key, got, sent, requests, phoneAttach, winAttach, winDetach, winResize, winType };
  }

  test('attaching resizes the terminal to the phone first, then asks atelierd for the screen; output follows in order', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }]);
    expect(t.requests()).toEqual([{ t: 'attach', id: 'a' }]);
    t.client.emit('data', 'a', 'one');
    t.client.emit('data', 'a', 'two');
    expect(t.got).toEqual([['snapshot', 'a', 'screen of a', { cols: 60, rows: 30 }], ['data', 'a', 'one'], ['data', 'a', 'two']]);
    // The window keeps its output too, and was never sent the phone's screen.
    const winData = t.w.send.mock.calls.filter((c) => c[0] === IPC.evData).map((c) => c[2]);
    expect(winData).toEqual(['one', 'two']);
    // With the size, so a window draws the terminal at it.
    expect(t.hub.remoteSized()).toEqual([{ id: 'a', cols: 60, rows: 30 }]);
  });

  test('a terminal nobody lists is refused', async () => {
    const t = await withWindow();
    await expect(t.hub.remoteAttach(t.key, 'nope', 60, 30)).rejects.toThrow(/no such terminal/);
    expect(t.requests()).toEqual([]);
  });

  test('typing in the window takes the size back for it, and the phone is told', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.client.send.mockClear();
    t.winType('l');
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 120, rows: 40 }, { t: 'input', id: 'a', data: 'l' }]);
    expect(t.got.at(-1)).toEqual(['size', 'a', 120, 40]);
    expect(t.hub.remoteSized()).toEqual([]);
    // Not typing (a focus report): no resize.
    t.client.send.mockClear();
    await t.phoneAttach();
    t.client.send.mockClear();
    t.winType('\x1b[I');
    expect(t.sent()).toEqual([{ t: 'input', id: 'a', data: '\x1b[I' }]);
  });

  test('the window\'s answers to its program leave the phone the size; a key, a paste or Shift+Enter in the window take it back', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.client.send.mockClear();
    // What the window's xterm answers by itself, through the path keys take: device attributes, status and cursor
    // reports, mode reports, colors, a status string, the window size, focus and mouse reports. Nobody typed.
    const answers = ['\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[0n', '\x1b[12;40R', '\x1b[?12;40R', '\x1b[?2004;2$y', '\x1b[4;2$y',
      '\x1b]11;rgb:1e1e/1e1e/2e2e\x1b\\', '\x1b]4;1;rgb:cdcd/0000/0000\x1b\\', '\x1bP1$r0m\x1b\\', '\x1b[8;24;80t', '\x1b[I', '\x1b[O', '\x1b[<64;10;5M'];
    for (const a of answers) t.winType(a);
    expect(t.sent()).toEqual(answers.map((data) => ({ t: 'input', id: 'a', data })));
    expect(t.got.filter((g) => g[0] === 'size')).toEqual([]);
    expect(t.hub.remoteSized()).toEqual([{ id: 'a', cols: 60, rows: 30 }]);
    // What types, from any path (dictation, a drop, Send to Terminal): each takes the size back, before what it types.
    for (const key of ['x', '\x1b[200~pasted\x1b[201~', '\x1b\r', '\r', '\x7f', '\x03']) {
      t.hub.remoteResize(t.key, 'a', 60, 30);
      t.client.send.mockClear();
      t.winType(key);
      expect(t.sent(), JSON.stringify(key)).toEqual([{ t: 'resize', id: 'a', cols: 120, rows: 40 }, { t: 'input', id: 'a', data: key }]);
    }
  });

  test('every key pressed in the window takes the size back, the ones that type nothing too; unpressed, they don\'t', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    // What xterm sends for each key the person at the Mac presses, and pastes (a lone tab, a bracketed one's start).
    const keys: Record<string, string> = {
      Tab: '\t', Up: '\x1b[A', Down: '\x1b[B', Right: '\x1b[C', Left: '\x1b[D', 'Up, application cursor keys': '\x1bOA',
      Esc: '\x1b', 'Ctrl+C': '\x03', 'Ctrl+D': '\x04', 'Ctrl+L': '\x0c', 'Ctrl+R': '\x12', Enter: '\r', letter: 'a',
      'paste of a tab': '\t', 'bracketed paste': '\x1b[200~'
    };
    for (const [name, data] of Object.entries(keys)) {
      t.hub.remoteResize(t.key, 'a', 60, 30);
      t.client.send.mockClear();
      t.winType(data, true);
      expect(t.sent(), name).toEqual([{ t: 'resize', id: 'a', cols: 120, rows: 40 }, { t: 'input', id: 'a', data }]);
      expect(t.got.at(-1), name).toEqual(['size', 'a', 120, 40]);
      expect(t.hub.remoteSized(), name).toEqual([]);
    }
    // The same navigation keys sent by no key press (the wheel over a full-screen program, a click that moves the
    // cursor): the phone keeps the size.
    t.hub.remoteResize(t.key, 'a', 60, 30);
    t.client.send.mockClear();
    for (const data of ['\x1b[A', '\x1b[B', '\x1b[C', '\x1b[D', '\x1bOA', '\t', '\x1b']) t.winType(data);
    expect(t.sent().filter((m) => m.t === 'resize')).toEqual([]);
    expect(t.hub.remoteSized()).toEqual([{ id: 'a', cols: 60, rows: 30 }]);
  });

  test('a window resize takes the size; the phone is told; the phone typing takes it back', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.client.send.mockClear();
    t.winResize(100, 30);
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 100, rows: 30 }]);
    expect(t.got.at(-1)).toEqual(['size', 'a', 100, 30]);
    t.client.send.mockClear();
    expect(t.hub.remoteInput(t.key, 'a', 'x')).toBe(true);
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }, { t: 'input', id: 'a', data: 'x' }]);
    t.client.send.mockClear();
    expect(t.hub.remoteResize(t.key, 'a', 50, 20)).toBe(true);
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 50, rows: 20 }]);
  });

  test('the phone leaving gives the window its size back; atelierd keeps the window\'s listener', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.client.send.mockClear();
    t.hub.remoteDetach(t.key, 'a');
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 120, rows: 40 }]);
    expect(t.requests()).toEqual([{ t: 'attach', id: 'a' }]);
    t.client.emit('data', 'a', 'after');
    expect(t.got.filter((g) => g[0] === 'data')).toEqual([]);
  });

  test('a phone\'s attach replaced by one that leaves the size (detach, then attach not taking it): the window has its size back and keeps it', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.hub.remoteDetach(t.key, 'a');
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }, { t: 'resize', id: 'a', cols: 120, rows: 40 }]);
    t.client.send.mockClear();
    await t.phoneAttach('a', 60, 30, false);
    // No resize: the screen comes at the window's size, and no phone owns it.
    expect(t.sent()).toEqual([]);
    expect(t.got.at(-1)).toEqual(['snapshot', 'a', 'screen of a', { cols: 120, rows: 40 }]);
    expect(t.hub.remoteSized()).toEqual([]);
    // The phone types: it takes the size, at its own.
    expect(t.hub.remoteInput(t.key, 'a', 'x')).toBe(true);
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }, { t: 'input', id: 'a', data: 'x' }]);
    expect(t.hub.remoteSized()).toEqual([{ id: 'a', cols: 60, rows: 30 }]);
  });

  test('an attach that leaves the size, to a terminal whose size Atelier doesn\'t know (a tab not shown since it started): the phone takes it, so its screen comes at the size the terminal has', async () => {
    const t = await withWindow({ windowSized: false });
    await t.phoneAttach('a', 60, 30, false);
    // A screen with no size would be drawn at the phone's own: the program's output, written at the terminal's real
    // width, then lands in a narrower one. The terminal gets the phone's size instead.
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }]);
    expect(t.got.at(-1)).toEqual(['snapshot', 'a', 'screen of a', { cols: 60, rows: 30 }]);
    expect(t.hub.remoteSized()).toEqual([{ id: 'a', cols: 60, rows: 30 }]);
    // Shown, the window gives it its size again, and the phone is told.
    t.winResize(120, 40);
    expect(t.got.at(-1)).toEqual(['size', 'a', 120, 40]);
    expect(t.hub.remoteSized()).toEqual([]);
  });

  test('the last viewer: a phone alone detaches atelierd when it leaves; a window leaving while the phone watches does not', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    await t.winDetach();
    expect(t.requests().filter((r) => r.t === 'detach')).toEqual([]);
    t.client.emit('data', 'a', 'still');
    expect(t.got.at(-1)).toEqual(['data', 'a', 'still']);
    t.hub.remoteDetach(t.key, 'a');
    expect(t.requests().filter((r) => r.t === 'detach')).toEqual([{ t: 'detach', id: 'a' }]);
  });

  test('the window gone while the phone owns nothing: the phone gets its size back', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.winResize(120, 40);
    t.client.send.mockClear();
    await t.winDetach();
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }]);
    expect(t.got.at(-1)).toEqual(['size', 'a', 60, 30]);
  });

  test('input: refused before an attach, held while one is on its way, sent after the screen', async () => {
    const t = await withWindow({ windowAttached: false });
    expect(t.hub.remoteInput(t.key, 'a', 'early')).toBe(false);
    const p = t.hub.remoteAttach(t.key, 'a', 60, 30);
    expect(t.hub.remoteInput(t.key, 'a', 'held')).toBe(true);
    expect(t.sent().filter((m) => m.t === 'input')).toEqual([]);
    await Promise.resolve();
    t.client.emit('snapshot', 'a', 'screen');
    await p;
    expect(t.sent().filter((m) => m.t === 'input')).toEqual([{ t: 'input', id: 'a', data: 'held' }]);
  });

  test('the terminal exits: the phone is told, and its watch goes', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.client.emit('exit', 'a');
    expect(t.got.at(-1)).toEqual(['exit', 'a']);
    expect(t.hub.remoteInput(t.key, 'a', 'x')).toBe(false);
    expect(t.hub.remoteSized()).toEqual([]);
  });

  test('a viewer removed (the phone\'s channel over) leaves every terminal it watched, sizes restored', async () => {
    const t = await withWindow();
    await t.phoneAttach('a');
    await t.phoneAttach('b');
    t.client.send.mockClear(); t.client.request.mockClear();
    t.hub.removeRemoteViewer(t.key);
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 120, rows: 40 }]);
    expect(t.requests()).toEqual([{ t: 'detach', id: 'b' }]);
    t.client.emit('data', 'a', 'x');
    expect(t.got.filter((g) => g[0] === 'data')).toEqual([]);
  });

  test('a viewer removed while its attach is on its way gives the size it took back; its late screen goes nowhere', async () => {
    const t = await withWindow();
    const p = t.hub.remoteAttach(t.key, 'a', 60, 30);
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }]);
    t.client.send.mockClear();
    t.hub.removeRemoteViewer(t.key);
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 120, rows: 40 }]);
    expect(t.hub.remoteSized()).toEqual([]);
    t.client.emit('snapshot', 'a', 'late screen');
    await p;
    expect(t.got).toEqual([]);
    // The window still watches the terminal: atelierd keeps its stream.
    expect(t.requests().filter((r) => r.t === 'detach')).toEqual([]);
  });

  test('an attach atelierd refuses gives the size it took back', async () => {
    const t = await withWindow();
    t.client.request.mockImplementation((async (m: { t: string }) => { if (m.t === 'attach') throw new Error('refused'); return {}; }) as never);
    await expect(t.hub.remoteAttach(t.key, 'a', 60, 30)).rejects.toThrow('refused');
    expect(t.sent()).toEqual([{ t: 'resize', id: 'a', cols: 60, rows: 30 }, { t: 'resize', id: 'a', cols: 120, rows: 40 }]);
    expect(t.hub.remoteSized()).toEqual([]);
    // A key pressed in the window has nothing to take back.
    t.client.send.mockClear();
    t.winType('x', true);
    expect(t.sent()).toEqual([{ t: 'input', id: 'a', data: 'x' }]);
  });

  test('atelierd reconnected and the phone\'s attach fails there: the terminal ends for the phone, the window gets the size', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.client.emit('status', 'disconnected');
    t.client.emit('status', 'connected');
    // The phone's attach is the first one asked (a window's starts a microtask later): refused. The window's is still
    // on its way when that happens (no screen yet): the size goes to it all the same.
    let attaches = 0;
    t.client.request.mockImplementation((async (m: { t: string }) => { if (m.t === 'attach' && ++attaches === 1) throw new Error('gone'); return {}; }) as never);
    t.client.send.mockClear();
    t.client.emit('reconnected');
    await vi.waitFor(() => expect(t.got.at(-1)).toEqual(['exit', 'a']));
    expect(attaches).toBe(2);
    expect(t.sent().at(-1)).toEqual({ t: 'resize', id: 'a', cols: 120, rows: 40 });
    expect(t.hub.remoteSized()).toEqual([]);
  });

  test('a terminal moved to another project\'s window keeps its phone', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.hub.rehomed('a', '/elsewhere');
    t.client.emit('data', 'a', 'moved');
    expect(t.got.at(-1)).toEqual(['data', 'a', 'moved']);
  });

  test('atelierd reconnected: the phone attaches again and gets a new screen, the size left to its owner', async () => {
    const t = await withWindow();
    await t.phoneAttach();
    t.winResize(120, 40);
    t.client.request.mockClear(); t.client.send.mockClear();
    t.client.emit('status', 'disconnected');
    t.client.emit('status', 'connected');
    t.client.emit('reconnected');
    await Promise.resolve();
    t.client.emit('snapshot', 'a', 'screen again');
    await Promise.resolve();
    // What atelierd has is unknown after a reconnection: the owner's own size is the best answer.
    expect(t.got.filter((g) => g[0] === 'snapshot').at(-1)).toEqual(['snapshot', 'a', 'screen again', { cols: 120, rows: 40 }]);
    expect(t.sent().filter((m) => m.t === 'resize')).toEqual([]);
  });
});

describe('createRemoteSession: New Session or New Terminal at a project\'s root, from a phone', () => {
  // A folder as this machine writes one: the command is made for its own shell.
  const work = { id: 'work', name: 'Work', dir: `${process.platform === 'win32' ? 'C:' : ''}/Users/me/.claude-work`, color: 2 };

  async function project() {
    const { mkdtempSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    initPlatform(process.platform);
    return toOut(realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-remote-'))));
  }

  test('a Claude session: the command New Session runs (default account, launch flags), cwd the root, the phone\'s size', async () => {
    try {
      const root = await project();
      const { hub, client } = setup();
      hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeModel: 'opus' });
      let req: Record<string, unknown> = {};
      client.request.mockImplementation((async (build: () => unknown) => { req = build() as Record<string, unknown>; return term('n1', root); }) as never);
      const info = await hub.createRemoteSession({ project: root, kind: 'claude', cols: 60, rows: 30 });
      expect(info.id).toBe('n1');
      expect(req).toMatchObject({ t: 'create', projectRoot: root, cwd: root, cols: 60, rows: 30 });
      expect(String(req.command)).toMatch(/^claude\b.*--model opus/);
      expect(hub.allTerminals().map((x) => x.id)).toContain('n1');
    } finally { resetPlatformForTests(); }
  });

  test('a project with its own account and model: those, unless the phone names an account', async () => {
    try {
      const root = await project();
      const { hub, client } = setup();
      hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeModel: 'opus', claudeAccounts: { ...DEFAULT_SETTINGS.claudeAccounts, list: [...DEFAULT_SETTINGS.claudeAccounts.list, work] },
        projects: { [root]: { account: 'work', model: 'haiku' } } });
      let req: Record<string, unknown> = {};
      client.request.mockImplementation((async (build: () => unknown) => { req = build() as Record<string, unknown>; return term('n3', root); }) as never);
      await hub.createRemoteSession({ project: root, kind: 'claude', cols: 60, rows: 30 });
      expect(String(req.command)).toMatch(/\.claude-work.*--model haiku/);
      await hub.createRemoteSession({ project: root, kind: 'claude', cols: 60, rows: 30, account: 'default' });
      expect(String(req.command)).toMatch(/^claude\b.*--model haiku/);
    } finally { resetPlatformForTests(); }
  });

  test('a window of such a project: its new sessions, and its past conversations resumed, start the same way', async () => {
    try {
      const root = await project();
      const { hub, register, client } = setup();
      hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeModel: 'opus', claudeAccounts: { ...DEFAULT_SETTINGS.claudeAccounts, list: [...DEFAULT_SETTINGS.claudeAccounts.list, work] },
        projects: { [root]: { account: 'work', model: 'haiku' } } });
      vi.mocked(ipcMain.handle).mockClear();
      hub.installIpc();
      const w = wc(1); win(w); register(w, root);
      const call = (channel: string, arg: unknown) => vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === channel)![1]({ sender: { id: 1 } } as never, arg);
      let req: Record<string, unknown> = {};
      client.request.mockImplementation((async (build: () => unknown) => { req = build() as Record<string, unknown>; return term('n4', root); }) as never);
      await call(IPC.termCreateSession, { cols: 80, rows: 24 });
      expect(String(req.command)).toMatch(/\.claude-work.*--model haiku/);
      const sessionId = '9a1d2e3f-0000-4000-8000-000000000001';
      (hub as unknown as { history: { find: unknown } }).history.find = async () => ({ sessionId, title: 'Past', cwd: root, branch: null, at: 1, prompt: '' });
      await call(IPC.claudeResume, { sessionId, cols: 80, rows: 24 });
      expect(String(req.command)).toMatch(new RegExp(`--resume '${sessionId}'.*--model haiku`));
    } finally { resetPlatformForTests(); }
  });

  test('a terminal: no command, the default profile', async () => {
    try {
      const root = await project();
      const { hub, client } = setup();
      let req: Record<string, unknown> = {};
      client.request.mockImplementation((async (build: () => unknown) => { req = build() as Record<string, unknown>; return term('n2', root); }) as never);
      await hub.createRemoteSession({ project: root, kind: 'terminal', cols: 80, rows: 24 });
      expect(req).toMatchObject({ t: 'create', projectRoot: root, cwd: root, cols: 80, rows: 24 });
      expect(req.command).toBeUndefined();
    } finally { resetPlatformForTests(); }
  });

  test('a project folder that is gone is refused before atelierd is asked', async () => {
    const { hub, client } = setup();
    await expect(hub.createRemoteSession({ project: '/nonexistent/atl-remote-project', kind: 'claude', cols: 80, rows: 24 })).rejects.toThrow();
    expect(client.request).not.toHaveBeenCalled();
  });
});

describe('onShown: every change of the list windows get', () => {
  test('an atelierd list, a terminal just created, and the work recomputed between lists', async () => {
    const { hub, client } = setup();
    let calls = 0;
    const off = hub.onShown(() => { calls++; });
    client.emit('status', 'connected');
    client.emit('terminals', [term('a')]);
    expect(calls).toBe(1);
    const scans = { onChange: (_s: unknown) => {}, update: vi.fn() };
    hub.useWorkHub(scans as never);
    const withWork = { ...term('a'), session: { sessionId: 's', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, background: { items: [{ kind: 'shell', id: 'b1', label: 'npm run dev', startedAt: 0 }], crons: [] } } } as unknown as TerminalInfo;
    client.emit('terminals', [withWork]);
    expect(calls).toBe(2);
    client.request.mockResolvedValueOnce(term('b') as never);
    const { mkdtempSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-shown-')));
    await hub.createRemoteSession({ project: root, kind: 'terminal', cols: 80, rows: 24 });
    expect(calls).toBe(3);
    off();
    client.emit('terminals', [term('a')]);
    expect(calls).toBe(3);
  });
});

describe('what a paired phone lists besides the terminals', () => {
  test('a terminal launched as a Claude session is starting until its session arrives, 30 s at most', async () => {
    const { mkdtempSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-starting-')));
    const { hub, client } = setup();
    client.request.mockResolvedValueOnce(term('c1', root) as never);
    await hub.createRemoteSession({ project: root, kind: 'claude', cols: 80, rows: 24 });
    client.request.mockResolvedValueOnce({ ...term('p1', root), foreground: 'zsh' } as never);
    await hub.createRemoteSession({ project: root, kind: 'terminal', cols: 80, rows: 24 });
    const now = Date.now();
    expect([...hub.startingIds(now)]).toEqual(['c1']);
    expect([...hub.startingIds(now + 30_000)]).toEqual([]);
    client.request.mockResolvedValueOnce(term('c2', root) as never);
    await hub.createRemoteSession({ project: root, kind: 'claude', cols: 80, rows: 24 });
    client.emit('terminals', [{ ...term('c2', root), session: { sessionId: 's', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } }]);
    expect([...hub.startingIds()]).toEqual([]);
  });

  test('the starting sessions are forgotten once they stop mattering, with nobody asking for them (no phone)', async () => {
    const { mkdtempSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-starting-')));
    const { hub, client } = setup();
    const launching = () => [...(hub as unknown as { launching: Map<string, number> }).launching.keys()];
    const session = { sessionId: 's', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 };
    for (const id of ['c1', 'c2', 'c3']) {
      client.request.mockResolvedValueOnce(term(id, root) as never);
      await hub.createRemoteSession({ project: root, kind: 'claude', cols: 80, rows: 24 });
    }
    expect(launching()).toEqual(['c1', 'c2', 'c3']);
    // c1's Claude started; c2's terminal ended.
    client.emit('terminals', [{ ...term('c1', root), session }, term('c2', root), term('c3', root)]);
    client.emit('exit', 'c2');
    expect(launching()).toEqual(['c3']);
    // c3's Claude never started: past the 30 s a start may take, the next list forgets it.
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 30_000);
    try {
      client.emit('terminals', [{ ...term('c1', root), session }, term('c3', root)]);
    } finally { clock.mockRestore(); }
    expect(launching()).toEqual([]);
  });

  test('the attributions sent again, from atelierd or the app\'s Bash ones, are a change a phone\'s counts follow', () => {
    const { hub, client } = setup();
    let calls = 0;
    hub.onAttributions = () => { calls++; };
    client.emit('attributions', [{ path: '/p/a.ts', terminalId: 't1', sessionId: 's', color: '#fff', title: 't1', at: 1 }]);
    expect(calls).toBe(1);
    hub.refreshAttributions();
    expect(calls).toBe(2);
  });

  test('resumables and usage as atelierd last sent them; a new resumables list is a change phones see', () => {
    const { hub, client } = setup();
    let calls = 0;
    hub.onShown(() => { calls++; });
    const r = { id: 'r1', projectRoot: '/p', cwd: '/p', title: 'R', color: '#fff', sessionId: 's1', endedAt: 1 };
    client.emit('resumables', [r]);
    expect(hub.allResumables()).toEqual([r]);
    expect(calls).toBe(1);
    const u = [{ configDir: '/c', usage: { fiveHour: null, sevenDay: null, updatedAt: 1 } }];
    client.emit('usageByConfigDir', u);
    expect(hub.usageList()).toEqual(u);
  });
});

describe('a paired phone\'s actions on rows, as Atelier\'s own', () => {
  async function project() {
    const { mkdtempSync, realpathSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    initPlatform(process.platform);
    return toOut(realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-actions-'))));
  }
  const handler = (channel: string) => {
    const call = (vi.mocked(ipcMain.handle).mock.calls as unknown as [string, (e: unknown, arg: unknown) => unknown][]).findLast((c) => c[0] === channel);
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1];
  };
  const waiting = (id: string, root = '/p') => ({ ...term(id, root), session: { sessionId: `s-${id}`, state: 'waiting', waitingFor: 'permission', title: null, activity: 'waiting: Bash npm test', contextPct: null, unread: false, updatedAt: 1 } }) as unknown as TerminalInfo;

  test('answer: the key goes to the session as typed, seen by the interrupt watch', () => {
    const { hub, client } = setup();
    client.emit('terminals', [waiting('w')]);
    hub.answerKey('w', '2');
    hub.answerKey('w', '\x1b');
    expect(client.send.mock.calls.map((c) => c[0])).toEqual([{ t: 'input', id: 'w', data: '2' }, { t: 'input', id: 'w', data: '\x1b' }]);
  });

  test('a session\'s screen as text, through an attach atelierd answers with it; detached again when nobody watches it', async () => {
    const { hub, client } = setup();
    client.emit('terminals', [waiting('w')]);
    client.request.mockImplementation((async (m: { t: string; id: string }) => {
      if (m.t === 'attach') queueMicrotask(() => client.emit('snapshot', m.id, 'Do you want to proceed?\r\n\x1b[1m❯\x1b[0m 1. Yes\r\n  2. No'));
      return {};
    }) as never);
    const lines = await hub.permissionScreen('w');
    expect(lines.filter(Boolean)).toEqual(['Do you want to proceed?', '❯ 1. Yes', '  2. No']);
    expect((client.request.mock.calls as unknown as unknown[][]).map((c) => c[0])).toEqual([{ t: 'attach', id: 'w' }, { t: 'detach', id: 'w' }]);
    await expect(hub.permissionScreen('gone')).rejects.toThrow();
  });

  test('screenView reads the screen through its own attach, as permissionScreen does', async () => {
    const { hub, client } = setup();
    client.emit('terminals', [waiting('w')]);
    client.request.mockImplementation((async (m: { t: string; id: string }) => {
      if (m.t === 'attach') queueMicrotask(() => client.emit('snapshot', m.id, '\x1b[2mdim\x1b[0m bright'));
      return {};
    }) as never);
    const view = await hub.screenView('w');
    expect(view.lines[0]).toBe('dim bright');
    expect(view.undimmed[0]).toBe('    bright');
    expect((client.request.mock.calls as unknown as unknown[][]).map((c) => c[0])).toEqual([{ t: 'attach', id: 'w' }, { t: 'detach', id: 'w' }]);
  });

  test('windowShows: true only while a window is attached', async () => {
    const { hub, register, client } = setup();
    const w = wc(1); win(w); register(w);
    client.emit('terminals', [waiting('w')]);
    hub.installIpc();
    const call = (kind: 'handle' | 'on', channel: string) => (vi.mocked(ipcMain[kind]).mock.calls as unknown as [string, (e: unknown, arg: unknown) => unknown][]).findLast((c) => c[0] === channel)![1];
    expect(hub.windowShows('w')).toBe(false);
    // A phone alone is not a window.
    const key = hub.addRemoteViewer({ snapshot: () => {}, data: () => {}, size: () => {}, exit: () => {} } as never);
    const phone = hub.remoteAttach(key, 'w', 80, 24);
    client.emit('snapshot', 'w', 'screen');
    await phone;
    expect(hub.windowShows('w')).toBe(false);
    const attached = call('handle', IPC.termAttach)({ sender: w }, 'w') as Promise<void>;
    await Promise.resolve();
    client.emit('snapshot', 'w', 'screen');
    await attached;
    expect(hub.windowShows('w')).toBe(true);
    // The window goes, the phone stays.
    await (call('handle', IPC.termDetach)({ sender: w }, 'w') as Promise<void>);
    expect(hub.windowShows('w')).toBe(false);
  });

  test('lastWindowInput: a window\'s typing, not its terminal reports, nor a phone\'s', async () => {
    vi.useFakeTimers();
    try {
      const { hub, register, client } = setup();
      const w = wc(1); win(w); register(w);
      client.emit('terminals', [waiting('w')]);
      hub.installIpc();
      const call = (kind: 'handle' | 'on', channel: string) => (vi.mocked(ipcMain[kind]).mock.calls as unknown as [string, (e: unknown, arg: unknown) => unknown][]).findLast((c) => c[0] === channel)![1];
      const attached = call('handle', IPC.termAttach)({ sender: w }, 'w') as Promise<void>;
      await Promise.resolve();
      client.emit('snapshot', 'w', 'screen');
      await attached;
      const input = (data: string, pressed = false) => call('on', IPC.termInput)({ sender: w }, pressed ? { id: 'w', data, pressed: true } : { id: 'w', data });
      expect(hub.lastWindowInput('w')).toBe(0);
      vi.setSystemTime(10_000);
      // A reply the terminal gives its program (cursor position report, device attributes) is not typing.
      input('\x1b[1;1R');
      input('\x1b[?1;2c');
      expect(hub.lastWindowInput('w')).toBe(0);
      input('a');
      expect(hub.lastWindowInput('w')).toBe(10_000);
      // A key that types nothing counts when the renderer says it was pressed.
      vi.setSystemTime(20_000);
      input('\x1b[1;1R', true);
      expect(hub.lastWindowInput('w')).toBe(20_000);
      // A phone's input is not a window's.
      vi.setSystemTime(30_000);
      const key = hub.addRemoteViewer({ snapshot: () => {}, data: () => {}, size: () => {}, exit: () => {} } as never);
      const phone = hub.remoteAttach(key, 'w', 80, 24);
      client.emit('snapshot', 'w', 'screen');
      await phone;
      expect(hub.remoteInput(key, 'w', 'hello')).toBe(true);
      expect(hub.lastWindowInput('w')).toBe(20_000);
      // Forgotten when the terminal exits.
      client.emit('exit', 'w');
      expect(hub.lastWindowInput('w')).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('what a session is at, in other words for the windows: sent again when those alone change; nobody else hears them', () => {
    const { hub, register, client } = setup();
    hub.installIpc();
    const one = wc(1), two = wc(2); win(one); win(two); register(one, '/p'); register(two, '/q');
    const running = (id: string, root: string) => ({ ...term(id, root), session: { ...waiting(id).session!, state: 'running', waitingFor: null, activity: 'edit total.ts' } }) as TerminalInfo;
    const lists = (w: typeof one) => (w.send.mock.calls as unknown as [string, TerminalInfo[]][]).filter((c) => c[0] === IPC.evTerminals).map(([, l]) => l.map((t) => t.session!.activity));
    let words = 'Editing total.ts';
    const given: string[][] = [], heard: (string | null)[] = [];
    hub.words = { apply: (l) => { given.push(l.map((t) => t.id)); return l.map((t) => ({ ...t, session: { ...t.session!, activity: `${t.id}: ${words}` } })); } };
    hub.onTerminals(() => { heard.push(hub.allTerminals()[0]!.session!.activity); });
    hub.wordsChanged();
    expect(given).toEqual([]);
    client.emit('status', 'connected');
    client.emit('terminals', [running('a', '/p'), running('b', '/q')]);
    words = 'Writing the answer';
    hub.wordsChanged(); hub.wordsChanged();
    expect([lists(one), lists(two)]).toEqual([[['a: Editing total.ts'], ['a: Writing the answer']], [['b: Editing total.ts'], ['b: Writing the answer']]]);
    // Whole lists, whoever they are for: what is said of a session doesn't depend on who asks.
    expect(given.every((ids) => ids.join() === 'a,b')).toBe(true);
    const asked = (vi.mocked(ipcMain.handle).mock.calls.filter(([c]) => c === IPC.termList).at(-1)![1] as (e: unknown) => TerminalInfo[])({ sender: two });
    expect(asked.map((t) => t.session!.activity)).toEqual(['b: Writing the answer']);
    expect([heard, hub.allTerminals().map((t) => t.session!.activity)]).toEqual([['edit total.ts'], ['edit total.ts', 'edit total.ts']]);
    // atelierd is gone: nothing is sent.
    client.emit('status', 'disconnected');
    words = 'Thinking';
    hub.wordsChanged();
    expect(lists(one)).toHaveLength(2);
  });

  test('a session that is over: the windows are told, and nobody else', () => {
    const { hub, register, client } = setup(), w = wc(1), over = { sessionId: 's1', title: 'Fix the cart', cwd: '/p' }, told = { is: false };
    win(w); register(w);
    client.emit('status', 'connected');
    hub.last = { apply: (list: TerminalInfo[]) => (told.is ? list.map((t) => ({ ...t, over })) : list) } as unknown as typeof hub.last;
    const lists = () => w.send.mock.calls.filter((c) => c[0] === IPC.evTerminals).map((c) => (c[1] as TerminalInfo[])[0]!.over);
    client.emit('terminals', [term('a')]);
    told.is = true;
    hub.wordsChanged();
    expect([lists(), hub.allTerminals()[0]!.over]).toEqual([[undefined, over], undefined]);
  });

  test('a request drawn over a message left in the prompt: the windows are told it waits for that, until it is gone', async () => {
    vi.useFakeTimers();
    try {
      const { hub, register, client } = setup();
      const w = wc(1); win(w); register(w);
      let screen = ['  Do you want to proceed?', '   1. Yes', '   2. No', '  Send or clear your message to answer · ctrl+s to stash', '❯ and then fix'];
      client.request.mockImplementation((async (m: { t: string; id: string }) => {
        if (m.t === 'attach') queueMicrotask(() => client.emit('snapshot', m.id, screen.join('\r\n')));
        return {};
      }) as never);
      const running = { ...waiting('w'), session: { ...waiting('w').session!, state: 'running', waitingFor: null, activity: null } } as TerminalInfo;
      client.emit('terminals', [running]);
      hub.answerKey('w', 'and then fix');
      client.emit('terminals', [waiting('w')]);
      const held = () => (w.send.mock.calls as unknown as [string, TerminalInfo[]][]).filter((c) => c[0] === IPC.evTerminals).at(-1)![1][0]!.session!.held;
      expect(held()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(600);
      expect(held()).toBe(true);
      screen = ['  Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '  Esc to cancel'];
      hub.answerKey('w', '\x15');
      await vi.advanceTimersByTimeAsync(600);
      expect(held()).toBeUndefined();
    } finally { vi.useRealTimers(); }
  });

  test('a screen later than the read waits for: atelierd\'s attach goes again, unless a window watches the terminal', async () => {
    vi.useFakeTimers();
    try {
      const { hub, register, client } = setup();
      client.emit('terminals', [waiting('w'), waiting('v')]);
      const requests = () => (client.request.mock.calls as unknown as unknown[][]).map((c) => c[0]);
      // atelierd takes the attach and sends no screen in time.
      const read = hub.permissionScreen('w');
      const failed = expect(read).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(5000);
      await failed;
      expect(requests()).toEqual([{ t: 'attach', id: 'w' }, { t: 'detach', id: 'w' }]);
      // Its screen arriving late changes nothing more.
      client.emit('snapshot', 'w', 'late');
      expect(requests()).toHaveLength(2);
      // A terminal a window watches keeps atelierd's stream.
      const w = wc(1); win(w); register(w);
      client.request.mockImplementation((async (m: { t: string; id: string }) => {
        if (m.t === 'attach' && m.id === 'v' && !requests().some((r) => (r as { t: string }).t === 'detach' && (r as { id: string }).id === 'v')) queueMicrotask(() => client.emit('snapshot', m.id, 'screen'));
        return {};
      }) as never);
      hub.installIpc();
      const attach = (vi.mocked(ipcMain.handle).mock.calls as unknown as [string, (e: unknown, arg: unknown) => Promise<void>][]).findLast((c) => c[0] === IPC.termAttach)![1];
      await attach({ sender: w }, 'v');
      client.request.mockClear();
      client.request.mockImplementation((async () => ({})) as never);
      const second = hub.permissionScreen('v');
      const failed2 = expect(second).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(5000);
      await failed2;
      expect(requests()).toEqual([{ t: 'attach', id: 'v' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a screen read while a window watches the terminal leaves its stream alone (no detach)', async () => {
    const { hub, register, client } = setup();
    const w = wc(1); win(w); register(w);
    client.emit('terminals', [waiting('w')]);
    client.request.mockImplementation((async (m: { t: string; id: string }) => {
      if (m.t === 'attach') queueMicrotask(() => client.emit('snapshot', m.id, '❯ 1. Yes'));
      return {};
    }) as never);
    hub.installIpc();
    const attach = (vi.mocked(ipcMain.handle).mock.calls as unknown as [string, (e: unknown, arg: unknown) => Promise<void>][]).findLast((c) => c[0] === IPC.termAttach)![1];
    await attach({ sender: w }, 'w');
    client.request.mockClear();
    expect((await hub.permissionScreen('w')).filter(Boolean)).toEqual(['❯ 1. Yes']);
    expect((client.request.mock.calls as unknown as unknown[][]).map((c) => c[0])).toEqual([{ t: 'attach', id: 'w' }]);
  });

  test('rename: as the row\'s Rename (trimmed, control characters out, "" gives the automatic name back, the same name is nothing)', async () => {
    const { hub, client } = setup();
    client.emit('terminals', [term('a')]);
    await hub.renameRemote('a', '  Fix\tthe login  ');
    await hub.renameRemote('a', '');
    await hub.renameRemote('a', 'a');
    expect((client.request.mock.calls as unknown as unknown[][]).map((c) => c[0])).toEqual([{ t: 'rename', id: 'a', name: 'Fix the login' }, { t: 'rename', id: 'a', name: null }]);
    await expect(hub.renameRemote('gone', 'x')).rejects.toThrow();
  });

  test('close: what closing its tab does, "Keep closed sessions under Resume" included; once', async () => {
    const { hub, client } = setup();
    const withSession = (id: string) => ({ ...term(id), session: { sessionId: id, state: 'done', lastMessageAt: 1 } }) as unknown as TerminalInfo;
    client.emit('terminals', [withSession('s'), withSession('k')]);
    await hub.closeRemote('s');
    hub.settings = () => ({ ...DEFAULT_SETTINGS, keepClosedSessions: true });
    await hub.closeRemote('k');
    await hub.closeRemote('k');
    expect((client.request.mock.calls as unknown as unknown[][]).map((c) => c[0])).toEqual([{ t: 'kill', id: 's' }, { t: 'kill', id: 'k', resumable: true }]);
    await expect(hub.closeRemote('gone')).rejects.toThrow();
  });

  test('resume and dismiss: a listed resumable of any project, as Resume and Dismiss do; the new terminal starts as a session', async () => {
    try {
      const root = await project();
      const { hub, client } = setup();
      const r = { id: 'r1', projectRoot: root, cwd: root, title: 'Old', color: '#fff', sessionId: '0b5c8f0e-1111-4222-8333-944455556666', endedAt: 1 };
      client.emit('resumables', [r]);
      let req: Record<string, unknown> = {};
      client.request.mockImplementation((async (build: unknown) => { req = (typeof build === 'function' ? build() : build) as Record<string, unknown>; return req.t === 'resume' ? term('n1', root) : {}; }) as never);
      const info = await hub.resumeRemote('r1', 70, 30);
      expect(req).toMatchObject({ t: 'resume', id: 'r1', cols: 70, rows: 30 });
      expect(info.id).toBe('n1');
      expect([...hub.startingIds()]).toContain('n1');
      await hub.dismissRemote('r1');
      expect(req).toEqual({ t: 'dismiss', id: 'r1' });
      await expect(hub.resumeRemote('nope', 70, 30)).rejects.toThrow();
      await expect(hub.dismissRemote('nope')).rejects.toThrow();
    } finally { resetPlatformForTests(); }
  });

  test('resume: with the launch flags of its account and the chat\'s bridge, where atelierd takes a command; else as before', async () => {
    const root = await project();
    // A clean absolute dir on every platform: a POSIX path is refused on Windows.
    const sid = '0b5c8f0e-1111-4222-8333-944455556666', dirB = cjoin(root, '.claude-b'), plugin = ['--plugin-dir', '/h/chat/plugin-1'];
    // In the session shell's own quoting (POSIX or PowerShell).
    const command = (...flags: string[][]) => claudeResumeCommand(sid, { model: 'default', permissionMode: 'inherit', configDir: dirB, flags });
    const { hub, client } = setup();
    hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeAccounts: { ...DEFAULT_SETTINGS.claudeAccounts, list: [...DEFAULT_SETTINGS.claudeAccounts.list, { id: 'b', name: 'B', dir: dirB }] }, claudeFlags: { all: [['--verbose']], accounts: {} } }) as never;
    const started = vi.fn(), start = vi.fn(async () => ({ flags: [plugin], in: started }));
    hub.bridge = { start } as never;
    const row = (id: string) => ({ id, projectRoot: root, cwd: root, title: 'Old', color: '#fff', sessionId: sid, endedAt: 1, configDir: dirB });
    client.emit('resumables', [row('r1'), row('r2')]);
    let req: Record<string, unknown> = {};
    client.request.mockImplementation((async (build: unknown) => { req = (typeof build === 'function' ? build() : build) as Record<string, unknown>; return term(`n-${String(req.id)}`, root); }) as never);

    const takes = (...caps: string[]) => { (client as unknown as { hasCapability: (c: string) => boolean }).hasCapability = (c) => caps.includes(c); };
    takes('resume-config-dir');
    await hub.resumeRemote('r1', 70, 30);
    expect(req).toMatchObject({ t: 'resume', id: 'r1', configDir: dirB });
    expect(req).not.toHaveProperty('command');
    expect(started).not.toHaveBeenCalled();

    takes('resume-config-dir', 'resume-command');
    await hub.resumeRemote('r2', 70, 30);
    expect(req).toMatchObject({ t: 'resume', id: 'r2', command: command(['--verbose'], plugin) });
    expect(start).toHaveBeenLastCalledWith(dirB, undefined);
    expect(started).toHaveBeenCalledWith('n-r2', command(['--verbose']), undefined);
  });

  test('the window\'s own Close still keeps a session under Resume the same way', async () => {
    const { hub, register, client } = setup();
    const w = wc(1); win(w); register(w);
    client.emit('terminals', [{ ...term('s'), session: { sessionId: 's', state: 'done', lastMessageAt: 1 } } as unknown as TerminalInfo]);
    hub.settings = () => ({ ...DEFAULT_SETTINGS, keepClosedSessions: true });
    hub.installIpc();
    await handler(IPC.termClose)({ sender: w }, 's');
    expect(client.request).toHaveBeenCalledWith({ t: 'kill', id: 's', resumable: true });
  });

  test('create with an account: that account\'s command; none: the one set for new sessions', async () => {
    try {
      const root = await project();
      // A clean absolute dir on every platform: a POSIX path is refused on Windows.
      const work = cjoin(root, 'claude-work');
      const { hub, client } = setup();
      hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeAccounts: { list: [{ id: 'default', name: 'Claude', dir: '', color: 1 }, { id: 'work', name: 'Work', dir: work, color: 2 }], newSession: 'default', dismissed: [] } });
      let req: Record<string, unknown> = {};
      client.request.mockImplementation((async (build: () => unknown) => { req = build() as Record<string, unknown>; return term('n1', root); }) as never);
      await hub.createRemoteSession({ project: root, kind: 'claude', cols: 60, rows: 30, account: 'work' });
      // The quoting is the session shell's (POSIX or PowerShell); the dir itself is in it either way.
      expect(String(req.command)).toContain('CLAUDE_CONFIG_DIR');
      expect(String(req.command)).toContain(work);
      await hub.createRemoteSession({ project: root, kind: 'claude', cols: 60, rows: 30 });
      expect(String(req.command)).not.toContain('CLAUDE_CONFIG_DIR');
    } finally { resetPlatformForTests(); }
  });
});

describe('the trackers\' news for a paired phone', () => {
  test('a session starting to wait is news at once; one finishing once the queue settles it, past "only after working for"', async () => {
    vi.useFakeTimers();
    try {
      const { hub, client } = setup();
      hub.settings = () => ({ ...DEFAULT_SETTINGS, notifyDoneAfter: 'always' });
      const news: { waiting: string[]; done: string[]; error: string[] }[] = [];
      hub.onAttention = (n) => news.push({ waiting: n.waiting.map((t) => t.id), done: n.done.map((t) => t.id), error: n.error.map((t) => t.id) });
      const s = (state: string, o: object = {}) => ({ sessionId: 's', state, title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, ...o });
      client.emit('status', 'connected');
      client.emit('terminals', [{ ...term('a'), session: s('running') }, { ...term('b'), session: s('running') }]);
      client.emit('terminals', [{ ...term('a'), session: s('waiting', { waitingFor: 'permission' }) }, { ...term('b'), session: s('done') }]);
      expect(news).toEqual([{ waiting: ['a'], done: [], error: [] }]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(news).toEqual([{ waiting: ['a'], done: [], error: [] }, { waiting: [], done: ['b'], error: [] }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('new terminals in a window with extra folders', () => {
  // Real folders: the machine's platform (Windows: main's canonical C:/ paths).
  beforeEach(() => { fake.windows.clear(); initPlatform(process.platform); });
  afterEach(() => { resetPlatformForTests(); });
  const handler = (channel: string) => {
    const call = (vi.mocked(ipcMain.handle).mock.calls as unknown as [string, (e: unknown, arg: unknown) => unknown][]).findLast((c) => c[0] === channel);
    if (!call) throw new Error(`no handler for ${channel}`);
    return call[1];
  };
  const folders = async () => {
    const project = toOut(realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-scope-'))));
    const extra = toOut(realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-scope-extra-'))));
    mkdirSync(cjoin(extra, 'sub'));
    mkdirSync(cjoin(project, 'api'));
    mkdirSync(cjoin(extra, '.git', 'x'), { recursive: true });
    return { project, inside: cjoin(project, 'api'), extra, sub: cjoin(extra, 'sub'), git: cjoin(extra, '.git', 'x'), elsewhere: toOut(realpathSync(tmpdir())) };
  };

  test('an automation\'s session in an extra folder is accepted; outside every folder still refused', async () => {
    const f = await folders();
    const scope = new WindowScope();
    scope.set(f.project, [{ path: f.extra, color: 2 }]);
    const { hub, client } = setup(scope);
    client.request.mockImplementation((async (build: () => unknown) => {
      const req = build() as { projectRoot: string; cwd: string };
      expect(req).toMatchObject({ projectRoot: f.project, cwd: f.sub });
      return term('t9', f.project);
    }) as never);
    expect((await hub.createAutomatedSession({ project: f.project, cwd: f.sub, name: 'x', command: '. x' })).id).toBe('t9');
    expect(client.request).toHaveBeenCalledTimes(1);
    for (const cwd of [f.elsewhere, f.git]) {
      await expect(hub.createAutomatedSession({ project: f.project, cwd, name: 'x', command: '. x' })).rejects.toThrow();
    }
    expect(client.request).toHaveBeenCalledTimes(1);
  });

  // POSIX: as below.
  posixTest('a session in a worktree just made: the project\'s own set-up goes first, and it is starting for as long as that runs', async () => {
    const f = await folders();
    const { hub, register, client } = setup();
    const w = wc(1); win(w); register(w, f.project);
    let sent = '';
    client.request.mockImplementation((async (build: () => unknown) => { sent = (build() as { command: string }).command; return { ...term('t8', f.project), settingUp: true }; }) as never);
    hub.installIpc();
    const create = handler(IPC.termCreateSession);
    const size = { cols: 80, rows: 24 };
    hub.settings = () => ({ ...DEFAULT_SETTINGS, projects: { [f.project]: { setUp: 'npm ci' } } });
    await create({ sender: w }, { ...size, name: 'x' });
    expect(sent).toBe("claude --name='x'");
    await create({ sender: w }, { ...size, name: 'x', setUp: f.project });
    expect(sent).toBe(`{ npm ci; } && cd '${f.project}' && claude --name='x'`);
    // The session in a folder of the worktree: the set-up at its root all the same.
    await create({ sender: w }, { ...size, name: 'x', cwd: f.inside, setUp: f.project });
    expect(sent).toBe(`cd '${f.project}' && { npm ci; } && cd '${f.inside}' && claude --name='x'`);
    await expect(create({ sender: w }, { ...size, setUp: f.elsewhere })).rejects.toThrow();
    client.emit('terminals', [{ ...term('t8', f.project), settingUp: true }]);
    expect([...hub.startingIds(Date.now() + 90_000)]).toEqual(['t8']);
    // It failed: a plain terminal at once.
    client.emit('terminals', [term('t8', f.project)]);
    expect([...hub.startingIds()]).toEqual([]);
    hub.settings = () => DEFAULT_SETTINGS;
    await create({ sender: w }, { ...size, setUp: f.project });
    expect(sent).toBe('claude');
  });

  // term:create's schema is built when its module loads, with the unit tests' macOS paths: C:/ folders can't reach the
  // handler on Windows. The test above checks the same placement there, without the schema.
  posixTest('term:create in an extra folder starts there, its project the window\'s folder; outside every folder refused', async () => {
    const f = await folders();
    const scope = new WindowScope();
    scope.set(f.project, [{ path: f.extra, color: 2 }]);
    const { hub, register, client } = setup(scope);
    const w = wc(1); win(w); register(w, f.project);
    client.request.mockImplementation((async (build: () => unknown) => {
      const req = build() as { t: string; projectRoot: string; cwd: string };
      expect(req).toMatchObject({ t: 'create', projectRoot: f.project, cwd: f.sub });
      return term('t7', f.project);
    }) as never);
    hub.installIpc();
    const create = handler(IPC.termCreate);
    await create({ sender: w }, { cwd: f.sub, cols: 80, rows: 24 });
    expect(client.request).toHaveBeenCalledTimes(1);
    await expect(async () => create({ sender: w }, { cwd: f.elsewhere, cols: 80, rows: 24 })).rejects.toThrow(/outside the project/);
    await expect(async () => create({ sender: w }, { cwd: f.git, cols: 80, rows: 24 })).rejects.toThrow(/outside the project/);
    expect(client.request).toHaveBeenCalledTimes(1);
    // Removed from the window: refused at once, atelierd never asked.
    scope.set(f.project, []);
    await expect(async () => create({ sender: w }, { cwd: f.sub, cols: 80, rows: 24 })).rejects.toThrow(/outside the project/);
    expect(client.request).toHaveBeenCalledTimes(1);
  });
});

// POSIX: these commands are zsh's; how they are written for PowerShell is claude-accounts' and shell's to test.
describe.skipIf(process.platform === 'win32')('Claude sessions started with the chat\'s bridge', () => {
  const SID = '0b5c8f0e-1111-4222-8333-944455556666';
  const FLAG = ` '--plugin-dir' '/h/chat/plugin-1'`;
  const accounts = { ...DEFAULT_SETTINGS.claudeAccounts, list: [...DEFAULT_SETTINGS.claudeAccounts.list, { id: 'work', name: 'Work', dir: '/Users/me/.claude-work', color: 2 }] };
  beforeEach(() => { fake.windows.clear(); vi.mocked(ipcMain.handle).mockClear(); vi.mocked(ipcMain.on).mockClear(); });

  function world(root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-hub-bridge-')))) {
    const s = setup();
    const w = wc(1); win(w); s.register(w, root);
    s.hub.installIpc();
    s.hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeAccounts: accounts, claudeFlags: { all: [['--verbose']], accounts: {} }, projects: { [root]: { setUp: 'npm ci' } } });
    const asked: unknown[][] = [], runs: unknown[][] = [], sent: { t: string; command?: string }[] = [];
    const bridge = {
      start: vi.fn(async (...a: unknown[]) => { asked.push(a.filter((v) => v !== undefined)); return { flags: [['--plugin-dir', '/h/chat/plugin-1']], in: (...r: unknown[]) => { runs.push(r.filter((v) => v !== undefined)); } }; }),
      typed: vi.fn(), failed: vi.fn()
    };
    s.hub.bridge = bridge;
    s.client.request.mockImplementation((async (m: unknown) => {
      const r = (typeof m === 'function' ? (m as () => { t: string })() : m) as { t: string };
      sent.push(r);
      return term('n1', root);
    }) as never);
    const call = (channel: string, arg: unknown) => (vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === channel)![1] as (e: unknown, arg: unknown) => Promise<unknown>)({ sender: w }, arg);
    const input = (arg: unknown) => (vi.mocked(ipcMain.on).mock.calls.find((c) => c[0] === IPC.termInput)![1] as (e: unknown, arg: unknown) => void)({ sender: w }, arg);
    return { ...s, root, bridge, asked, runs, sent, call, input, last: () => sent.at(-1)!.command };
  }
  const size = { cols: 80, rows: 24 };

  test('a new session: its flag after the person\'s own, and the command to run should it not start', async () => {
    const x = world();
    await x.call(IPC.termCreateSession, { ...size, name: 'x', account: 'work' });
    const plain = "CLAUDE_CONFIG_DIR='/Users/me/.claude-work' claude --name='x' '--verbose'";
    expect(x.last()).toBe(plain + FLAG);
    expect([x.asked, x.runs]).toEqual([[['/Users/me/.claude-work']], [['n1', plain, { setUp: false }]]]);
    // With no flags of theirs it has its own all the same; the default account is asked about by its folder.
    await x.call(IPC.termCreateSession, { ...size, noFlags: true });
    expect(x.last()).toBe(`claude${FLAG}`);
    expect(x.asked.at(-1)).toEqual([defaultConfigDirNow()]);
  });

  test('one whose worktree is set up first: the command to run again is Claude\'s alone', async () => {
    const x = world();
    await x.call(IPC.termCreateSession, { ...size, name: 'x', setUp: x.root });
    expect(x.last()).toBe(`{ npm ci; } && cd '${x.root}' && claude --name='x' '--verbose'${FLAG}`);
    expect(x.runs).toEqual([['n1', "claude --name='x' '--verbose'", { setUp: true }]]);
  });

  test('a conversation from the history, a phone\'s session, Settings\' preview', async () => {
    const x = world();
    (x.hub as unknown as { history: { find: unknown } }).history.find = async () => ({ sessionId: SID, title: 'Past', cwd: x.root, branch: null, at: 1, prompt: '' });
    await x.call(IPC.claudeResume, { sessionId: SID, ...size });
    expect(x.last()).toBe(`claude --resume '${SID}' '--verbose'${FLAG}`);
    expect(x.runs.at(-1)).toEqual(['n1', `claude --resume '${SID}' '--verbose'`]);
    await x.hub.createRemoteSession({ project: x.root, kind: 'claude', ...size, account: 'work' });
    expect(x.last()).toBe(`CLAUDE_CONFIG_DIR='/Users/me/.claude-work' claude '--verbose'${FLAG}`);
    expect(x.runs.at(-1)).toEqual(['n1', `CLAUDE_CONFIG_DIR='/Users/me/.claude-work' claude '--verbose'`]);
    expect(x.runs).toHaveLength(2);
    await x.hub.createRemoteSession({ project: x.root, kind: 'terminal', ...size });
    expect(await x.call(IPC.claudeLaunchPreview, { name: 'x', account: 'work' })).toBe(`CLAUDE_CONFIG_DIR='/Users/me/.claude-work' claude --name='x' '--verbose'${FLAG}`);
    expect(x.runs).toHaveLength(2);
  });

  test('what is started anew is told to the last sessions, and the window that asked has it as they say; not what has its place from before', async () => {
    const x = world(), told: string[] = [], over = { sessionId: null, title: 'x', cwd: x.root, comes: true };
    x.hub.last = {
      begins: (t: TerminalInfo, setUp = false) => { told.push(`${t.id} begins${setUp ? ' once it is set up' : ''}`); }, opens: (id: string) => { told.push(`${id} opens`); return true; }, comes: (id: string) => { told.push(`${id} comes`); }, typed: () => {},
      of: () => ({ sessionId: SID, title: 'x', cwd: x.root, is: 'over' }), apply: (list: TerminalInfo[]) => list.map((t) => ({ ...t, over, opens: 'chat' }))
    } as unknown as typeof x.hub.last;
    (x.hub as unknown as { history: { find: unknown } }).history.find = async () => ({ sessionId: SID, title: 'Past', cwd: x.root, branch: null, at: 1, prompt: '' });
    const its = { id: 'n1', over, opens: 'chat' };
    expect(await x.call(IPC.termCreateSession, { ...size, name: 'x' })).toMatchObject(its);
    expect(await x.call(IPC.claudeResume, { sessionId: SID, ...size })).toMatchObject(its);
    expect(await x.hub.createRemoteSession({ project: x.root, kind: 'claude', ...size })).toMatchObject(its);
    expect(told.splice(0)).toEqual(['n1 begins', 'n1 comes', 'n1 opens', 'n1 begins']);
    // Its worktree is set up first, where the project has something for that.
    await x.call(IPC.termCreateSession, { ...size, name: 'x', setUp: x.root });
    x.hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeAccounts: accounts });
    await x.call(IPC.termCreateSession, { ...size, name: 'x', setUp: x.root });
    expect(told.splice(0)).toEqual(['n1 begins once it is set up', 'n1 begins']);
    // A terminal; an automation's, which nobody opened; and one resumed where its row was, which shows what that did.
    await x.hub.createRemoteSession({ project: x.root, kind: 'terminal', ...size });
    await x.hub.createAutomatedSession({ project: x.root, cwd: x.root, name: 'x', command: 'x' });
    expect(told).toEqual([]);
    x.client.emit('terminals', [{ ...term('a', x.root), foreground: 'zsh' }]);
    await x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' });
    expect(told).toEqual(['n1 comes']);
  });

  test('an automation starts its Claude exactly as it says', async () => {
    const x = world();
    await x.hub.createAutomatedSession({ project: x.root, cwd: x.root, name: 'x', command: ". '/r/launch.sh'" });
    expect(x.last()).toBe(". '/r/launch.sh'");
    expect(x.asked).toEqual([]);
  });

  test('Restart Session: the window types it, and all that goes into the terminal is told, keys that type nothing too', async () => {
    const x = world();
    x.client.emit('terminals', [{ ...term('a', x.root), session: { sessionId: SID } as TerminalInfo['session'], configDir: '/Users/me/.claude-work' }]);
    const plain = `CLAUDE_CONFIG_DIR='/Users/me/.claude-work' claude --resume '${SID}' '--verbose'`;
    expect(await x.call(IPC.claudeRestartCommand, { terminalId: 'a', sessionId: SID })).toBe(plain + FLAG);
    expect([x.asked, x.runs]).toEqual([[['/Users/me/.claude-work', 'a']], [['a', plain, { typed: plain + FLAG }]]]);
    x.input({ id: 'a', data: 'held until it is attached' });
    const attached = x.call(IPC.termAttach, 'a');
    await Promise.resolve();
    x.client.emit('snapshot', 'a', 'screen');
    await attached;
    x.bridge.typed.mockClear();
    x.input({ id: 'a', data: plain });
    x.input({ id: 'a', data: '\x1b' });
    x.input({ id: 'a', data: '\x04' });
    x.input({ id: 'a', data: '\x1b[I' });
    x.hub.answerKey('a', '1');
    expect(x.bridge.typed.mock.calls).toEqual([['a', plain], ['a', '\x1b'], ['a', '\x04'], ['a', '\x1b[I'], ['a', '1']]);
    const typed = vi.fn();
    x.hub.last = { typed } as unknown as typeof x.hub.last;
    x.input({ id: 'a', data: 'ls' });
    expect(typed.mock.calls).toEqual([['a', 'ls']]);
  });

  /** What was the last session of terminal a, and how it is now; what is told of commands given to start Claude. */
  function over(x: ReturnType<typeof world>, o: { cwd?: string; free?: boolean; empty?: true } = {}) {
    const at = { is: 'over' as 'over' | 'comes' | 'between', free: o.free ?? true, comes: [] as unknown[][], not: [] as string[] };
    x.hub.last = {
      of: (id) => (id === 'a' ? { sessionId: SID, title: 'Fix the cart', cwd: o.cwd ?? x.root, is: at.is, ...(o.empty ? { empty: true } : {}) } : null),
      free: async () => at.free, begins: () => {}, opens: () => false, comes: (...a) => { at.comes.push(a.filter((v) => v !== undefined)); }, comesNot: (id) => { at.not.push(id); }, typed: () => {},
      apply: (list) => list.map((t) => ({ ...t, over: { sessionId: SID, title: 'Fix the cart', cwd: x.root } }))
    };
    x.client.emit('terminals', [{ ...term('a', x.root), foreground: 'zsh', configDir: '/Users/me/.claude-work' }, { ...term('b', x.root), foreground: 'zsh' }, term('else', '/q')]);
    return at;
  }
  const WORK = `CLAUDE_CONFIG_DIR='/Users/me/.claude-work' claude --resume '${SID}' '--verbose'`;

  test('Resume where Claude is over: in the shell it left, as Restart does; its chat is told that it comes', async () => {
    const x = world(), at = over(x), ask = (terminalId: string, sessionId = SID) => x.call(IPC.claudeResumeInPlace, { terminalId, sessionId });
    expect(await ask('a')).toBe(WORK + FLAG);
    expect([x.asked, x.runs, at.comes]).toEqual([[['/Users/me/.claude-work', 'a']], [['a', WORK, { typed: WORK + FLAG }]], [['a']]]);
    // Not where another session may still come by itself, nor another session, another terminal, another project's; nor
    // with the chat off.
    at.is = 'between';
    await expect(ask('a')).rejects.toThrow('no such session');
    at.is = 'over';
    for (const [id, sid] of [['a', SID.replace('0b', '1c')], ['b', SID], ['else', SID], ['none', SID]] as const) await expect(ask(id, sid), id).rejects.toThrow();
    const last = x.hub.last;
    x.hub.last = null;
    await expect(ask('a')).rejects.toThrow('no such session');
    expect([x.runs.length, at.comes.length]).toEqual([1, 1]);
    // Asked again, the first didn't come.
    x.hub.last = last;
    at.is = 'comes';
    expect(await ask('a')).toBe(WORK + FLAG);
    expect([x.runs.length, at.comes.length, at.not]).toEqual([2, 2, []]);
    // Told to leave to be started again, its Claude is still there: it would be typed to it. Or it is back meanwhile.
    const there = () => x.client.emit('terminals', [{ ...term('a', x.root), session: { sessionId: SID, cwd: x.root } as TerminalInfo['session'] }]);
    there();
    await expect(ask('a')).rejects.toThrow('no such session');
    over(x);
    Object.assign(x.hub.last!, { free: async () => { there(); return true; } });
    await expect(ask('a')).rejects.toThrow('no such session');
    expect([x.runs.length, at.comes.length]).toEqual([2, 2]);
  });

  test('asked twice at once it is given once: the second would be typed into the Claude that the first one starts', async () => {
    const x = world(), at = over(x), ask = () => x.call(IPC.claudeResumeInPlace, { terminalId: 'a', sessionId: SID });
    let free = (_: boolean): void => {};
    Object.assign(x.hub.last!, { free: () => new Promise<boolean>((r) => { free = r; }) });
    const first = ask(), second = ask();
    await expect(second).rejects.toThrow('already being resumed');
    // Nor in a terminal of its own meanwhile.
    await expect(x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' })).rejects.toThrow('already being resumed');
    free(true);
    expect([await first, x.runs.length, at.comes.length, at.not]).toEqual([WORK + FLAG, 1, 1, []]);
    // Over with, well or badly, it can be asked again.
    const again = ask();
    free(false);
    expect(await again).toBeNull();
    const third = ask();
    free(true);
    expect(await third).toBe(WORK + FLAG);
  });

  test('not in a shell at work, nor in one that went elsewhere: nothing is given, and nothing comes there', async () => {
    const x = world(), elsewhere = join(x.root, 'api'), ask = () => x.call(IPC.claudeResumeInPlace, { terminalId: 'a', sessionId: SID });
    mkdirSync(elsewhere);
    const at = over(x, { free: false });
    expect(await ask()).toBeNull();
    const there = over(x, { cwd: elsewhere });
    expect(await ask()).toBeNull();
    expect([x.asked, x.runs, at.comes, at.not, there.comes, there.not]).toEqual([[], [], [], ['a'], [], ['a']]);
  });

  test('one in which nothing was said begins again under its own id: there is nothing to resume', async () => {
    const home = mkdtempSync(join(tmpdir(), 'atl-hub-home-')), projects = join(home, 'projects');
    vi.stubEnv('ATELIER_TEST_CLAUDE_PROJECTS', projects);
    try {
      const x = world(), at = over(x, { empty: true });
      x.client.emit('terminals', [{ ...term('a', x.root), foreground: 'zsh' }]);
      const ask = () => x.call(IPC.claudeResumeInPlace, { terminalId: 'a', sessionId: SID });
      expect(await ask()).toBe(`claude --session-id '${SID}' '--verbose'${FLAG}`);
      expect(x.runs.at(-1)![1]).toBe(`claude --session-id '${SID}' '--verbose'`);
      // Resumed from elsewhere, nothing was said in it this time: it has a transcript.
      const folder = join(projects, x.root.replace(/[^a-zA-Z0-9]/g, '-'));
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${SID}.jsonl`), '{}\n');
      expect(await ask()).toBe(`claude --resume '${SID}' '--verbose'${FLAG}`);
      expect(at.comes).toHaveLength(2);
      // The same goes for a restart.
      x.client.emit('terminals', [{ ...term('a', x.root), session: { sessionId: SID, cwd: x.root, lastMessageAt: null } as TerminalInfo['session'] }]);
      expect(await x.call(IPC.claudeRestartCommand, { terminalId: 'a', sessionId: SID })).toBe(`claude --resume '${SID}' '--verbose'${FLAG}`);
      rmSync(folder, { recursive: true });
      expect(await x.call(IPC.claudeRestartCommand, { terminalId: 'a', sessionId: SID })).toBe(`claude --session-id '${SID}' '--verbose'${FLAG}`);
      expect(at.comes).toHaveLength(4);
      // In a terminal of its own its first message gives it a title, as in any new session.
      const requests = () => x.sent.at(-1) as unknown as { command: string; label?: string; name?: string };
      (x.hub as unknown as { history: { find: unknown } }).history.find = async () => null;
      at.is = 'over';
      x.client.emit('terminals', [{ ...term('a', x.root), foreground: 'zsh' }]);
      await x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' });
      expect([requests().command, requests().label ?? requests().name]).toEqual([`claude --session-id '${SID}' '--verbose'${FLAG}`, undefined]);
      x.client.emit('terminals', [{ ...term('a', x.root), foreground: 'zsh', name: 'Cart' }]);
      await x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' });
      expect([requests().label, requests().name]).toEqual([undefined, 'Cart']);
      // One whose words are only not found is resumed: Claude Code looks further.
      x.client.emit('terminals', [{ ...term('a', x.root), session: { sessionId: SID, cwd: x.root, lastMessageAt: 1 } as TerminalInfo['session'] }]);
      expect(await x.call(IPC.claudeRestartCommand, { terminalId: 'a', sessionId: SID })).toBe(`claude --resume '${SID}' '--verbose'${FLAG}`);
      // And so is one with a folder of its own shell's, no account's here: what is in that nobody looks at.
      x.client.emit('terminals', [{ ...term('a', x.root), configDir: join(home, 'of-its-shell'), session: { sessionId: SID, cwd: x.root, lastMessageAt: null } as TerminalInfo['session'] }]);
      expect(await x.call(IPC.claudeRestartCommand, { terminalId: 'a', sessionId: SID })).toBe(`claude --resume '${SID}' '--verbose'${FLAG}`);
    } finally { vi.unstubAllEnvs(); }
  });

  test('else in a terminal of its own, with its account, wherever its shell went; the history says where it was, or its session', async () => {
    const x = world(), at = over(x, { cwd: join(x.root, 'api') }), found = { sessionId: SID, title: 'Fix the cart now', cwd: x.root, branch: null, at: 1, prompt: '', path: '/h/s.jsonl' }, asked: unknown[] = [];
    mkdirSync(join(x.root, 'api'));
    const history = (x.hub as unknown as { history: { find: unknown } }).history;
    history.find = async (_: unknown, id: string, account: string) => { asked.push([id, account]); return found; };
    expect(await x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' })).toMatchObject({ id: 'n1', over: { sessionId: SID } });
    expect([asked, x.last()]).toEqual([[[SID, 'work']], WORK + FLAG]);
    expect(at.comes).toEqual([['n1', { sessionId: SID, title: 'Fix the cart now', cwd: x.root, path: '/h/s.jsonl' }]]);
    // Not in the history: only commands were given there.
    history.find = async () => null;
    await x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' });
    expect([(x.sent.at(-1) as unknown as { cwd: string }).cwd, x.last(), at.comes.at(-1)]).toEqual([join(x.root, 'api'), WORK + FLAG, ['n1', { sessionId: SID, title: 'Fix the cart', cwd: join(x.root, 'api'), path: null }]]);
    // The name it was given in its old terminal goes with it.
    const names = () => { const { label, name } = x.sent.at(-1) as unknown as { label?: string; name?: string }; return [label, name]; };
    expect(names()).toEqual(['Fix the cart', undefined]);
    x.client.emit('terminals', [{ ...term('a', x.root), foreground: 'zsh', name: 'Checkout' }, { ...term('b', x.root), foreground: 'zsh' }, term('else', '/q')]);
    await x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' });
    expect(names()).toEqual([undefined, 'Checkout']);
    // It isn't the last session of that terminal, or that one is another project's; or it is being started there.
    at.is = 'comes';
    await expect(x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'a' })).rejects.toThrow('no such session');
    at.is = 'over';
    await expect(x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'b' })).rejects.toThrow('no such session');
    await expect(x.call(IPC.claudeResume, { sessionId: SID, ...size, from: 'else' })).rejects.toThrow('another project');
    // Resumed from the history's own rows, its chat is there from the first moment too.
    history.find = async () => found;
    await x.call(IPC.claudeResume, { sessionId: SID, ...size });
    expect(at.comes.at(-1)).toEqual(['n1', { sessionId: SID, title: 'Fix the cart now', cwd: x.root, path: '/h/s.jsonl' }]);
  });

  test('a conversation of a project’s is found with the history’s own checks, though it runs', async () => {
    const x = world(), asked: [{ root: string; exclude: Set<string>; gone?: boolean }, string, string | undefined][] = [], found = { sessionId: SID };
    (x.hub as unknown as { history: { find: unknown } }).history.find = async (...a: never) => { asked.push(a); return found; };
    x.client.emit('terminals', [{ ...term('a', x.root), session: { sessionId: SID } as TerminalInfo['session'] }]);
    expect(await x.hub.conversationOf(x.root, SID, 'work')).toBe(found);
    expect(asked.map(([q, ...rest]) => [q.root, q.exclude.size, q.gone, ...rest])).toEqual([[x.root, 0, true, SID, 'work']]);
  });

  test('a conversation resumed once is offered again when that is over', async () => {
    const x = world(), resumed = () => (x.hub as unknown as { historyQueryFor(p: string): { exclude: Set<string> } }).historyQueryFor(x.root).exclude.has(SID);
    (x.hub as unknown as { history: { find: unknown } }).history.find = async () => ({ sessionId: SID, title: 'Past', cwd: x.root, branch: null, at: 1, prompt: '' });
    await x.call(IPC.claudeResume, { sessionId: SID, ...size });
    x.client.emit('terminals', [term('n1', x.root)]);
    expect(resumed()).toBe(true);
    x.client.emit('terminals', [{ ...term('n1', x.root), session: { sessionId: SID } as TerminalInfo['session'] }]);
    expect(resumed()).toBe(true);
    x.client.emit('terminals', [term('n1', x.root)]);
    expect(resumed()).toBe(false);
  });

  test('a command typed where a shell waits: as a paste only for one that asks for it', () => {
    const x = world();
    const typed = () => x.client.send.mock.calls.splice(0).map(([m]) => m);
    typed();
    x.hub.runInShell('a', 'claude', true);
    x.hub.runInShell('a', 'claude', false);
    expect(typed()).toEqual([{ t: 'input', id: 'a', data: '\x1b[200~claude\x1b[201~\r' }, { t: 'input', id: 'a', data: 'claude\r' }]);
  });

  test('waking a session, and one that didn\'t wake', async () => {
    const x = world();
    const asleep = { ...term('a', x.root), session: { sessionId: SID, cwd: x.root } as TerminalInfo['session'], configDir: '/Users/me/.claude-work', asleep: { since: 1 } };
    x.client.emit('status', 'connected');
    x.client.emit('terminals', [asleep]);
    // atelierd couldn't: whether Claude starts with the bridge isn't known yet.
    x.client.request.mockImplementationOnce((async () => { throw new Error('no room'); }) as never);
    await expect(x.hub.wakeSession('a')).rejects.toThrow('no room');
    expect([x.runs, x.bridge.failed.mock.calls]).toEqual([[], []]);
    x.asked.length = 0;
    x.hub.wakeSession('a').catch(() => {});
    await vi.waitFor(() => expect(x.sent.some((m) => m.t === 'wake')).toBe(true));
    const plain = `CLAUDE_CONFIG_DIR='/Users/me/.claude-work' claude --resume '${SID}' '--verbose'`;
    expect(x.sent.find((m) => m.t === 'wake')!.command).toBe(plain + FLAG);
    await vi.waitFor(() => expect(x.runs).toEqual([['a', plain]]));
    expect(x.asked).toEqual([['/Users/me/.claude-work', 'a']]);
    expect(x.bridge.failed.mock.calls).toEqual([]);
    x.client.emit('terminals', [asleep]);
    expect(x.bridge.failed.mock.calls).toEqual([['a']]);
  });
});

describe('a window with extra folders: sessions working in any of them are the project\'s', () => {
  beforeEach(() => { fake.windows.clear(); });
  afterEach(() => { resetPlatformForTests(); });

  function world() {
    const project = realpathSync(mkdtempSync(join(tmpdir(), 'atl-prj-')));
    const extra = realpathSync(mkdtempSync(join(tmpdir(), 'atl-prjx-')));
    const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), 'atl-else-')));
    const scope = new WindowScope();
    scope.set(project, [{ path: extra, color: 3 }]);
    const s = setup(scope);
    return { ...s, project, extra, elsewhere, scope };
  }
  const attribution = (path: string) => ({ path, terminalId: 't1', sessionId: 's', color: '#fff', title: 't1', at: 1 });

  test('attributions of files in an extra folder are the project\'s; once the folder is removed they are not', () => {
    // Real folders: the machine's platform (Windows: separators and case compared as main compares them there).
    initPlatform(process.platform);
    const { hub, client, project, extra, elsewhere, scope } = world();
    client.emit('attributions', [attribution(join(project, 'a.ts')), attribution(join(extra, 'b.ts')), attribution(join(elsewhere, 'c.ts'))]);
    expect(hub.sessionsOf(project).attributions.map((a) => a.path)).toEqual([join(project, 'a.ts'), join(extra, 'b.ts')]);
    scope.set(project, []);
    expect(hub.sessionsOf(project).attributions.map((a) => a.path)).toEqual([join(project, 'a.ts')]);
  });

  // The resolve schema is built when its module loads, with the unit tests' macOS paths: no Windows path reaches it.
  posixTest('resolving attributions: files of every folder of the window, the token kept for the window\'s own folder', async () => {
    const { hub, register, project, extra, elsewhere } = world();
    const w = wc(1); win(w); register(w, project);
    vi.mocked(ipcMain.handle).mockClear();
    hub.installIpc();
    const resolve = vi.fn(() => ({ token: 'k', count: 2 }));
    hub.resolveAttributions = resolve;
    const handler = vi.mocked(ipcMain.handle).mock.calls.find((c) => c[0] === IPC.attributionsResolve)![1] as (e: unknown, arg: unknown) => Promise<unknown>;
    await handler({ sender: { id: 1 } }, { paths: [join(project, 'a.ts'), join(extra, 'b.ts'), join(elsewhere, 'c.ts')], terminalId: null });
    expect(resolve).toHaveBeenCalledWith([join(project, 'a.ts'), join(extra, 'b.ts')], null, project + '/');
  });

  test('Claude\'s history and Resume: the window\'s extra folders are asked too, by their real path', () => {
    const { hub, project, extra } = world();
    const q = (hub as unknown as { historyQueryFor(p: string): { root: string; extras?: unknown } }).historyQueryFor(project);
    expect(q).toMatchObject({ root: project, realRoot: project, extras: [{ root: extra, realRoot: extra }] });
    expect((hub as unknown as { historyQueryFor(p: string): { extras?: unknown } }).historyQueryFor('/nowhere').extras).toEqual([]);
  });

  test('MCP: a session working in an extra folder reads that folder\'s config, as one in the project\'s does', () => {
    const { hub, project, extra, elsewhere } = world();
    const pair = (cwd: string) => (hub as unknown as { mcpPair(t: TerminalInfo): { key: string } }).mcpPair({ ...term('a', project), cwd }).key.split('\u0000').at(-1);
    expect(pair(project)).toBe(project);
    expect(pair(extra)).toBe(extra);
    expect(pair(elsewhere)).toBe('');
  });
});

describe('sleeping Claude sessions', () => {
  const SID = '0b5c8f0e-1111-4222-8333-944455556666';
  const HOUR = 3_600_000;
  beforeEach(() => { fake.windows.clear(); vi.useFakeTimers({ now: 1_800_000_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });

  const session = (o: object = {}) => ({ sessionId: SID, state: 'done', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, lastMessageAt: Date.now() - 48 * HOUR, ...o }) as TerminalInfo['session'];
  const claude = (id: string, o: Partial<TerminalInfo> = {}): TerminalInfo => ({ ...term(id), session: session(), ...o });
  const asleep = (id: string, o: Partial<TerminalInfo> = {}) => claude(id, { asleep: { since: Date.now() - HOUR }, ...o });
  /** A window on /p showing nothing, atelierd just connected and listing `list`. */
  function world(list: TerminalInfo[]) {
    const s = setup();
    const w = wc(1); win(w); s.register(w);
    vi.mocked(ipcMain.handle).mockClear();
    vi.mocked(ipcMain.on).mockClear();
    s.hub.installIpc();
    s.hub.settings = () => ({ ...DEFAULT_SETTINGS });
    const call = (kind: 'handle' | 'on', channel: string, arg?: unknown) =>
      (vi.mocked(ipcMain[kind]).mock.calls.find((c) => c[0] === channel)![1] as (e: unknown, arg: unknown) => unknown)({ sender: w }, arg);
    const requests = (t: string) => (vi.mocked(s.client.request).mock.calls as unknown as [unknown][]).map(([m]) => (typeof m === 'function' ? (m as () => { t: string })() : m as { t: string })).filter((m) => m.t === t);
    const sent = () => s.client.send.mock.calls.map(([m]) => m as { t: string });
    const listed = (next: TerminalInfo[]) => { (s.client as unknown as EventEmitter).emit('terminals', next); };
    (s.client as unknown as EventEmitter).emit('status', 'connected');
    listed(list);
    s.client.request.mockClear();
    /** The window has the terminal open, its screen received. */
    const attach = async (id: string) => {
      const done = call('handle', IPC.termAttach, id);
      await vi.advanceTimersByTimeAsync(0);
      (s.client as unknown as EventEmitter).emit('snapshot', id, 'screen');
      await done;
    };
    return { ...s, w, call, requests, sent, listed, attach };
  }
  const settle = () => vi.advanceTimersByTimeAsync(50);

  test('a session a window shows never sleeps by itself; one no window shows does, a minute later at most', async () => {
    const x = world([claude('front'), claude('back')]);
    x.call('on', IPC.termShown, ['front']);
    x.hub.startSleep();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(x.requests('sleep')).toEqual([]);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(x.requests('sleep').at(0)).toEqual({ t: 'sleep', id: 'back' });
    expect(x.requests('sleep').some((m) => (m as unknown as { id: string }).id === 'front')).toBe(false);
  });

  test('off in Settings, or with a server listening: it stays awake', async () => {
    const x = world([claude('a')]);
    x.hub.settings = () => ({ ...DEFAULT_SETTINGS, sleepIdleSessions: 'off' });
    x.hub.startSleep();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(x.requests('sleep')).toEqual([]);
    x.hub.settings = () => ({ ...DEFAULT_SETTINGS });
    x.hub.portsOf = () => ({ a: [{ port: 5173 }] }) as never;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(x.requests('sleep')).toEqual([]);
  });

  /** atelierd's screens: what `screen()` says, at each attach. */
  const screens = (x: ReturnType<typeof world>, screen: () => string, over: (t: string) => Promise<void> | void = () => {}) => {
    x.client.request.mockImplementation((async (m: unknown) => {
      const r = (typeof m === 'function' ? (m as () => { t: string; id?: string })() : m as { t: string; id?: string });
      if (r.t === 'attach') queueMicrotask(() => (x.client as unknown as EventEmitter).emit('snapshot', r.id, screen()));
      await over(r.t);
      return {};
    }) as never);
  };
  const RULE = '─'.repeat(40);
  const inputs = (x: ReturnType<typeof world>) => x.sent().filter((m) => m.t === 'input').map((m) => (m as unknown as { data: string }).data);

  test('typing into one wakes it with its account\'s launch flags; what was typed goes into its prompt once it is back', async () => {
    const x = world([asleep('a', { profile: 'atelier' })]);
    x.hub.settings = () => ({ ...DEFAULT_SETTINGS, claudeFlags: { all: [['--verbose']], accounts: {} } });
    let started!: () => void;
    screens(x, () => `${RULE}\r\n❯ ${inputs(x).join('').replace('\r', '')}\r\n${RULE}`, (t) => (t === 'wake' ? new Promise<void>((done) => { started = done; }) : undefined));
    await x.attach('a');
    x.call('on', IPC.termInput, { id: 'a', data: 'h', pressed: true });
    x.call('on', IPC.termInput, { id: 'a', data: 'i', pressed: true });
    x.call('on', IPC.termInput, { id: 'a', data: '\r', pressed: true });
    await vi.waitFor(() => expect(x.requests('wake')).toHaveLength(1));
    const wake = x.requests('wake')[0] as unknown as { id: string; command: string; profile?: string; cols: number; rows: number };
    expect(wake).toMatchObject({ id: 'a', cols: 120, rows: 36 });
    expect(wake.command).toContain(`--resume '${SID}'`);
    expect(wake.command).toContain('--verbose');
    // Its terminal keeps the profile it had.
    expect(wake.profile).toBeUndefined();
    started();
    x.listed([asleep('a', { asleep: { since: 1, waking: true } })]);
    await settle();
    expect(inputs(x)).toEqual([]);
    x.listed([claude('a')]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(inputs(x)).toEqual(['h', 'i', '\r']);
  });

  test('a resumed Claude that asks something first: what was typed waits for its answer', async () => {
    const x = world([asleep('a')]);
    let screen = ` Do you want to resume from a summary?\r\n ❯ 1. Yes\r\n   2. No\r\n\r\n Enter to confirm · Esc to cancel`;
    screens(x, () => screen);
    await x.attach('a');
    x.call('on', IPC.termInput, { id: 'a', data: 'go on', pressed: true });
    await vi.waitFor(() => expect(x.requests('wake')).toHaveLength(1));
    await settle();
    x.listed([claude('a')]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(inputs(x)).toEqual([]);
    x.call('on', IPC.termInput, { id: 'a', data: '2', pressed: true });
    expect(inputs(x)).toEqual(['2']);
    screen = `${RULE}\r\n❯ \r\n${RULE}`;
    await vi.advanceTimersByTimeAsync(2000);
    expect(inputs(x)).toEqual(['2', 'go on']);
  });

  test('Esc, an answer to a dialog or an arrow leaves it asleep, and never reaches atelierd', async () => {
    const x = world([asleep('a')]);
    await x.attach('a');
    x.hub.interruptSession('a');
    x.call('on', IPC.termInput, { id: 'a', data: '\x1b[A', pressed: true });
    await settle();
    expect(x.requests('wake')).toEqual([]);
    expect(x.sent().filter((m) => m.t === 'input')).toEqual([]);
  });

  test('fitted while it woke: atelierd is given the size again once its shell is there', async () => {
    const x = world([asleep('a')]);
    let started!: () => void;
    x.client.request.mockImplementation((async (m: unknown) => { const r = (typeof m === 'function' ? (m as () => { t: string })() : m as { t: string }); if (r.t === 'wake') await new Promise<void>((done) => { started = done; }); return {}; }) as never);
    await x.attach('a');
    const woken = x.call('handle', IPC.termWake, 'a') as Promise<void>;
    await vi.waitFor(() => expect(started).toBeTypeOf('function'));
    x.call('on', IPC.termResize, { id: 'a', cols: 90, rows: 30 });
    x.client.send.mockClear();
    started();
    await woken;
    expect(x.sent()).toEqual([{ t: 'resize', id: 'a', cols: 90, rows: 30 }]);
  });

  const notices = (x: ReturnType<typeof world>) => x.w.send.mock.calls.filter((c) => c[0] === IPC.evAppNotice).map((c) => c[1] as unknown);

  test('a wake that fails is told once in the window that shows it, with what was typed', async () => {
    const x = world([asleep('a')]);
    x.client.request.mockImplementation((async (m: unknown) => { const r = (typeof m === 'function' ? (m as () => { t: string })() : m as { t: string }); if (r.t === 'wake') throw new Error('no shell'); return {}; }) as never);
    await x.attach('a');
    x.call('on', IPC.termInput, { id: 'a', data: 'h', pressed: true });
    await vi.waitFor(() => expect(notices(x)).toEqual([{ kind: 'wake-failed', id: 'a', title: 'a', reason: 'no shell', text: 'h' }]));
  });

  test('its Claude did not come back: told once, and again with what was still being typed', async () => {
    const x = world([asleep('a')]);
    await x.attach('a');
    x.call('on', IPC.termInput, { id: 'a', data: 'g', pressed: true });
    // The request goes once the launch flags are read, from the disk.
    await vi.waitFor(() => expect(x.requests('wake')).toHaveLength(1));
    await settle();
    x.listed([asleep('a', { asleep: { since: 1, failed: true } })]);
    x.call('on', IPC.termInput, { id: 'a', data: 'o', pressed: true });
    expect(notices(x)).toEqual([{ kind: 'wake-failed', id: 'a', title: 'a', text: 'g' }, { kind: 'wake-failed', id: 'a', title: 'a', text: 'go' }]);
    expect(x.requests('wake')).toHaveLength(1);
  });

  test('what a phone pastes at one goes to its Claude: bracketed, whatever its last screen says', async () => {
    const x = world([asleep('a'), claude('b')]);
    screens(x, () => 'its last screen');
    const views = Promise.all([x.hub.screenView('a'), x.hub.screenView('b')]);
    await settle();
    expect((await views).map((v) => v.bracketedPaste)).toEqual([true, false]);
  });

  test('left within the minute between two looks, it was seen all the same', async () => {
    const x = world([claude('a'), claude('b')]);
    x.hub.startSleep();
    await vi.advanceTimersByTimeAsync(4 * 60_000 + 1000);
    x.call('on', IPC.termShown, ['a']);
    x.call('on', IPC.termShown, []);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect((x.requests('sleep') as unknown as { id: string }[]).map((m) => m.id)).toEqual(['b']);
  });

  test('another project\'s sessions are out of a window\'s reach; Sleep Idle Sessions leaves what it shows', async () => {
    const x = world([claude('a'), claude('shown'), claude('q', { projectRoot: '/q' })]);
    await expect(async () => x.call('handle', IPC.termSleep, 'q')).rejects.toThrow();
    await expect(async () => x.call('handle', IPC.termWake, 'q')).rejects.toThrow();
    x.call('on', IPC.termShown, ['shown']);
    expect(await x.call('handle', IPC.termSleepIdle)).toBe(1);
    expect(x.requests('sleep')).toEqual([{ t: 'sleep', id: 'a' }]);
  });

  test('closing the window stops what runs; a sleeping session stays in its place', async () => {
    const x = world([claude('a'), asleep('z')]);
    await x.hub.stopProject('/p');
    expect(x.requests('kill')).toEqual([{ t: 'kill', id: 'a', resumable: true }]);
  });

  test('atelierd restarted from Atelier: the session on screen wakes when it is back, asleep in its terminal', async () => {
    const x = world([claude('front'), claude('back')]);
    x.call('on', IPC.termShown, ['front']);
    x.hub.daemonRestarting();
    (x.client as unknown as EventEmitter).emit('status', 'disconnected');
    (x.client as unknown as EventEmitter).emit('status', 'connected');
    x.listed([asleep('front'), asleep('back')]);
    await vi.waitFor(() => expect(x.requests('wake')).toHaveLength(1));
    expect(x.requests('wake')[0]).toMatchObject({ id: 'front' });
  });

  test('a phone that opens one wakes it', async () => {
    const x = world([asleep('a')]);
    const key = x.hub.addRemoteViewer({ data: () => {}, snapshot: () => {}, exit: () => {}, sized: () => {} } as never);
    void x.hub.remoteAttach(key, 'a', 40, 80).catch(() => {});
    await vi.waitFor(() => expect(x.requests('wake')).toHaveLength(1));
  });

  test('a phone that opens one that did not come back sees why, and starts nothing', async () => {
    const x = world([asleep('a', { asleep: { since: 1, failed: true } })]);
    const key = x.hub.addRemoteViewer({ data: () => {}, snapshot: () => {}, exit: () => {}, sized: () => {} } as never);
    void x.hub.remoteAttach(key, 'a', 40, 80).catch(() => {});
    await settle();
    expect(x.requests('wake')).toEqual([]);
  });
});
