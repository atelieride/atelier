import { beforeEach, describe, expect, test, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (e: unknown, ...args: unknown[]) => unknown>());
vi.mock('electron', () => ({ ipcMain: { handle: (channel: string, fn: (e: unknown, ...args: unknown[]) => unknown) => handlers.set(channel, fn) } }));

import { IPC } from '@shared/api';
import { DROP_MS, FolderDrops, installFoldersIpc, type FoldersIpcHost } from './folders-ipc';
import type { WindowKind } from './popout-wiring';

// Windows: 1 = /a's project window, 2 = /a's pop-out, 3 = /b's project window, 5 = the welcome window; untrusted: ≥ 100.
const kinds = new Map<number, WindowKind>([[1, 'project'], [2, 'popout'], [3, 'project'], [5, 'project']]);
const roots = new Map<number, string | null>([[1, '/a'], [2, '/a'], [3, '/b'], [5, null]]);
const ev = (id: number) => ({ sender: { id } });

let calls: unknown[][];
let chosen: string | null;
let clock: number;
let drops: FolderDrops;

function setup() {
  handlers.clear();
  calls = [];
  chosen = '/x/n8n';
  clock = 0;
  drops = new FolderDrops(() => clock);
  const host: FoldersIpcHost = {
    isTrusted: (e) => e.sender.id < 100,
    kindOf: (id) => kinds.get(id),
    projectOf: (id) => roots.get(id) ?? null,
    folders: {
      add: (root, path) => { calls.push(['add', root, path]); return { ok: true, folder: { path, realPath: path, name: 'n8n', color: 2 }, absorbed: [] }; },
      remove: (root, path) => { calls.push(['remove', root, path]); return path === '/x/n8n' ? { ok: true, undo: 'u'.repeat(24) } : { ok: false }; },
      undo: (root, token) => { calls.push(['undo', root, token]); return null; },
      recolor: (root, path, color) => { calls.push(['recolor', root, path, color]); return true; },
      info: (root) => (root === '/a' ? [{ path: '/x/n8n', realPath: '/x/n8n', name: 'n8n', color: 2 }] : [])
    },
    choose: (wcId) => { calls.push(['choose', wcId]); return Promise.resolve(chosen); },
    openOwn: (path) => { calls.push(['openOwn', path]); },
    moveOut: (wcId, root, r) => { calls.push(['moveOut', wcId, root, r]); return Promise.resolve({ moved: r.parts.map((p) => p.key), result: { ok: true } as const }); },
    drops
  };
  installFoldersIpc(host);
  return (channel: string, id: number, ...args: unknown[]) => handlers.get(channel)!(ev(id) as never, ...args);
}

const token = 't'.repeat(24);

describe('folders IPC', () => {
  beforeEach(() => handlers.clear());

  test('an untrusted page, a pop-out or the welcome window gets nothing on any channel, and nothing runs', async () => {
    const call = setup();
    for (const id of [100, 2, 5]) {
      expect(await call(IPC.foldersAdd, id)).toBeNull();
      expect(await call(IPC.foldersRemove, id, { path: '/x/n8n' })).toBeNull();
      expect(await call(IPC.foldersUndo, id, { token })).toBeNull();
      expect(await call(IPC.foldersColor, id, { path: '/x/n8n', color: 3 })).toBeNull();
      expect(await call(IPC.foldersDropAnswer, id, { token, choice: 'add' })).toBeNull();
      expect(await call(IPC.foldersOpenOwn, id, { path: '/x/n8n' })).toBeNull();
      expect(await call(IPC.foldersMoveOut, id, { path: '/x/n8n', parts: [] })).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  test('no channel adds a folder the page names: every folders channel is handled here, and none takes a path to add', async () => {
    const call = setup();
    const channels = Object.values(IPC).filter((c) => c.startsWith('folders:') && !c.startsWith('folders:ev-'));
    expect([...handlers.keys()].sort()).toEqual([...channels].sort());
    // The open panel canceled: only its pick could add a folder.
    chosen = null;
    const evil = '/elsewhere/evil';
    const shapes = [undefined, evil, { path: evil }, { path: evil, color: 2 }, { token, path: evil }, { token, choice: 'add', path: evil }, { token, choice: 'add' }, { token, choice: 'own-window' }];
    for (const c of channels) for (const arg of shapes) {
      try { await call(c, 1, arg); } catch { /* refused by its schema */ }
    }
    expect(calls.filter((x) => x[0] === 'add' || x[0] === 'openOwn')).toEqual([]);
    // What remains names the path only to act on the window's own folders, which main matches against its list.
    expect(calls.filter((x) => x.includes(evil)).map((x) => x[0])).toEqual(expect.arrayContaining(['remove', 'recolor']));
    expect(calls.filter((x) => x.includes(evil)).every((x) => x[0] === 'remove' || x[0] === 'recolor')).toBe(true);
  });

  test('add: main\'s open panel picks the folder, never the page; Cancel adds nothing', async () => {
    const call = setup();
    expect(await call(IPC.foldersAdd, 1, '/etc')).toMatchObject({ ok: true });
    expect(calls).toEqual([['choose', 1], ['add', '/a', '/x/n8n']]);
    chosen = null;
    calls = [];
    expect(await call(IPC.foldersAdd, 1)).toEqual({ canceled: true });
    expect(calls).toEqual([['choose', 1]]);
  });

  test('remove, undo and color act on the sender\'s own window', async () => {
    const call = setup();
    expect(await call(IPC.foldersRemove, 3, { path: '/x/n8n' })).toEqual({ ok: true, undo: 'u'.repeat(24) });
    expect(await call(IPC.foldersRemove, 3, { path: '/elsewhere' })).toEqual({ ok: false });
    await call(IPC.foldersUndo, 3, { token });
    await call(IPC.foldersColor, 3, { path: '/x/n8n', color: 7 });
    expect(calls).toEqual([['remove', '/b', '/x/n8n'], ['remove', '/b', '/elsewhere'], ['undo', '/b', token], ['recolor', '/b', '/x/n8n', 7]]);
  });

  test('Open in Its Own Window: only one of the sender window\'s extra folders, never a path the page makes up', async () => {
    const call = setup();
    expect(await call(IPC.foldersOpenOwn, 1, { path: '/x/n8n' })).toBe(true);
    expect(await call(IPC.foldersOpenOwn, 1, { path: '/etc' })).toBe(false);
    expect(await call(IPC.foldersOpenOwn, 3, { path: '/x/n8n' })).toBe(false);
    expect(calls).toEqual([['openOwn', '/x/n8n']]);
    expect(() => call(IPC.foldersOpenOwn, 1, { path: 'x/n8n' })).toThrow();
  });

  test('a malformed request throws before anything runs', () => {
    const call = setup();
    expect(() => call(IPC.foldersRemove, 1, { path: 'relative' })).toThrow();
    expect(() => call(IPC.foldersRemove, 1, { path: '/x', more: 1 })).toThrow();
    expect(() => call(IPC.foldersColor, 1, { path: '/x', color: 13 })).toThrow();
    expect(() => call(IPC.foldersUndo, 1, { token: 'short' })).toThrow();
    expect(() => call(IPC.foldersDropAnswer, 1, { token, choice: 'delete' })).toThrow();
    expect(calls).toEqual([]);
  });

  test('a dropped folder: the page answers by token, once, from the window it was dropped on', async () => {
    const call = setup();
    const offered = drops.offer(1, '/a', '/x/n8n');
    expect(await call(IPC.foldersDropAnswer, 3, { token: offered, choice: 'add' })).toBeNull();
    expect(await call(IPC.foldersDropAnswer, 1, { token, choice: 'add' })).toBeNull();
    expect(await call(IPC.foldersDropAnswer, 1, { token: offered, choice: 'add' })).toMatchObject({ ok: true });
    expect(await call(IPC.foldersDropAnswer, 1, { token: offered, choice: 'add' })).toBeNull();
    expect(calls).toEqual([['add', '/a', '/x/n8n']]);
  });

  test('a dropped folder opened in its own window, or the question canceled', async () => {
    const call = setup();
    expect(await call(IPC.foldersDropAnswer, 1, { token: drops.offer(1, '/a', '/x/n8n'), choice: 'own-window' })).toBeNull();
    expect(await call(IPC.foldersDropAnswer, 1, { token: drops.offer(1, '/a', '/x/other'), choice: 'cancel' })).toBeNull();
    expect(calls).toEqual([['openOwn', '/x/n8n']]);
  });

  test('a drop\'s question dies with its window and after its time', async () => {
    const call = setup();
    const a = drops.offer(1, '/a', '/x/n8n');
    clock += DROP_MS + 1;
    expect(await call(IPC.foldersDropAnswer, 1, { token: a, choice: 'add' })).toBeNull();
    const b = drops.offer(1, '/a', '/x/n8n');
    drops.dropWindow(1);
    expect(await call(IPC.foldersDropAnswer, 1, { token: b, choice: 'add' })).toBeNull();
    expect(calls).toEqual([]);
  });

  test('moving what uses a folder out: one of the window\'s own folders, its parts (a parcel each, or none), strictly', async () => {
    const call = setup();
    const ws = { kind: 'workspace', places: [{ id: 'w1', name: 'n8n', color: 3, folder: '/x/n8n', order: ['t:abc'], active: 't:abc', layout: null }], members: { abc: 'w1' }, folder: '/x/n8n', pins: [] };
    const parts = [{ key: 'place:w1', parcel: ws }, { key: 't:def', payload: { kind: 'terminal', ask: false } }, { key: 'f:/x/n8n/flow.json', payload: { kind: 'file', rel: 'flow.json', mode: 'diff' } }];
    expect(await call(IPC.foldersMoveOut, 1, { path: '/x/n8n', parts })).toEqual({ moved: ['place:w1', 't:def', 'f:/x/n8n/flow.json'], result: { ok: true } });
    // Not one of its folders, a bad key, a made-up parcel, an extra field, too many parts: refused before anything.
    for (const r of [
      { path: '/x/other', parts }, { path: '/x/n8n', parts: [{ key: 'place:../w' }] }, { path: '/x/n8n', parts: [{ key: 'place:w1', parcel: { ...ws, members: { zz: 'nowhere' } } }] },
      { path: '/x/n8n', parts, extra: 1 }, { path: '/x/n8n', parts: Array.from({ length: 501 }, (_, i) => ({ key: `t:t${i}` })) }
    ]) expect(await call(IPC.foldersMoveOut, 1, r)).toEqual({ moved: [], result: { ok: false, reason: 'failed' } });
    expect(calls).toEqual([['moveOut', 1, '/a', { path: '/x/n8n', parts }]]);
  });
});
