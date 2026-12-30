import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { KEY, loadFaces, MAX_FACES, parseFaces, relinkFace, withFace } from './faces';
import { chatFront, chatOn, dockOf, overDock } from './slice';
import { reloadFor } from '../storage-sync';
import { useApp } from '../store';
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

test('what floats over a session finds its own chat’s field, and the bottom where there is none', () => {
  expect([dockOf('t1'), dockOf('t2')]).toEqual(['--chat-t1', '--chat-t2']);
  expect([overDock('t1'), overDock(null)]).toEqual([{ '--dock': 'anchor(--chat-t1 top, 0px)' }, undefined]);
});
