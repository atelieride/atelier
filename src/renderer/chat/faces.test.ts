import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { KEY, loadFaces, MAX_FACES, parseFaces, relinkFace, withFace } from './faces';
import { chatFront, chatFronts, chatOn, dockOf, overDock } from './slice';
import { reloadFor } from '../storage-sync';
import { useApp } from '../store';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { DEFAULT_SETTINGS } from '@shared/settings';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';

// Which face each terminal shows, its chat or its terminal, and when the chat can be used at all.

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
const store = new Map<string, string>();
const session = { sessionId: 's1', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } as SessionInfo;
const term = (id: string, s: SessionInfo | null = session): TerminalInfo => ({ id, projectRoot: '/p', cwd: '/p', title: 'Fix', name: null, color: '#fff', foreground: 'claude', createdAt: 0, session: s });

beforeEach(() => {
  store.clear();
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  g.window = { atelier: { chat: { offered: true } } };
  useApp.setState({ chatFaces: [], settings: { ...DEFAULT_SETTINGS, chatView: true }, terminals: [term('t1'), term('t2')] });
});
afterEach(() => { delete g.window; delete g.localStorage; });

test('a terminal shows its terminal until it is asked for its chat; the choice is kept, and read back', () => {
  expect(chatFront(useApp.getState(), 't1')).toBe(false);
  useApp.getState().setFace('t1', 'chat');
  expect(chatFront(useApp.getState(), 't1')).toBe(true);
  expect(chatFront(useApp.getState(), 't2')).toBe(false);
  expect(loadFaces()).toEqual(['t1']);
  useApp.getState().setFace('t1', 'terminal');
  expect(chatFront(useApp.getState(), 't1')).toBe(false);
  expect(loadFaces()).toEqual([]);
});

test('a terminal that is up over its chat isn’t hidden behind it, and that is still the face it shows', () => {
  for (const id of ['t1', 't2']) useApp.getState().setFace(id, 'chat');
  expect(chatFronts(useApp.getState())).toBe('t1 t2');
  useApp.setState({ chatPeeks: ['t1'] });
  expect([chatFronts(useApp.getState()), chatFront(useApp.getState(), 't1')]).toEqual(['t2', true]);
  useApp.setState({ chatPeeks: [] });
});

test('a choice made in another window is not lost by one made here, and reaches this window', () => {
  store.set(KEY, JSON.stringify(['t2']));
  useApp.getState().setFace('t1', 'chat');
  expect(loadFaces()).toEqual(['t2', 't1']);
  expect(useApp.getState().chatFaces).toEqual(['t2', 't1']);
  store.set(KEY, JSON.stringify(['t1']));
  expect(reloadFor(KEY)).toEqual({ chatFaces: ['t1'] });
});

test('a saved value that makes no sense is no choice; the oldest go past the most kept', () => {
  for (const raw of [null, '', '{', '{"t1":true}', '7', '[1,null,"",["t1"]]']) expect(parseFaces(raw), String(raw)).toEqual([]);
  expect(parseFaces('["t1","t2","t1"]')).toEqual(['t1', 't2']);
  let ids: string[] = [];
  for (let i = 0; i < MAX_FACES + 5; i++) ids = withFace(ids, `t${i}`, 'chat');
  expect(ids).toHaveLength(MAX_FACES);
  expect(ids[0]).toBe('t5');
  expect(withFace(['t1', 't2'], 't1', 'chat')).toEqual(['t2', 't1']);
});

test('a choice another window has already undone still holds here, before the news of it arrives', () => {
  useApp.getState().setFace('t1', 'chat');
  // The other window put the terminal back: storage says so, this window doesn't know yet.
  store.set(KEY, '[]');
  useApp.getState().setFace('t1', 'terminal');
  expect(chatFront(useApp.getState(), 't1')).toBe(false);
});

test('storage that refuses the value: the choice holds in this window', () => {
  g.localStorage = { getItem: () => { throw new Error('no storage'); }, setItem: () => { throw new Error('full'); } };
  useApp.getState().setFace('t1', 'chat');
  expect(chatFront(useApp.getState(), 't1')).toBe(true);
  useApp.getState().setFace('t2', 'chat');
  expect(useApp.getState().chatFaces).toEqual(['t1', 't2']);
});

test('a session resumed in a new terminal keeps its face', () => {
  expect(relinkFace(['t1', 't2'], 't1', 't9')).toEqual(['t9', 't2']);
  expect(relinkFace(['t2'], 't1', 't9')).toEqual(['t2']);
  expect(relinkFace(['t1', 't9'], 't1', 't9')).toEqual(['t9']);
  useApp.setState({ terminals: [term('t1'), term('t9')] });
  useApp.getState().setFace('t1', 'chat');
  useApp.getState().phoneResumed('t1', 't9');
  expect(chatFront(useApp.getState(), 't9')).toBe(true);
  expect(loadFaces()).toEqual(['t9']);
});

test('what was being written to a session follows it into its new terminal, whatever it shows', async () => {
  const { drafts, EMPTY } = await import('./draft');
  drafts.set('t1', { ...EMPTY, text: 'Then the tests' });
  useApp.getState().phoneResumed('t1', 't9');
  await vi.waitFor(() => expect([drafts.get('t1').text, drafts.get('t9').text]).toEqual(['', 'Then the tests']));
  // Off is off: nothing of the chat loads, or changes.
  useApp.setState({ settings: DEFAULT_SETTINGS });
  useApp.getState().phoneResumed('t9', 't10');
  await new Promise((r) => setTimeout(r, 20));
  expect([drafts.get('t9').text, drafts.get('t10').text]).toEqual(['Then the tests', '']);
  drafts.set('t9', EMPTY);
});

test('nothing is written while nobody chose the chat', () => {
  useApp.getState().phoneResumed('t1', 't9');
  useApp.getState().setFace('t1', 'terminal');
  expect([...store.keys()]).not.toContain(KEY);
});

test('off, on a page that has no chat, or with no Claude in the terminal: every terminal shows its terminal', () => {
  useApp.getState().setFace('t1', 'chat');
  const s = useApp.getState();
  expect(chatOn(s)).toBe(true);
  expect(chatOn({ settings: DEFAULT_SETTINGS })).toBe(false);
  expect(chatFront({ ...s, settings: DEFAULT_SETTINGS }, 't1')).toBe(false);
  expect(chatFront({ ...s, terminals: [term('t1', null)] }, 't1')).toBe(false);
  expect(chatFront(s, 'gone')).toBe(false);
  expect(chatFront(s, null)).toBe(false);
  g.window = { atelier: { chat: { offered: false } } };
  expect(chatOn(s)).toBe(false);
  expect(chatFront(s, 't1')).toBe(false);
});

describe('with Claude Code between two sessions, as at a /clear', () => {
  const list = (s: SessionInfo | null, o: Partial<TerminalInfo> = {}) => useApp.getState().applyTerminals([{ ...term('t1', s), ...o }, term('t2', s)]);
  /** Whether its chat is in front, and the session each of the two has. */
  const now = () => { const s = useApp.getState(); return [chatFront(s, 't1'), ...s.terminals.map((t) => t.session?.sessionId ?? null)]; };
  beforeEach(() => { vi.useFakeTimers(); useApp.getState().setFace('t1', 'chat'); list(session); });
  afterEach(() => { vi.useRealTimers(); resetPlatformForTests(); useApp.setState({ terminals: [], restarts: {} }); });

  test('a chat in front stays there, with the session it had until the next one comes', () => {
    // However its program is called.
    list(null, { foreground: 'node' });
    expect(now()).toEqual([true, 's1', null]);
    vi.advanceTimersByTime(1500);
    list(null);
    expect(now()).toEqual([true, 's1', null]);
    list({ ...session, sessionId: 's2' });
    vi.advanceTimersByTime(5000);
    expect(now()).toEqual([true, 's2', 's2']);
    // Each time has its own two seconds.
    list(null);
    vi.advanceTimersByTime(1500);
    expect(now()).toEqual([true, 's2', null]);
  });

  test('it goes when none comes, and as soon as Claude itself has gone', () => {
    list(null);
    vi.advanceTimersByTime(1500);
    list(null);
    vi.advanceTimersByTime(600);
    expect(now()).toEqual([false, null, null]);
    list(null);
    expect(now()).toEqual([false, null, null]);
    list(session);
    list(null, { foreground: 'zsh' });
    expect(now()).toEqual([false, null, null]);
  });

  test('each of several for its own time, and a list that is over is never there again', () => {
    useApp.getState().setFace('t2', 'chat');
    const both = (a: SessionInfo | null, b: SessionInfo | null) => useApp.getState().applyTerminals([term('t1', a), term('t2', b)]);
    both(null, session);
    vi.advanceTimersByTime(1000);
    both(null, null);
    vi.advanceTimersByTime(1100);
    expect(now()).toEqual([false, null, 's1']);
    vi.advanceTimersByTime(1000);
    expect(now()).toEqual([false, null, null]);
    both(null, null);
    both(session, session);
    both(null, null);
    both({ ...session, sessionId: 's2' }, { ...session, sessionId: 's3' });
    vi.advanceTimersByTime(5000);
    expect(now()).toEqual([true, 's2', 's3']);
  });

  test('on Windows the shell is named as soon as a session goes: there it is for as long, whatever is said to run', () => {
    initPlatform('win32');
    list(null, { foreground: 'powershell.exe' });
    expect(now()[0]).toBe(true);
    vi.advanceTimersByTime(2100);
    expect(now()[0]).toBe(false);
  });

  test('a session that restarts, or whose chat isn’t in front, has none meanwhile', () => {
    useApp.setState({ restarts: { t1: { armed: false, sessionId: 's1', command: 'claude --resume s1', phase: { kind: 'exiting', since: Date.now() } } } });
    list(null);
    expect(now()).toEqual([false, null, null]);
    useApp.setState({ restarts: {}, settings: DEFAULT_SETTINGS });
    list(session);
    list(null);
    expect(now()).toEqual([false, null, null]);
  });
});

test('what floats over a session finds its own chat’s field, and the bottom where there is none', () => {
  expect([dockOf('t1'), dockOf('t2')]).toEqual(['--chat-t1', '--chat-t2']);
  expect([overDock('t1'), overDock(null)]).toEqual([{ '--dock': 'anchor(--chat-t1 top, 0px)' }, undefined]);
});
