import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { useApp } from '../store';
import { drafts, EMPTY } from './draft';
import { sayWhatIsLost } from './lost';

const its = vi.hoisted(() => ({ waits: new Map<string, string[]>(), copied: [] as string[] }));
vi.mock('./use-chat', () => ({ chatNow: (id: string) => (its.waits.has(id) ? { pending: its.waits.get(id)!.map((text) => ({ text, as: 'words' })) } : null) }));
vi.mock('../clipboard', () => ({ copyText: async (text: string) => { its.copied.push(text); return true; } }));

const g = globalThis as unknown as { window?: unknown };
const COMES = { sessionId: null, title: 'Checkout totals', cwd: '/p', comes: true as const };
const term = (id: string, o: Partial<TerminalInfo> = {}) => ({ id, title: 'Checkout totals', session: null, ...o }) as TerminalInfo;
/** The window's list says so now. */
const now = (...terminals: TerminalInfo[]) => useApp.setState({ terminals });
const front = (id: string) => useApp.setState({ activeTab: 'term', selectedId: id });
/** What is said, taken away so that it is seen whether it is said again. */
const said = () => { const { toast } = useApp.getState(); useApp.setState({ toast: null }); return toast && [toast.text, toast.ms]; };
const HERE = ['Claude didn’t start: what you wrote didn’t go in', 20_000], THERE = ['“Checkout totals” didn’t start: what you wrote didn’t go in', 20_000];

let off = () => {};
beforeEach(() => {
  g.window = { atelier: { chat: { offered: true } } };
  its.waits = new Map([['t1', ['Fix the total']]]);
  its.copied = [];
  useApp.setState({ toast: null, poppedOut: [], popout: null, settings: { ...DEFAULT_SETTINGS, chatView: true }, terminals: [term('t1', { over: COMES }), term('t2')] });
  front('t1');
  off = sayWhatIsLost();
});
afterEach(() => { off(); drafts.set('t1', EMPTY); delete g.window; });

test('a start that comes to nothing with something written for it is said where it was, with all of that to copy', () => {
  drafts.set('t1', { text: 'and the tax' });
  now(term('t1'), term('t2'));
  useApp.getState().toast!.action!.run();
  expect([said(), its.copied]).toEqual([HERE, ['Fix the total\n\nand the tax']]);
  // Once.
  front('t2'); front('t1'); now(term('t1'));
  expect(said()).toBeNull();
});

test('with the person elsewhere it is said at once with its name, and again as they get there', () => {
  front('t2');
  now(term('t1'), term('t2'));
  expect(said()).toEqual(THERE);
  now(term('t1'), term('t2', { cwd: '/p' }));
  expect(said()).toBeNull();
  front('t1');
  expect(said()).toEqual(HERE);
  front('t2'); front('t1');
  expect(said()).toBeNull();
});

test('not again once it was copied, nor once a Claude is there, which has it over its field', () => {
  front('t2');
  now(term('t1'), term('t2'));
  useApp.getState().toast!.action!.run();
  said();
  front('t1');
  expect([said(), its.copied]).toEqual([null, ['Fix the total']]);

  front('t2');
  now(term('t1', { over: COMES }), term('t2'));
  now(term('t1'), term('t2'));
  expect(said()).toEqual(THERE);
  now(term('t1', { session: { state: 'idle' } as TerminalInfo['session'] }), term('t2'));
  front('t1');
  expect(said()).toBeNull();
});

test('nothing is said where nothing was lost', () => {
  const comes = () => { now(term('t1', { over: COMES }), term('t2')); said(); };
  // It is there; or its terminal was closed.
  now(term('t1', { session: { state: 'idle' } as TerminalInfo['session'] }), term('t2'));
  expect(said()).toBeNull();
  comes();
  now(term('t2'));
  expect(said()).toBeNull();
  // Another window has it.
  comes();
  useApp.setState({ poppedOut: ['t:t1'] });
  now(term('t1'), term('t2'));
  expect(said()).toBeNull();
  useApp.setState({ poppedOut: [] });
  // The chat is turned off: that start goes on in its terminal.
  comes();
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, chatView: false } });
  now(term('t1'), term('t2'));
  expect(said()).toBeNull();
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, chatView: true } });
  // One that is started again keeps its chat; and nothing was written.
  now(term('t1', { over: { ...COMES, sessionId: 's1' } }), term('t2'));
  now(term('t1', { over: { sessionId: 's1', title: 'Checkout totals', cwd: '/p' } }), term('t2'));
  expect(said()).toBeNull();
  comes();
  its.waits.clear();
  now(term('t1'), term('t2'));
  expect(said()).toBeNull();
});
