import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { stopRestartLoop } from '../session-restart';
import { useApp } from '../store';
import { comingText, resume } from './resume';
import { chatFronts } from './slice';

// A session that is over, and how its conversation goes on: in the terminal it was in, or in another one.

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
const over = { sessionId: 's1', title: 'Fix', cwd: '/p' };
const session = { sessionId: 's1', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } as SessionInfo;
const term = (id: string, o: Partial<TerminalInfo> = {}): TerminalInfo => ({ id, projectRoot: '/p', cwd: '/p', title: 'Fix', name: null, color: '#fff', foreground: 'zsh', createdAt: 0, session: null, over, ...o });
const claude = { resumeInPlace: vi.fn<(id: string, sessionId: string) => Promise<string | null>>(), resume: vi.fn<(...a: unknown[]) => Promise<TerminalInfo>>(), history: vi.fn(async () => []) };
const state = () => useApp.getState();
const coming = (id = 't1') => comingText(state(), state().terminals.find((t) => t.id === id)!);
/** All that is on its way has come. */
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  const kept = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  g.window = { atelier: { chat: { offered: true }, claude, terminals: { list: async () => state().terminals, input: vi.fn() } } };
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, chatView: true }, terminals: [term('t1')], selectedId: 't1', starting: {}, restarts: {}, toast: null });
  state().setFace('t1', 'chat');
  claude.resumeInPlace.mockResolvedValue("claude --resume 's1'");
});
afterEach(() => { stopRestartLoop(); vi.clearAllTimers(); vi.useRealTimers(); vi.clearAllMocks(); useApp.setState({ terminals: [], chatFaces: [], starting: {}, restarts: {}, toast: null, settings: DEFAULT_SETTINGS }); delete g.window; delete g.localStorage; });

test('what is said while it comes back: that it restarts, or that it starts', () => {
  const at = (t: Partial<TerminalInfo>, o: Partial<ReturnType<typeof state>> = {}) => comingText({ restarts: {}, starting: {}, ...o }, term('t1', t));
  const phase = { kind: 'exiting', since: 0 } as const, restarts = { t1: { armed: false, sessionId: 's1', command: 'c', phase } } as const;
  expect([at({}), at({ session }), at({ session, over: undefined }, { restarts: { t1: { armed: true } } })]).toEqual([null, null, null]);
  expect([at({ session, over: undefined }, { restarts }), at({}, { restarts, starting: { t1: 1 } })]).toEqual(['Restarting…', 'Restarting…']);
  expect([at({}, { starting: { t1: 1 } }), at({ over: { ...over, comes: true } }), at({}, { restarts: { t1: { ...restarts.t1, resumes: true } }, starting: { t1: 1 } })]).toEqual(Array(3).fill('Starting…'));
});

test('it goes on where it was, said to be starting from the moment it is asked for, and asked for once', async () => {
  let answer = (_: string | null) => {};
  claude.resumeInPlace.mockReturnValue(new Promise((ok) => { answer = ok; }));
  void resume('t1');
  void resume('t1');
  expect([claude.resumeInPlace.mock.calls, coming()]).toEqual([[['t1', 's1']], 'Starting…']);
  answer("claude --resume 's1'");
  await flush();
  expect([state().restarts.t1, coming(), claude.resume.mock.calls]).toEqual([expect.objectContaining({ armed: false, resumes: true, sessionId: 's1', command: "claude --resume 's1'" }), 'Starting…', []]);
  void resume('t1');
  expect(claude.resumeInPlace).toHaveBeenCalledTimes(1);
});

test('where its terminal is somebody else’s by now, in a new one: with all that was the old one’s, which is a terminal like any other', async () => {
  claude.resumeInPlace.mockResolvedValue(null);
  claude.resume.mockImplementation(async () => term('t9', { over: { ...over, comes: true } }));
  useApp.setState({ size: { cols: 90, rows: 30 }, taskLinks: { t1: { id: 'x' } as never } });
  await resume('t1');
  await flush();
  expect(claude.resume.mock.calls).toEqual([['s1', 90, 30, undefined, 't1']]);
  // Its row among the past ones goes.
  expect(claude.history).toHaveBeenCalledTimes(1);
  expect([state().selectedId, coming('t9'), chatFronts(state()), Object.keys(state().taskLinks), state().restarts]).toEqual(['t9', 'Starting…', 't9', ['t9'], {}]);
  state().applyTerminals([term('t1', { over: null }), term('t9', { over: { ...over, comes: true } })]);
  expect([coming('t1'), coming('t9'), chatFronts(state())]).toEqual([null, 'Starting…', 't9']);
});

test('one that can’t is said, and can be asked for again', async () => {
  claude.resumeInPlace.mockResolvedValue(null);
  claude.resume.mockRejectedValue(new Error('gone'));
  await resume('t1');
  expect([state().toast?.text, coming(), chatFronts(state())]).toEqual(['This conversation can no longer be resumed', null, 't1']);
  // Main didn't answer at all.
  claude.resumeInPlace.mockRejectedValue(new Error('gone'));
  useApp.setState({ toast: null });
  await resume('t1');
  expect([state().toast?.text, coming(), claude.resumeInPlace.mock.calls.length, claude.resume.mock.calls.length]).toEqual(['This conversation can no longer be resumed', null, 2, 1]);
});

test('nothing is started where Claude is there, or nobody was', async () => {
  useApp.setState({ terminals: [term('t1', { session, over: undefined }), term('t2', { over: undefined }), term('t3', { over: null }), term('t4', { over: { ...over, comes: true } })] });
  for (const id of ['t1', 't2', 't3', 't4', 'none']) await resume(id);
  expect(claude.resumeInPlace.mock.calls).toEqual([]);
});
