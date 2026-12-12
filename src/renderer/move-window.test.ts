import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import type { AdoptAnswer, AdoptRequest, MovePart, MoveRequest, MoveResult } from '@shared/popout';
import type { MoveAsk, MoveChoice, Parcel } from '@shared/move-parcel';
import { useApp } from './store';
import { single } from './split';
import type { TabKey } from './tabs-model';
import { applyAdopt, canMoveToWindow, moveToWindow, moveToWindowCommands, moveToWindowItems, windowLabels } from './move-window';
import { adoptDecision } from './move-across';
import { EMPTY_DB_SNAPSHOT, type DbConnView, type DbScope } from '@shared/databases';
import { useDb } from './databases/store';
import { EMPTY_ORDER } from './row-order';
import type { Workspace, WorkspacesState } from './workspaces';

// Moving a file or a plain terminal to another project's window.

const g = globalThis as { window?: unknown; localStorage?: unknown };
let had: unknown;
let hadStorage: unknown;
const answers: AdoptAnswer[] = [];
const sent: MoveRequest[] = [];
const choices: { id: number; choice: MoveChoice }[] = [];
const removed: string[] = [];
const atCursor: { key: string; parcel: Parcel | null }[] = [];
const movedOut: { path: string; parts: MovePart[] }[] = [];
/** What main answers Remove › Move to …: every part moved, by default. */
let outReply: (r: { parts: { key: string }[] }) => { moved: string[]; result: MoveResult } = (r) => ({ moved: r.parts.map((p) => p.key), result: { ok: true } });
const tears: unknown[] = [];
/** What main answers a release outside: null, no project window that takes it under the pointer. */
let cursorReply: MoveResult | null = null;
let reply: MoveResult = { ok: true };
/** Set: the next move waits until it is called (a move pending). */
let gate: ((r: MoveResult) => void) | null = null;
let gated = false;
beforeAll(() => {
  had = g.window;
  hadStorage = g.localStorage;
  const saved = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) };
  g.window = {
    addEventListener: () => {},
    atelier: {
      projectWindows: {
        adopted: async (a: AdoptAnswer) => { answers.push(a); },
        moveTab: async (r: MoveRequest) => { sent.push(r); return gated ? new Promise<MoveResult>((res) => { gate = res; }) : reply; },
        answerMove: async (a: { id: number; choice: MoveChoice }) => { choices.push(a); },
        moveAtCursor: async (r: { key: string; parcel: Parcel | null }) => { atCursor.push(r); return cursorReply; }
      },
      folders: {
        remove: async (p: string) => { removed.push(p); return { ok: true, undo: 'u' }; },
        moveOut: async (r: { path: string; parts: MovePart[] }) => { movedOut.push(r); return outReply(r); }
      },
      popout: { focus: async () => {}, tearStart: async (s: unknown) => { tears.push(s); }, tearEnd: async () => { tears.push('end'); } }
    }
  };
});
afterAll(() => { g.window = had; g.localStorage = hadStorage; });

const term = (id: string, session = false): TerminalInfo => ({
  id, projectRoot: '/a', cwd: '/a', title: id, name: null, color: '#B794F6', foreground: 'zsh', createdAt: 1, session: session ? { sessionId: 's', state: 'idle' } as never : null
});
const st = () => useApp.getState();
const FUTURE = Date.now() + 60_000;
const WINDOWS = [{ root: '/a', name: 'alpha' }, { root: '/b', name: 'beta' }, { root: '/c', name: 'gamma' }];

beforeEach(() => {
  answers.length = 0;
  sent.length = 0;
  choices.length = 0;
  removed.length = 0;
  atCursor.length = 0;
  movedOut.length = 0;
  outReply = (r) => ({ moved: r.parts.map((p) => p.key), result: { ok: true } });
  tears.length = 0;
  cursorReply = null;
  reply = { ok: true };
  gated = false;
  gate = null;
  useApp.setState({
    project: { root: '/a', name: 'alpha', realRoot: '/a' }, popout: null, terminals: [term('t1'), term('s1', true)], starting: {}, selectedId: null, activeTab: 'term',
    tabOrder: ['t:t1', 't:s1', 'f:/a/x.ts'] as TabKey[], hidden: [], openFiles: [{ path: '/a/x.ts', rel: 'x.ts', mode: 'margin', line: null, nonce: 0 } as never], preview: null, split: single(),
    dirty: { '/a/x.ts': true }, poppedOut: [], ws: null, toast: null, projectWindows: WINDOWS, movingAcross: null, moveAsks: [], pins: [], rowOrder: EMPTY_ORDER,
    folders: [], space: 'sessions'
  });
});

describe('what can move, and where', () => {
  test('files on disk, terminals and Claude sessions; never one starting, an untitled buffer or a project view', () => {
    expect(canMoveToWindow(st(), 'f:/a/x.ts')).toBe(true);
    expect(canMoveToWindow(st(), 't:t1')).toBe(true);
    expect(canMoveToWindow(st(), 't:s1')).toBe(true);
    expect(canMoveToWindow({ ...st(), starting: { t1: 1 } as never }, 't:t1')).toBe(false);
    expect(canMoveToWindow(st(), 'f:untitled:1' as TabKey)).toBe(false);
    expect(canMoveToWindow(st(), 'review')).toBe(false);
  });
  test('the menu: Move to Window › the other project windows, by name (the parent folder when two names match); none alone', () => {
    const items = moveToWindowItems('f:/a/x.ts');
    expect(items).toHaveLength(1);
    const sub = (items[0] as { submenu: { label: string }[] }).submenu;
    expect(sub.map((i) => i.label)).toEqual(['beta', 'gamma']);
    expect(moveToWindowItems('t:s1')).toHaveLength(1);
    expect(moveToWindowItems('place:W1')).toHaveLength(1);
    useApp.setState({ projectWindows: [WINDOWS[0]!] });
    expect(moveToWindowItems('f:/a/x.ts')).toEqual([]);
    expect(windowLabels([{ root: '/x/app', name: 'app' }, { root: '/y/app', name: 'app' }, { root: '/z/web', name: 'web' }])).toEqual(['app — x', 'app — y', 'web']);
  });
});

describe('moving out', () => {
  test('a dirty file: sent with its view, gone from this window (and not unsaved here any more) once the other said yes', async () => {
    await moveToWindow('f:/a/x.ts', '/b');
    expect(sent).toEqual([{ to: '/b', key: 'f:/a/x.ts', payload: { kind: 'file', rel: 'x.ts', mode: 'margin' } }]);
    expect(st().tabOrder).toEqual(['t:t1', 't:s1']);
    expect(st().openFiles).toEqual([]);
    expect(st().dirty).toEqual({});
  });
  test('refused or failed: the tab stays, unsaved as it was, and a toast says why', async () => {
    reply = { ok: false, reason: 'refused' };
    await moveToWindow('f:/a/x.ts', '/b');
    expect(st().tabOrder).toContain('f:/a/x.ts');
    expect(st().dirty).toEqual({ '/a/x.ts': true });
    expect(st().toast?.text).toMatch(/beta/);
    reply = { ok: false, reason: 'failed' };
    await moveToWindow('f:/a/x.ts', '/b');
    expect(st().toast?.text).toBeTruthy();
  });
  test('a terminal leaves with the list main sends (nothing dropped here first)', async () => {
    await moveToWindow('t:t1', '/b');
    expect(sent.at(-1)).toMatchObject({ to: '/b', key: 't:t1' });
    expect(st().tabOrder).toContain('t:t1');
  });
});

describe('moving in', () => {
  const handoff = (doc: string, saved: string | null) => ({ path: '/a/x.ts', state: { doc, selection: null }, saved, stamp: null, eol: 'lf' as const, scrollTop: 0 });
  test('the decision: open it; this window has it — its own comes forward, unless the buffer coming has changes', () => {
    expect(adoptDecision(st(), { id: 1, deadline: FUTURE, key: 'f:/b/y.ts' })).toBe('open');
    expect(adoptDecision(st(), { id: 1, deadline: FUTURE, key: 'f:/a/x.ts', handoff: handoff('a', 'a') })).toBe('own');
    expect(adoptDecision(st(), { id: 1, deadline: FUTURE, key: 'f:/a/x.ts', handoff: handoff('a\nb', 'a\r\nb') })).toBe('own');
    expect(adoptDecision(st(), { id: 1, deadline: FUTURE, key: 'f:/a/x.ts', handoff: handoff('changed', 'a') })).toBe('refuse');
    expect(adoptDecision({ ...st(), openFiles: [], poppedOut: ['f:/a/x.ts'] as TabKey[] }, { id: 1, deadline: FUTURE, key: 'f:/a/x.ts', handoff: handoff('changed', 'a') })).toBe('refuse');
    expect(adoptDecision(st(), { id: 1, deadline: FUTURE, key: 't:t9' })).toBe('open');
    expect(adoptDecision({ ...st(), popout: { key: 't:x' } }, { id: 1, deadline: FUTURE, key: 'f:/b/y.ts' })).toBe('refuse');
  });
  test('a new file opens here with its view and is answered yes; a refusal is answered no with the reason', async () => {
    useApp.setState({ project: { root: '/b', name: 'beta', realRoot: '/b' }, tabOrder: [], openFiles: [], dirty: {}, split: single() });
    await applyAdopt({ id: 4, deadline: FUTURE, key: 'f:/a/x.ts', payload: { kind: 'file', rel: '/a/x.ts', mode: 'margin' } });
    expect(st().tabOrder).toEqual(['f:/a/x.ts']);
    expect(st().activeKey()).toBe('f:/a/x.ts');
    expect(answers).toEqual([{ id: 4, ok: true }]);
    await applyAdopt({ id: 5, deadline: FUTURE, key: 'f:/a/x.ts', handoff: handoff('changed', 'a') });
    expect(answers.at(-1)).toEqual({ id: 5, ok: false, reason: 'open-there' });
  });
  // Never a second buffer of a file the sender kept, never a yes for what didn't land.
  test('past its deadline (the sender gave up and kept it): nothing opens, the answer is no', async () => {
    useApp.setState({ project: { root: '/b', name: 'beta', realRoot: '/b' }, tabOrder: [], openFiles: [], dirty: {}, split: single() });
    await applyAdopt({ id: 6, deadline: Date.now() - 1, key: 'f:/a/x.ts', payload: { kind: 'file', rel: '/a/x.ts', mode: 'margin' } });
    expect(st().tabOrder).toEqual([]);
    expect(answers.at(-1)).toEqual({ id: 6, ok: false });
  });
  test('a terminal this window doesn\'t list: no; one it lists: selected, yes', async () => {
    useApp.setState({ project: { root: '/b', name: 'beta', realRoot: '/b' }, terminals: [term('t1')], tabOrder: ['t:t1'] as TabKey[], openFiles: [], dirty: {}, split: single() });
    await applyAdopt({ id: 7, deadline: FUTURE, key: 't:zz' });
    expect(answers.at(-1)).toEqual({ id: 7, ok: false });
    await applyAdopt({ id: 8, deadline: FUTURE, key: 't:t1' });
    expect(answers.at(-1)).toEqual({ id: 8, ok: true });
    expect(st().selectedId).toBe('t1');
  });
});

describe('table tabs', () => {
  const C = 'c0123456789ab';
  const ORDERS = `db:${C}/public/orders` as TabKey;
  const REF = { key: ORDERS, connId: C, schema: 'public', name: 'orders', kind: 'table' as const, view: 'structure' as const };
  const PAYLOAD = { kind: 'db' as const, connId: C, schema: 'public', name: 'orders', view: 'structure' as const, rel: 'table' as const };
  const showIn = (scope: DbScope) => useDb.setState({ loaded: true, snap: { ...EMPTY_DB_SNAPSHOT, connections: [{ conn: { id: C, name: 'acme', env: 'local', scope }, state: 'idle', problem: null, server: null, hasPassword: false, provider: null } as unknown as DbConnView] } });
  const sub = () => (moveToWindowItems(ORDERS)[0] as { submenu: { label: string; disabled?: boolean; tip?: string }[] }).submenu;
  beforeEach(() => {
    useApp.setState({ tabOrder: ['t:t1', ORDERS], dbTabs: [REF], dbPreview: null, activeTab: ORDERS });
    useDb.setState({ tabs: {} });
  });
  afterAll(() => useDb.setState({ snap: EMPTY_DB_SNAPSHOT, loaded: false }));

  test('a connection shown in every project: Move to Window › every other window', () => {
    showIn({ kind: 'all' });
    expect(canMoveToWindow(st(), ORDERS)).toBe(true);
    expect(sub().map((i) => [i.label, !!i.disabled])).toEqual([['beta', false], ['gamma', false]]);
    expect(moveToWindowCommands(ORDERS).map((c) => c.root)).toEqual(['/b', '/c']);
  });
  test('this project\'s connection: the other projects\' windows are disabled, saying whose it is; no palette command', () => {
    showIn({ kind: 'project', root: '/a' });
    expect(sub().map((i) => [i.label, !!i.disabled, i.tip])).toEqual([['beta', true, 'This connection belongs to alpha'], ['gamma', true, 'This connection belongs to alpha']]);
    expect(moveToWindowCommands(ORDERS)).toEqual([]);
  });
  test('a connection this window doesn\'t show (another project\'s, removed), or a malformed key: no Move to Window', () => {
    useDb.setState({ loaded: true, snap: EMPTY_DB_SNAPSHOT });
    expect(canMoveToWindow(st(), ORDERS)).toBe(false);
    expect(moveToWindowItems(ORDERS)).toEqual([]);
    showIn({ kind: 'all' });
    expect(canMoveToWindow(st(), 'db:nope')).toBe(false);
  });
  test('moved: sent with its payload, gone from here (with its state) once the other window took it; refused: it stays', async () => {
    showIn({ kind: 'all' });
    useDb.getState().patchTab(ORDERS, { wrap: true });
    reply = { ok: false, reason: 'failed' };
    await moveToWindow(ORDERS, '/b');
    expect(st().tabOrder).toContain(ORDERS);
    reply = { ok: true };
    await moveToWindow(ORDERS, '/b');
    expect(sent.at(-1)).toEqual({ to: '/b', key: ORDERS, payload: PAYLOAD });
    expect(st().tabOrder).toEqual(['t:t1']);
    expect(st().dbTabs).toEqual([]);
    expect(useDb.getState().tabs).toEqual({});
  });
  test('arriving while this window has it in a pop-out: that window comes forward, no second tab here', async () => {
    useApp.setState({ project: { root: '/b', name: 'beta', realRoot: '/b' }, tabOrder: [], dbTabs: [], openFiles: [], dirty: {}, split: single(), activeTab: 'term', poppedOut: [ORDERS] });
    expect(adoptDecision(st(), { id: 1, deadline: FUTURE, key: ORDERS, payload: PAYLOAD })).toBe('own');
    await applyAdopt({ id: 11, deadline: FUTURE, key: ORDERS, payload: PAYLOAD });
    expect(answers.at(-1)).toEqual({ id: 11, ok: true });
    expect(st().tabOrder).toEqual([]);
    expect(st().dbTabs).toEqual([]);
    expect(st().poppedOut).toEqual([ORDERS]);
    // Not popped out (open in the strip already, or not at all): opened here.
    useApp.setState({ poppedOut: [] });
    expect(adoptDecision(st(), { id: 1, deadline: FUTURE, key: ORDERS, payload: PAYLOAD })).toBe('open');
  });
  test('arriving from another window: opened here in front with its view, answered yes', async () => {
    useApp.setState({ project: { root: '/b', name: 'beta', realRoot: '/b' }, tabOrder: [], dbTabs: [], openFiles: [], dirty: {}, split: single(), activeTab: 'term' });
    await applyAdopt({ id: 9, deadline: FUTURE, key: ORDERS, payload: PAYLOAD });
    expect(answers.at(-1)).toEqual({ id: 9, ok: true });
    expect(st().tabOrder).toEqual([ORDERS]);
    expect(st().dbTabs).toEqual([REF]);
    expect(st().activeKey()).toBe(ORDERS);
  });
});

const w = (o: Partial<Workspace> & { id: string }): Workspace => ({ name: o.id, color: 1, folder: null, order: [], active: null, layout: null, ...o });

describe('Claude sessions and places', () => {
  const twoPlaces = (): WorkspacesState => ({
    on: true, active: 'W1',
    list: [w({ id: 'W1', name: 'Main', order: ['t:t1'] as TabKey[] }), w({ id: 'N', name: 'n8n', folder: '/a/n8n', order: ['t:s1', 'f:/a/n8n/flow.json', 'rev:abc:x'] as TabKey[] })],
    members: { t1: 'W1', s1: 'N' }
  });
  const flow = { path: '/a/n8n/flow.json', rel: 'n8n/flow.json', mode: 'margin', line: null, nonce: 0 } as never;

  test('a session goes as a parcel: its workspace\'s folder, its pin; it leaves with the list main sends', async () => {
    useApp.setState({ ws: twoPlaces(), pins: ['s1'], tabOrder: ['t:t1'] as TabKey[] });
    await moveToWindow('t:s1', '/b');
    expect(sent.at(-1)).toEqual({ to: '/b', key: 't:s1', parcel: { kind: 'tab', places: [], members: {}, folder: '/a/n8n', pins: ['s1'] } });
    expect(st().pins).toEqual([]);
    expect(st().movingAcross).toBeNull();
  });

  test('a workspace goes with its terminals and files; once taken it leaves, its files close and the one before comes forward', async () => {
    useApp.setState({ ws: { ...twoPlaces(), active: 'N' }, tabOrder: ['t:s1', 'f:/a/n8n/flow.json'] as TabKey[], openFiles: [flow], dirty: {}, activeTab: 'term', selectedId: 's1' });
    await moveToWindow('place:N', '/b');
    const p = sent.at(-1)!.parcel!;
    expect(sent.at(-1)!.key).toBe('place:N');
    expect(p).toMatchObject({ kind: 'workspace', folder: '/a/n8n', members: { s1: 'N' } });
    expect(p.places[0]!.order).toEqual(['t:s1', 'f:/a/n8n/flow.json']);
    expect(st().ws!.list.map((x) => x.name)).toEqual(['Main']);
    expect(st().ws!.active).toBe('W1');
    expect(st().openFiles).toEqual([]);
  });

  test('the last workspace leaves one empty "Workspace 1"; a file with unsaved changes stays there', async () => {
    useApp.setState({ ws: { on: true, active: 'N', list: [twoPlaces().list[1]!], members: { s1: 'N' } }, tabOrder: ['t:s1', 'f:/a/n8n/flow.json'] as TabKey[], openFiles: [flow], dirty: {} });
    reply = { ok: true };
    gated = true;
    const going = moveToWindow('place:N', '/b');
    await vi.waitFor(() => expect(gate).not.toBeNull());
    useApp.setState({ dirty: { '/a/n8n/flow.json': true } });
    st().applyTerminals([term('t1')]);
    gate!({ ok: true });
    await going;
    const ws = st().ws!;
    expect(ws.list.map((x) => [x.name, x.folder])).toEqual([['Workspace 1', null]]);
    expect(ws.active).toBe(ws.list[0]!.id);
    expect(st().tabOrder).toEqual(['t:t1', 'f:/a/n8n/flow.json']);
  });

  test('pending: Move to Window is disabled and another move is refused; refusals and failures say why, Cancel says nothing', async () => {
    useApp.setState({ ws: twoPlaces(), pins: ['s1'], resumablesKnown: true, resumables: [] });
    gated = true;
    const going = moveToWindow('place:N', '/b');
    await vi.waitFor(() => expect(gate).not.toBeNull());
    expect(st().movingAcross).toBe('place:N');
    expect((moveToWindowItems('f:/a/x.ts')[0] as { disabled?: boolean }).disabled).toBe(true);
    // Its terminals went with main's list meanwhile: their pins and places stay until the answer.
    st().applyTerminals([term('t1')]);
    expect(st().pins).toEqual(['s1']);
    expect(st().ws!.members.s1).toBe('N');
    gated = false;
    await moveToWindow('t:t1', '/b');
    expect(st().toast?.text).toBe('Another move is waiting for an answer.');
    gate!({ ok: false, reason: 'canceled' });
    await going;
    expect(st().movingAcross).toBeNull();
    expect(st().ws!.list.map((x) => x.id)).toEqual(['W1', 'N']);
    useApp.setState({ toast: null, terminals: [term('t1'), term('s1', true)] });
    reply = { ok: false, reason: 'why', why: { reason: 'session-folder', session: 'api', folder: 'personal' } };
    await moveToWindow('place:N', '/b');
    expect(st().toast?.text).toBe('“api” works in personal, which that window doesn’t have.');
    reply = { ok: false, reason: 'failed' };
    await moveToWindow('place:N', '/b');
    expect(st().toast?.text).toBe('Couldn’t move “n8n” to that window.');
  });

  test('refused here before anything is sent: a session still starting, a file with unsaved changes', async () => {
    useApp.setState({ ws: twoPlaces(), openFiles: [flow], dirty: { '/a/n8n/flow.json': true } });
    await moveToWindow('place:N', '/b');
    expect(sent).toEqual([]);
    expect(st().toast?.text).toBe('Save “flow.json” first, then move it.');
  });
});

describe('released outside the window', () => {
  const twoPlaces = (): WorkspacesState => ({
    on: true, active: 'W1',
    list: [w({ id: 'W1', name: 'Main', order: ['t:t1'] as TabKey[] }), w({ id: 'N', name: 'n8n', folder: '/a/n8n', order: ['t:s1'] as TabKey[] })],
    members: { t1: 'W1', s1: 'N' }
  });
  const across = () => import('./move-across');

  test('a workspace\'s head: main follows it (no ghost, a hint), and its release moves it to the window under the pointer', async () => {
    const m = await across();
    useApp.setState({ ws: twoPlaces() });
    void m.placeDrag('N');
    expect(tears).toEqual([{ key: 'place:N', title: 'n8n', icon: 'view', size: { width: 600, height: 400 } }]);
    cursorReply = { ok: true };
    await m.placeDrag('N', true);
    expect(atCursor.map((r) => [r.key, r.parcel?.kind])).toEqual([['place:N', 'workspace']]);
    expect(tears.at(-1)).toBe('end');
    expect(st().ws!.list.map((x) => x.name)).toEqual(['Main']);
    expect(st().movingAcross).toBeNull();
  });

  test('a head dragged with no other project window open: main is told nothing; once one is, the drag is followed to its end', async () => {
    const { placeDragOut } = await import('./move-window');
    useApp.setState({ ws: twoPlaces(), projectWindows: [WINDOWS[0]!] });
    expect(st().projectWindows.length).toBe(1);
    await placeDragOut('N');
    await placeDragOut('N', true);
    expect(tears).toEqual([]);
    useApp.setState({ projectWindows: WINDOWS });
    await placeDragOut('N');
    expect(tears).toHaveLength(1);
    // The other window closed meanwhile: the drag main follows still ends.
    useApp.setState({ projectWindows: [WINDOWS[0]!] });
    await placeDragOut('N', true);
    expect(tears.at(-1)).toBe('end');
  });

  test('released over no window that takes it: nothing moves, nothing said', async () => {
    const m = await across();
    useApp.setState({ ws: twoPlaces() });
    expect(await m.dropAtCursor('place:N')).toBe(false);
    expect(atCursor).toHaveLength(1);
    expect(st().ws!.list.map((x) => x.name)).toEqual(['Main', 'n8n']);
    expect(st().movingAcross).toBeNull();
    expect(st().toast).toBeNull();
  });

  test('refused here: main only says whether a window was there; there, the toast says why', async () => {
    const m = await across();
    const flow = { path: '/a/n8n/flow.json', rel: 'n8n/flow.json', mode: 'margin', line: null, nonce: 0 } as never;
    useApp.setState({ ws: { ...twoPlaces(), list: [twoPlaces().list[0]!, w({ id: 'N', name: 'n8n', folder: '/a/n8n', order: ['t:s1', 'f:/a/n8n/flow.json'] as TabKey[] })] }, openFiles: [flow], dirty: { '/a/n8n/flow.json': true } });
    expect(await m.dropAtCursor('place:N')).toBe(false);
    expect(atCursor).toEqual([{ key: 'place:N', parcel: null }]);
    expect(st().toast).toBeNull();
    cursorReply = { ok: false, reason: 'refused' };
    expect(await m.dropAtCursor('place:N')).toBe(true);
    expect(st().toast?.text).toBe('Save “flow.json” first, then move it.');
  });

  test('a Claude session\'s tab goes with its parcel; a plain terminal\'s is not this module\'s (a pop-out, or main moves it)', async () => {
    const m = await across();
    useApp.setState({ ws: twoPlaces(), pins: ['s1'] });
    cursorReply = { ok: true };
    expect(await m.dropAtCursor('t:s1')).toBe(true);
    expect(atCursor.at(-1)).toEqual({ key: 't:s1', parcel: { kind: 'tab', places: [], members: {}, folder: '/a/n8n', pins: ['s1'] } });
    expect(st().pins).toEqual([]);
    expect(await m.dropAtCursor('t:t1')).toBe(false);
    expect(atCursor).toHaveLength(1);
  });
});

describe('Remove › Move to …: what uses a folder goes to its window', () => {
  const N8N = { path: '/x/n8n', realPath: '/x/n8n', name: 'n8n', color: 2 };
  const at = (id: string, cwd: string, session = false): TerminalInfo => ({ ...term(id, session), cwd });
  const world = (on = true) => useApp.setState({
    folders: [N8N],
    terminals: [term('t1'), at('s1', '/x/n8n', true), at('s3', '/x/n8n/sub', true), at('t2', '/x/n8n')],
    ws: {
      on, active: 'W1',
      list: [w({ id: 'W1', name: 'Main', order: ['t:t1', 't:s3', 't:t2', 'f:/x/n8n/notes.md'] as TabKey[] }), w({ id: 'N', name: 'n8n', folder: '/x/n8n', order: ['t:s1', 'f:/x/n8n/flow.json'] as TabKey[] })],
      members: { t1: 'W1', s3: 'W1', t2: 'W1', s1: 'N' }
    },
    tabOrder: ['t:t1', 't:s3', 't:t2', 'f:/x/n8n/notes.md'] as TabKey[],
    openFiles: [{ path: '/x/n8n/notes.md', rel: 'notes.md', mode: 'margin', line: null, nonce: 0 } as never, { path: '/x/n8n/flow.json', rel: 'flow.json', mode: 'margin', line: null, nonce: 0 } as never],
    dirty: {}, pins: ['s3']
  });
  const across = () => import('./move-across');

  test('each workspace starting there (its activities along), then the sessions, terminals and file tabs left; once moved they leave here', async () => {
    world();
    const m = await across();
    expect(await m.moveFolderOut('/x/n8n')).toBeNull();
    expect(movedOut).toHaveLength(1);
    expect(movedOut[0]!.path).toBe('/x/n8n');
    expect(movedOut[0]!.parts.map((p) => [p.key, p.parcel?.kind])).toEqual([['place:N', 'workspace'], ['t:s3', 'tab'], ['t:t2', undefined], ['f:/x/n8n/notes.md', undefined]]);
    expect(movedOut[0]!.parts[1]!.parcel).toEqual({ kind: 'tab', places: [], members: {}, folder: null, pins: ['s3'] });
    // A plain terminal and a file keep how they were shown.
    expect(movedOut[0]!.parts[2]!.payload).toEqual({ kind: 'terminal', ask: false });
    expect(movedOut[0]!.parts[3]!.payload).toMatchObject({ kind: 'file', mode: 'margin' });
    expect(st().ws!.list.map((x) => x.name)).toEqual(['Main']);
    expect(st().pins).toEqual([]);
    expect(st().tabOrder).not.toContain('f:/x/n8n/notes.md');
    expect(st().movingAcross).toBeNull();
    expect(st().toast?.text).toBe('Moved what used “n8n” to its own window');
    // Over a window whose own folder holds it: named.
    world();
    useApp.setState({ projectWindows: [...WINDOWS, { root: '/x', name: 'x' }] });
    expect(await m.moveFolderOut('/x/n8n')).toBeNull();
    expect(st().toast?.text).toBe('Moved what used “n8n” to “x”');
    expect(m.homeOf(N8N)).toBe('x');
    // A window opened by a linked spelling of its folder: found by where it really is.
    useApp.setState({ projectWindows: [...WINDOWS, { root: '/link/y', realRoot: '/x', name: 'y' }] });
    expect(m.homeOf(N8N)).toBe('y');
  });

  test('refused here (a file with unsaved changes, a session starting): nothing is sent, the reason comes back for the sheet', async () => {
    world();
    useApp.setState({ dirty: { '/x/n8n/notes.md': true } });
    const m = await across();
    expect(await m.moveFolderOut('/x/n8n')).toBe('Save “notes.md” first, then move it.');
    // A Claude session starting has no session yet.
    useApp.setState({ dirty: {}, starting: { s3: 1 } as never, terminals: st().terminals.map((x) => (x.id === 's3' ? { ...x, session: null } : x)) });
    expect(await m.moveFolderOut('/x/n8n')).toBe('“s3” is still starting. Move it once it’s ready.');
    // A file or a terminal shown in a pop-out.
    world();
    useApp.setState({ poppedOut: ['f:/x/n8n/notes.md'] as TabKey[] });
    expect(await m.moveFolderOut('/x/n8n')).toBe('Move its pop-out windows back first.');
    useApp.setState({ poppedOut: ['t:t2'] as TabKey[] });
    expect(await m.moveFolderOut('/x/n8n')).toBe('Move its pop-out windows back first.');
    useApp.setState({ poppedOut: [] });
    expect(movedOut).toEqual([]);
  });

  test('refused there: nothing left here; a part that failed after others moved: those leave, the rest stays, the failure comes back', async () => {
    world();
    const m = await across();
    outReply = () => ({ moved: [], result: { ok: false, reason: 'why', why: { reason: 'session-folder', session: 'api', folder: 'alpha' } } });
    expect(await m.moveFolderOut('/x/n8n')).toBe('“api” works in alpha, which that window doesn’t have.');
    expect(st().ws!.list.map((x) => x.name)).toEqual(['Main', 'n8n']);
    outReply = () => ({ moved: ['place:N'], result: { ok: false, reason: 'failed' } });
    expect(await m.moveFolderOut('/x/n8n')).toBe('Couldn’t move “n8n” to that window.');
    expect(st().ws!.list.map((x) => x.name)).toEqual(['Main']);
    expect(st().pins).toEqual(['s3']);
  });

  test('workspaces off: the workspaces starting there stay, back on the window\'s folder once it leaves; the rest moves', async () => {
    world(false);
    const m = await across();
    expect(await m.moveFolderOut('/x/n8n')).toBeNull();
    expect(movedOut[0]!.parts.map((p) => p.key)).toEqual(['t:s1', 't:s3', 't:t2', 'f:/x/n8n/notes.md', 'f:/x/n8n/flow.json']);
    expect(st().ws!.list.find((x) => x.id === 'N')!.folder).toBeNull();
  });
});

describe('arriving from another window', () => {
  const parcel = (): Parcel => ({
    kind: 'workspace', folder: '/a/n8n', pins: ['s1'], members: { s1: 'N' },
    places: [{ id: 'N', name: 'n8n', color: 4, folder: '/a/n8n', order: ['t:s1', 'f:/a/n8n/flow.json'], active: 't:s1', layout: null }]
  });
  const req = (o: Partial<AdoptRequest> = {}): AdoptRequest => ({
    id: 21, deadline: FUTURE, key: 'place:N', parcel: parcel(), files: [{ path: '/a/n8n/flow.json', rel: 'n8n/flow.json' }], from: { root: '/a', name: 'alpha' }, added: '/a/n8n', back: 'tok', ...o
  });
  beforeEach(() => {
    useApp.setState({
      project: { root: '/b', name: 'beta', realRoot: '/b' }, terminals: [term('x'), term('s1', true)], tabOrder: ['t:x', 't:s1', 'f:/b/y.ts'] as TabKey[],
      openFiles: [{ path: '/b/y.ts', rel: 'y.ts', mode: 'margin', line: null, nonce: 0 } as never], dirty: {}, ws: null, activeTab: 'term', selectedId: 'x', split: single()
    });
  });

  test('workspaces off: turned on (its tabs become "Workspace 1"), the workspace lands last and comes forward; the toast offers Move Back', async () => {
    await applyAdopt(req());
    expect(answers.at(-1)).toEqual({ id: 21, ok: true });
    const ws = st().ws!;
    expect(ws.on).toBe(true);
    expect(ws.list.map((x) => [x.name, x.folder])).toEqual([['Workspace 1', null], ['n8n', '/a/n8n']]);
    expect(ws.list[0]!.order).toEqual(['t:x', 'f:/b/y.ts']);
    expect(ws.active).toBe(ws.list[1]!.id);
    expect(ws.members.s1).toBe(ws.list[1]!.id);
    expect(st().tabOrder.filter((k) => !['services', 'review', 'history', 'background'].includes(k))).toEqual(['t:s1', 'f:/a/n8n/flow.json']);
    expect(st().pins).toEqual(['s1']);
    expect(st().toast?.text).toBe('Moved “n8n” here from alpha');
    expect((st().toast?.action as { label: string }).label).toBe('Move Back');
  });

  test('Move Back: everything goes back with the token, and the folder the move added goes when nothing here uses it', async () => {
    useApp.setState({ folders: [{ path: '/b', realPath: '/b', name: 'beta', color: 1 }, { path: '/a/n8n', realPath: '/a/n8n', name: 'n8n', color: 2 }] });
    await applyAdopt(req());
    const newId = st().ws!.list[1]!.id;
    gated = true;
    (st().toast!.action as { run: () => void }).run();
    await vi.waitFor(() => expect(gate).not.toBeNull());
    expect(sent[0]).toMatchObject({ to: '/a', key: `place:${newId}`, back: 'tok', parcel: { kind: 'workspace', folder: '/a/n8n' } });
    // Its terminal went with main's list before the answer.
    st().applyTerminals([term('x')]);
    gate!({ ok: true });
    await vi.waitFor(() => expect(removed).toEqual(['/a/n8n']));
    expect(st().ws!.list.map((x) => x.name)).toEqual(['Workspace 1']);
  });

  test('no: a terminal of the parcel this window doesn\'t list, past the deadline, or no room left (answered at the question)', async () => {
    await applyAdopt(req({ parcel: { ...parcel(), members: { zz: 'N' } } }));
    expect(answers.at(-1)).toEqual({ id: 21, ok: false });
    await applyAdopt(req({ deadline: Date.now() - 1 }));
    expect(answers.at(-1)).toEqual({ id: 21, ok: false });
    const full: WorkspacesState = { on: true, active: 'T1', list: [w({ id: 'T1' }), ...Array.from({ length: 20 }, (_, i) => w({ id: `a${i}`, parent: 'T1' }))], members: {} };
    useApp.setState({ ws: full });
    const ask = (kind: Parcel['kind'], id: number): MoveAsk => ({ id, from: { root: '/a', name: 'alpha' }, what: { kind, name: 'x', sessions: 1, terminals: 0, files: 0, split: false }, add: null });
    const { askMove } = await import('./move-across');
    askMove(ask('activity', 31));
    expect(choices).toEqual([{ id: 31, choice: 'limit-activities' }]);
    expect(st().moveAsks).toEqual([]);
    askMove(ask('workspace', 32));
    expect(st().moveAsks.map((a) => a.id)).toEqual([32]);
  });

  test('no room once workspaces were turned on for it: refused, and they are off again as they were', async () => {
    const hidden: WorkspacesState = { on: false, active: 'T0', list: Array.from({ length: 20 }, (_, i) => w({ id: `T${i}`, name: `W${i}` })), members: {} };
    useApp.setState({ ws: hidden });
    await applyAdopt(req());
    expect(answers.at(-1)).toEqual({ id: 21, ok: false });
    expect(st().ws!.on).toBe(false);
    expect(st().ws!.list).toHaveLength(20);
  });

  test('a session\'s tab joins the strip here, pinned as it was; workspaces stay off', async () => {
    await applyAdopt(req({ key: 't:s1', parcel: { kind: 'tab', places: [], members: {}, folder: null, pins: ['s1'] }, files: [], added: null }));
    expect(answers.at(-1)).toEqual({ id: 21, ok: true });
    expect(st().ws).toBeNull();
    expect(st().pins).toEqual(['s1']);
    expect(st().toast?.text).toBe('Moved “s1” here from alpha');
  });
});
