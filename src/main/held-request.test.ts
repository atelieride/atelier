import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { HeldRequests } from './held-request';

const FREE = [' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', ' Esc to cancel'];
const HELD = [' Do you want to proceed?', '   1. Yes', '   2. No', '  Send or clear your message to answer · ctrl+s to stash', '─────', '❯ and then fix', '─────'];
const term = (id: string, session: object | null, more: object = {}) => ({ id, session: session && { sessionId: `s-${id}`, state: 'waiting', waitingFor: 'permission', activity: 'waiting: Bash npm test', ...session }, ...more }) as unknown as TerminalInfo;

let screens: Record<string, string[] | null>;
let reads: string[];
let changed: number;
let held: HeldRequests;
beforeEach(() => {
  vi.useFakeTimers();
  screens = {}; reads = []; changed = 0;
  held = new HeldRequests({
    screen: (id) => { reads.push(id); const s = screens[id]; return s ? Promise.resolve(s) : Promise.reject(new Error('no screen')); },
    changed: () => { changed++; }
  });
});
afterEach(() => { vi.useRealTimers(); });
const marked = (list: TerminalInfo[]) => held.apply(list).filter((t) => t.session?.held).map((t) => t.id);

/** Typed at Claude's prompt before it asked anything. */
const drafts = (...ids: string[]) => { for (const id of ids) held.input(id, 'and then fix'); };

test('a request drawn over an unsent message is marked, once the screen shows it; a free one is not', async () => {
  screens = { a: HELD, b: FREE, sent: FREE };
  const list = [term('a', {}), term('b', {}), term('c', { state: 'running', waitingFor: null, activity: null }), term('d', null), term('sent', {}), term('never', {})];
  drafts('a', 'b', 'c', 'd', 'sent');
  held.input('sent', '\r');
  held.listed(list);
  expect(marked(list)).toEqual([]);
  await vi.advanceTimersByTimeAsync(600);
  expect(reads).toEqual(['a', 'b']);
  expect(changed).toBe(1);
  expect(marked(list)).toEqual(['a']);
  // The same requests in the next lists: nothing is read again.
  held.listed(list);
  await vi.advanceTimersByTimeAsync(5000);
  expect(reads).toHaveLength(2);
  // Nothing marked: the very same list, so nothing is sent for it.
  held.listed(list.slice(1));
  expect(held.apply(list)).toBe(list);
});

test('looked at again after what is typed there, once the typing pauses', async () => {
  screens = { a: HELD };
  const list = [term('a', {})];
  held.listed(list);
  for (const c of 'later') { held.input('a', c); await vi.advanceTimersByTimeAsync(100); }
  held.input('elsewhere', 'x');
  expect(reads).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(500);
  expect(reads).toHaveLength(1);
  expect(marked(list)).toEqual(['a']);
  // The terminal's own reports and the arrows type nothing.
  held.input('a', '\x1b[A'); held.input('a', '\x1b[I');
  await vi.advanceTimersByTimeAsync(500);
  expect(reads).toHaveLength(1);
  // Ctrl+S puts the message aside.
  screens.a = FREE;
  held.input('a', '\x13');
  await vi.advanceTimersByTimeAsync(500);
  expect(marked(list)).toEqual([]);
  expect(changed).toBe(2);
});

test('another request is looked at afresh; one over, or asleep, is forgotten, a look under way too', async () => {
  screens = { a: HELD };
  drafts('a');
  held.listed([term('a', {})]);
  await vi.advanceTimersByTimeAsync(600);
  const next = [term('a', { activity: 'waiting: Edit x.ts' })];
  held.listed(next);
  expect(marked(next)).toEqual([]);
  await vi.advanceTimersByTimeAsync(600);
  expect(marked(next)).toEqual(['a']);
  held.input('a', 'x');
  held.listed([term('a', { activity: 'waiting: Edit x.ts' }, { asleep: { at: 1 } })]);
  await vi.advanceTimersByTimeAsync(600);
  expect(reads).toHaveLength(2);
  expect(marked(next)).toEqual([]);
});

test('no screen to read leaves the request as it was', async () => {
  screens = { a: HELD };
  const list = [term('a', {})];
  drafts('a');
  held.listed(list);
  await vi.advanceTimersByTimeAsync(600);
  screens.a = null;
  held.input('a', 'x');
  await vi.advanceTimersByTimeAsync(600);
  expect(marked(list)).toEqual(['a']);
});
