import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { OverSession, TerminalInfo } from '@shared/protocol';
import { STARTING_MS, heldBack, isStarting, markStarting, pruneStarting, setUpEnd } from './starting';
import { splitTerminals } from './selectors';
import { groupSessions, trackSections } from './inbox';
import { useApp } from './store';
import { single } from './split';
import { t } from './i18n/en';

// A terminal launched as a Claude session is shown as a starting session until Claude's SessionStart arrives: never a
// plain terminal that jumps to Sessions a moment later.

const term = (id: string, createdAt = 0, session = false): TerminalInfo => ({
  id, projectRoot: '/p', cwd: '/p', title: id, name: null, color: '#B794F6', foreground: 'zsh', createdAt,
  session: session ? { sessionId: id, state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: createdAt } : null
});

test('isStarting: launched as a session and still session-less', () => {
  const starting = markStarting({}, 'a', 1000);
  expect(isStarting(term('a'), starting)).toBe(true);
  expect(isStarting(term('a', 0, true), starting)).toBe(false);
  expect(isStarting(term('b'), starting)).toBe(false);
  // One that is over, and is started again: from this window or by somebody else.
  const over: OverSession = { sessionId: 's1', title: 'b', cwd: '/p' };
  expect([over, { ...over, comes: true as const }].map((o: OverSession) => isStarting({ ...term('b'), over: o }, starting))).toEqual([false, true]);
});

test('pruneStarting: the session arrived, or the window passed; otherwise the same object', () => {
  let s = markStarting(markStarting(markStarting({}, 'a', 1000), 'b', 1000), 'c', 5000);
  // Not in the list yet (the reply comes before atelierd's list): kept.
  expect(pruneStarting(s, [term('a'), term('b')], 2000)).toBe(s);
  s = pruneStarting(s, [term('a', 0, true), term('b'), term('c')], 2000);
  expect(Object.keys(s).sort()).toEqual(['b', 'c']);
  s = pruneStarting(s, [term('b'), term('c')], 1000 + STARTING_MS);
  expect(Object.keys(s)).toEqual(['c']);
});

test('pruneStarting: nor once main says that nothing comes of a start it said was coming', () => {
  const s = markStarting({}, 'a', 1000), its = (over: object | null | undefined) => ({ ...term('a'), over }) as TerminalInfo;
  const new_ = { sessionId: null, title: 'a', cwd: '/p', comes: true }, last = { sessionId: 's', title: 'a', cwd: '/p' };
  // It never said so (the chat is off), or says it still; its terminal has gone: that is the window's.
  for (const [before, now] of [[[term('a')], [term('a')]], [[its(new_)], [its(new_)]], [[its(new_)], []], [[], [term('a')]]] as const) expect(pruneStarting(s, [...now], 2000, [...before])).toBe(s);
  // A new one, and one that was to go on from the last there.
  expect(pruneStarting(s, [term('a')], 2000, [its(new_)])).toEqual({});
  expect(pruneStarting(s, [its(last)], 2000, [its({ ...last, comes: true })])).toEqual({});
  // Its worktree is set up first.
  expect(pruneStarting(s, [{ ...term('a'), settingUp: true }], 2000, [its(new_)])).toBe(s);
});

test('setUpEnd: failed at the prompt, or its terminal gone by itself; nothing to say with Claude there, or a close of ours', () => {
  const up = { ...term('a'), settingUp: true as const };
  expect(setUpEnd([up], [term('a')], {})).toBe(t.setUpFailed);
  expect(setUpEnd([up], [], {})).toBe(t.setUpClosed);
  expect(setUpEnd([up], [], { a: true })).toBeNull();
  for (const now of [up, term('a', 0, true), { ...term('a'), foreground: '2.1.300' }]) expect(setUpEnd([up], [now], {})).toBeNull();
  expect(setUpEnd([term('a')], [], {})).toBeNull();
});

test('splitTerminals: a starting terminal is listed with the sessions (by age), never with the terminals', () => {
  const list = [term('shell', 1), term('s', 2, true), term('new', 3)];
  const r = splitTerminals(list, markStarting({}, 'new', 0));
  expect(r.sessions.map((x) => x.id)).toEqual(['s', 'new']);
  expect(r.shells.map((x) => x.id)).toEqual(['shell']);
  expect(splitTerminals(list).shells.map((x) => x.id)).toEqual(['shell', 'new']);
});

test('inbox: a starting session is idle (not waiting), newest first, and keeps its place when its session arrives', () => {
  const old = { ...term('old', 1, true), session: { ...term('old', 1, true).session!, updatedAt: 50 } };
  let entered = trackSections(new Map(), [old, term('new', 100)], 200);
  expect(groupSessions([old, term('new', 100)], [], entered)).toEqual([{ key: 'idle', items: [term('new', 100), old] }]);
  const arrived = { ...term('new', 100, true), session: { ...term('new', 100, true).session!, updatedAt: 300 } };
  entered = trackSections(entered, [old, arrived], 300);
  expect(groupSessions([old, arrived], [], entered)[0]!.items.map((x) => x.id)).toEqual(['new', 'old']);
});

const st = () => useApp.getState();
beforeEach(() => {
  vi.useFakeTimers();
  useApp.setState({ project: null, terminals: [], selectedId: null, activeTab: 'term', tabOrder: [], hidden: [], pins: [], openFiles: [], preview: null, pendingAnchor: null, split: single(), toast: null, dirty: {}, starting: {} });
});
afterEach(() => { vi.useRealTimers(); });

test('store: launched() shows the terminal as a starting session; the session arriving ends it', () => {
  st().launched(term('n', 1));
  expect(st().selectedId).toBe('n');
  expect(isStarting(st().terminals[0]!, st().starting)).toBe(true);
  st().setTerminals([term('n', 1, true)]);
  expect(st().starting).toEqual({});
});

test('store: launched() records the terminal last launched (its row is where the new session\'s spark lands)', () => {
  useApp.setState({ launchedId: null });
  st().launched(term('n', 1));
  expect(st().launchedId).toBe('n');
  st().launched(term('m', 2));
  expect(st().launchedId).toBe('m');
});

test('store: 30 s without a session, it becomes a plain terminal (Claude failed to start)', () => {
  st().launched(term('n', 1));
  vi.advanceTimersByTime(STARTING_MS - 1000);
  expect(splitTerminals(st().terminals, st().starting).sessions.map((x) => x.id)).toEqual(['n']);
  vi.advanceTimersByTime(2000);
  expect(st().starting).toEqual({});
  expect(splitTerminals(st().terminals, st().starting).shells.map((x) => x.id)).toEqual(['n']);
});

test('store: a session that ends later goes back to a plain terminal (never "starting" again)', () => {
  st().launched(term('n', 1));
  st().setTerminals([term('n', 1, true)]);
  st().setTerminals([term('n', 1)]);
  expect(isStarting(st().terminals[0]!, st().starting)).toBe(false);
});

test('store: while its worktree is set up a session is starting, however long; a set-up that ends without Claude says so', () => {
  const settingUp = { ...term('n', 1), settingUp: true as const };
  st().launched(settingUp);
  expect(st().starting).toEqual({});
  vi.advanceTimersByTime(STARTING_MS * 4);
  expect(splitTerminals(st().terminals, st().starting).sessions.map((x) => x.id)).toEqual(['n']);
  st().setTerminals([term('n', 1)]);
  expect(splitTerminals(st().terminals, st().starting).shells.map((x) => x.id)).toEqual(['n']);
  expect(st().toast?.text).toBe(t.setUpFailed);

  // Claude is there, or the terminal was closed here: nothing to say. Gone by itself: its set-up ended the shell.
  for (const [after, closing, said] of [[[term('n', 1, true)], {}, undefined], [[], { n: true }, undefined], [[], {}, t.setUpClosed]] as const) {
    st().setTerminals([settingUp]);
    useApp.setState({ toast: null, closing });
    st().setTerminals([...after]);
    expect(st().toast?.text).toBe(said);
  }
});

test('heldBack: while a session launch waits, a terminal new to the window and without a session waits too', () => {
  const known = [term('shell', 1), term('s', 2, true)];
  const list = [term('shell', 1), term('s', 2, true), term('new', 3), term('other', 4, true)];
  expect(heldBack(list, known, 0)).toBe(list);
  expect(heldBack(list, known, 1).map((x) => x.id)).toEqual(['shell', 's', 'other']);
  expect(heldBack(known, known, 2)).toBe(known);
});

/** A session launch whose reply comes when the test says so. */
function pendingLaunch(): { done: Promise<TerminalInfo>; reply: (info: TerminalInfo) => void; fail: () => void } {
  let reply!: (info: TerminalInfo) => void;
  let fail!: () => void;
  const done = st().sessionLaunch(() => new Promise<TerminalInfo>((ok, no) => { reply = ok; fail = () => no(new Error('refused')); }));
  return { done, reply, fail };
}

test('store: atelierd\'s list ahead of a session launch\'s reply (main busy) never shows the session as a terminal', async () => {
  st().setTerminals([term('shell', 1)]);
  const shells = () => splitTerminals(st().terminals, st().starting).shells.map((x) => x.id);
  const launch = pendingLaunch();
  st().listArrived([term('shell', 1), term('n', 2)]);
  expect(shells()).toEqual(['shell']);
  launch.reply(term('n', 2));
  await launch.done;
  expect(shells()).toEqual(['shell']);
  expect(splitTerminals(st().terminals, st().starting).sessions.map((x) => x.id)).toEqual(['n']);
  expect(isStarting(st().terminals.find((x) => x.id === 'n')!, st().starting)).toBe(true);
});

test('store: a terminal opened while a list is held back stays when that list is taken again (⌘T, another launch)', async () => {
  st().setTerminals([term('shell', 1)]);
  const first = pendingLaunch();
  const second = pendingLaunch();
  st().listArrived([term('shell', 1), term('a', 2)]);
  st().opened(term('t', 3));
  first.reply(term('a', 2));
  await first.done;
  second.reply(term('b', 4));
  await second.done;
  expect(st().terminals.map((x) => x.id).sort()).toEqual(['a', 'b', 'shell', 't']);
  expect(st().selectedId).toBe('b');
});

test('store: a terminal held back during a session launch comes once the launch ends, a failed one too', async () => {
  st().setTerminals([term('shell', 1)]);
  const ok = pendingLaunch();
  st().listArrived([term('shell', 1), term('n', 2), term('elsewhere', 3)]);
  ok.reply(term('n', 2));
  await ok.done;
  expect(st().terminals.map((x) => x.id).sort()).toEqual(['elsewhere', 'n', 'shell']);
  expect(isStarting(st().terminals.find((x) => x.id === 'elsewhere')!, st().starting)).toBe(false);

  const refused = pendingLaunch();
  st().listArrived([term('shell', 1), term('n', 2), term('elsewhere', 3), term('late', 4)]);
  expect(st().terminals.map((x) => x.id)).not.toContain('late');
  refused.fail();
  await expect(refused.done).rejects.toThrow('refused');
  expect(st().terminals.map((x) => x.id)).toContain('late');
});
