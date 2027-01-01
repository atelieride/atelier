import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Resumable, TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { resumeMenu } from '../menus';
import { useApp } from '../store';
import { openFileAt } from './files';
import { readSide } from './mount';
import { resumePast } from './resume';

// A past conversation in its sheet: what leads to it, what takes its place, and how it goes on.

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
const session = { sessionId: 's1', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } as SessionInfo;
const term = (id: string, o: Partial<TerminalInfo> = {}): TerminalInfo => ({ id, projectRoot: '/p', cwd: '/p', title: 'Fix', name: null, color: '#fff', foreground: 'claude', createdAt: 0, session: null, ...o });
const row: Resumable = { id: 'r1', projectRoot: '/p', cwd: '/p', title: 'Fix', color: '#fff', sessionId: 's1', endedAt: 1 };
const resume = { there: vi.fn<(...a: unknown[]) => Promise<TerminalInfo>>(), waiting: vi.fn<(...a: unknown[]) => Promise<TerminalInfo>>() };
const files = { resolve: vi.fn<(p: string) => Promise<{ path: string; rel: string } | null>>(), claudeTemp: { open: async () => null }, outside: { open: async () => null } };
const state = () => useApp.getState();
const asked = { sessionId: 's1', title: 'Fix' };

beforeEach(() => {
  vi.useFakeTimers();
  const kept = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  g.window = { atelier: { chat: { offered: true }, files, claude: { resume: resume.there, history: async () => [] }, terminals: { list: async () => state().terminals, resume: resume.waiting } } };
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, chatView: true }, project: { root: '/p', name: 'p' } as never, terminals: [term('t1')], resumables: [], selectedId: 't1', starting: {}, size: { cols: 90, rows: 30 }, toast: null, past: null });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.clearAllMocks(); useApp.setState({ project: null, terminals: [], resumables: [], selectedId: null, chatFaces: [], starting: {}, toast: null, past: null, paletteOpen: false, menu: null, settings: DEFAULT_SETTINGS }); delete g.window; delete g.localStorage; });

test('⌥Enter on its row in the palette, or its row’s menu, leads to it; nothing does while the chat is off', () => {
  useApp.setState({ resumables: [row] });
  const names = () => resumeMenu('r1', () => {}).flatMap((i) => (i === 'sep' ? [] : [i.label])), read = () => resumeMenu('r1', () => {}).find((i) => i !== 'sep' && i.label === 'Read Conversation') as { run: () => void };
  const to = readSide(asked)!;
  expect([to.sideLabel, names().slice(0, 3)]).toEqual(['to read', ['Resume', 'Read Conversation', 'Pin']]);
  // Once the palette has gone, which hands the keyboard back as it goes.
  to.side();
  expect(state().past).toBeNull();
  vi.runAllTimers();
  expect(state().past).toEqual(asked);
  state().readPast(null);
  read().run();
  vi.runAllTimers();
  expect(state().past).toMatchObject({ sessionId: 's1', title: 'Fix' });

  useApp.setState({ settings: DEFAULT_SETTINGS });
  expect([readSide(asked), names().slice(0, 2)]).toEqual([undefined, ['Resume', 'Pin']]);
});

test('it comes over the window, and what floated there goes', () => {
  useApp.setState({ paletteOpen: true, menu: { x: 1, y: 1, items: [] } as never, sessionPanel: 't1', bgPopover: 't1' as never });
  state().readPast(asked);
  expect(state()).toMatchObject({ past: asked, paletteOpen: false, menu: null, sessionPanel: null, bgPopover: null });
  // What takes its place is there as it goes.
  useApp.setState({ paletteOpen: true });
  state().readPast(null);
  expect(state()).toMatchObject({ past: null, paletteOpen: true });
});

test('a file opened from it takes its place; one that isn’t there any more leaves it', async () => {
  const opened: unknown[] = [];
  useApp.setState({ openFile: (...a: unknown[]) => { opened.push([state().past, a[0]]); } } as never);
  state().readPast(asked);
  files.resolve.mockResolvedValue(null);
  await openFileAt('/p/a.ts', '/p');
  expect([state().past, opened, state().toast]).toMatchObject([asked, [], { text: 'a.ts isn’t there any more' }]);
  files.resolve.mockResolvedValue({ path: '/p/a.ts', rel: 'a.ts' });
  await openFileAt('/p/a.ts', '/p');
  expect(opened).toEqual([[null, '/p/a.ts']]);
});

test('it goes on in a session of its own, with its chat in front', async () => {
  state().readPast(asked);
  resume.there.mockResolvedValue(term('t2'));
  const goes = resumePast({ ...asked, account: 'work' });
  expect(state().past).toBeNull();
  await goes;
  expect([resume.there.mock.calls, state().selectedId, state().chatFaces, resume.waiting.mock.calls]).toEqual([[['s1', 90, 30, 'work']], 't2', ['t2'], []]);
});

test('one that waits under Resume comes back as its row does; one that is open by now is shown', async () => {
  useApp.setState({ resumables: [row] });
  resume.waiting.mockResolvedValue(term('t2'));
  await resumePast(asked);
  expect([resume.waiting.mock.calls, state().selectedId, state().chatFaces]).toEqual([[['r1', 90, 30]], 't2', ['t2']]);
  useApp.setState({ resumables: [], terminals: [term('t2'), term('t3', { session })], selectedId: 't2' });
  await resumePast(asked);
  expect([state().selectedId, state().chatFaces, resume.there.mock.calls]).toEqual(['t3', ['t2', 't3'], []]);
});

test('one that can’t go on says so, and nothing changes face', async () => {
  resume.there.mockRejectedValue(new Error('no such session'));
  await resumePast(asked);
  useApp.setState({ resumables: [row] });
  resume.waiting.mockRejectedValue(new Error('gone'));
  const said = state().toast;
  useApp.setState({ toast: null });
  await resumePast(asked);
  expect([said, state().toast]).toMatchObject(Array(2).fill({ text: 'This conversation can no longer be resumed' }));
  expect([state().chatFaces, state().selectedId]).toEqual([[], 't1']);
});
