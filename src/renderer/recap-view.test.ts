import { expect, test } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import type { Recap, RecapFile, RecapRequest } from '@shared/recap/types';
import type { RepoStatus } from '@shared/git';
import type { SessionInfo } from '@shared/session';
import { askDraft, fileRows, recapRanges, recapRows, recapTotals, testsView } from './recap-view';
import { leftAt, recapNote } from './recap-note';

const NOW = new Date(2026, 9, 14, 9, 30).getTime();
const at = (h: number, m = 0, day = 14) => new Date(2026, 9, day, h, m).getTime();
const request = (over: Partial<RecapRequest> = {}): RecapRequest => ({ at: at(1), end: at(2), prompt: 'x', files: [], commits: [], tests: null, left: [], reply: null, ...over });
const session = (over: Partial<SessionInfo> = {}) => ({ sessionId: 's1', state: 'done', activity: null, waitingFor: null, lastMessageAt: at(2), ...over }) as SessionInfo;
const term = (id: string, over: Partial<TerminalInfo> = {}) => ({ id, title: `T ${id}`, color: '#fff', session: session(), ...over }) as TerminalInfo;
const file = (path: string, over: Partial<RecapFile> = {}): RecapFile => ({ path, added: 1, removed: 0, ...over });

test('the ranges: since the person left when they did, then today and since yesterday', () => {
  expect(recapRanges(null, NOW).map((r) => [r.id, r.since])).toEqual([['today', at(0)], ['yesterday', at(0, 0, 13)]]);
  const [away] = recapRanges({ from: at(23, 40, 13), to: NOW }, NOW);
  expect(away).toMatchObject({ id: 'away', label: 'Since 23:40', since: at(23, 40, 13) });
  // Gone for days: the hour alone would say last night.
  expect(leftAt(at(23, 40, 10), NOW)).toBe('Oct 10, 23:40');
});

test('every request of every session, the latest news first; only the last thing asked in one can still be going on', () => {
  const recap: Recap = {
    since: 0, at: NOW,
    sessions: [
      { sessionId: 's1', title: 'One', cwd: '/p', terminalId: 't1', requests: [request({ at: 1, end: 10 }), request({ at: 2, end: 40, stopped: 'interrupted', last: true })] },
      { sessionId: 's2', title: 'Two', cwd: '/p', requests: [request({ at: 3, end: 20, stopped: 'error' })] }
    ]
  };
  const states = (terminals: TerminalInfo[]) => recapRows(recap, terminals).map((r) => [r.title, r.request.end, r.state]);
  expect(states([])).toEqual([['One', 40, 'interrupted'], ['Two', 20, 'error'], ['One', 10, 'done']]);
  expect(states([term('t1', { session: session({ state: 'running' }) })])).toEqual([['T t1', 40, 'working'], ['Two', 20, 'error'], ['T t1', 10, 'done']]);
  expect(states([term('t1', { session: session({ state: 'waiting', waitingFor: 'permission' }) })])[0]![2]).toBe('waiting');
  // Asleep: what its last screen said is over.
  expect(states([term('t1', { session: session({ state: 'running' }), asleep: { since: 1 } })])[0]![2]).toBe('interrupted');
  // Something else was asked since it was read, or just before it and not answered yet: that is what it is at work on.
  expect(states([term('t1', { session: session({ state: 'running', lastMessageAt: NOW + 1 }) })])[0]![2]).toBe('interrupted');
  delete recap.sessions[0]!.requests[1]!.last;
  expect(states([term('t1', { session: session({ state: 'running' }) })])[0]![2]).toBe('interrupted');
});

test('the totals count a file or a commit once, whoever touched it', () => {
  const c = { hash: 'a1', subject: 's' };
  expect(recapTotals({ since: 0, at: 0, sessions: [
    { sessionId: 's1', title: 'One', cwd: '/p', requests: [request({ files: [file('/p/a'), file('/p/b')], commits: [c] })] },
    { sessionId: 's2', title: 'Two', cwd: '/p', requests: [request({ files: [file('/p/a')], commits: [c] })] }
  ] })).toEqual({ sessions: 2, files: 2, commits: 1 });
});

test('a file opens where its changes show, while git has some; one outside the window\'s folders doesn\'t open', () => {
  const repos = [{ root: '/p', changes: [{ path: '/p/src/a.ts', kind: 'M' }, { path: '/p/gone.ts', kind: 'D' }] }] as unknown as RepoStatus[];
  const within = (path: string) => (path.startsWith('/p/') ? { rel: path.slice(3) } : null);
  expect(fileRows([file('/p/src/a.ts'), file('/p/gone.ts'), file('/p/README.md'), file('/tmp/x/y.py')], within, repos).map(({ name, dir, open }) => ({ name, dir, open }))).toEqual([
    { name: 'a.ts', dir: 'src', open: { path: '/p/src/a.ts', rel: 'src/a.ts', mode: 'diff' } },
    { name: 'gone.ts', dir: '', open: { path: '/p/gone.ts', rel: 'gone.ts', mode: 'margin' } },
    { name: 'README.md', dir: '', open: { path: '/p/README.md', rel: 'README.md' } },
    { name: 'y.py', dir: '/tmp/x', open: null }
  ]);
});

test('tests: how they went, their counts, and no verdict where the command gave none', () => {
  const t = { command: 'npm test', at: 1 };
  expect(testsView({ ...t, ok: true, passed: 42 })).toEqual({ tone: 'ok', text: 'Passed', counts: '42 passed' });
  expect(testsView({ ...t, ok: false, passed: 40, failed: 2 })).toEqual({ tone: 'bad', text: 'Failed', counts: '2 failed, 40 passed' });
  expect(testsView({ ...t, ok: null })).toEqual({ tone: 'dim', text: 'Outcome not shown', counts: '' });
});

test('the question for Ask names the request in one short line, and takes no question being written there away', () => {
  const q = askDraft('Move the\n  login page', undefined);
  expect(q).toBe('About “Move the login page”: what did you do, and why?');
  expect(askDraft('Another', q)).toBe('About “Another”: what did you do, and why?');
  expect(askDraft('Another', 'why did')).toBe('why did');
  expect(askDraft('x'.repeat(200), '')).toMatch(/^About “x{79}…”/);
});

test('back after a while: the sessions that finished meanwhile, not those at work, waiting or stopped by an error', () => {
  const away = { from: at(1), to: NOW };
  const all = [
    term('done'), term('before', { session: session({ lastMessageAt: at(0) }) }), term('busy', { session: session({ state: 'running' }) }),
    term('asks', { session: session({ state: 'waiting', waitingFor: 'question' }) }), term('shell', { session: null }),
    term('broke', { session: session({ state: 'error', errorReason: 'overloaded' }) })
  ];
  expect(recapNote(all, away)).toEqual({ since: at(1), finished: 1 });
  expect(recapNote(all.slice(1), away)).toBeNull();
});
