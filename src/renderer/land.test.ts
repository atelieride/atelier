import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { RepoStatus } from '@shared/git';
import type { TerminalInfo } from '@shared/protocol';
import type { WorktreeLeave } from '@shared/own-worktree';
import type { SessionInfo } from '@shared/session';
import { t } from './i18n/en';
import { tw } from './i18n/worktree';
import { atWork, clearAway, land, treeUse, whoSolves } from './land';
import { useApp } from './store';
import { forgetDraft, noteInput } from './terminal/drafts';

// Land's window side: who is in a worktree, who takes the conflicts, and what goes with the worktree.

const ROOT = '/p/.claude/worktrees/login';
const repo = (root: string, worktreeOf: string | null = null) => ({ root, name: root.split('/').at(-1), branch: 'x', detached: false, ahead: 0, behind: 0, changes: [], oid: 'a', checkedAt: 0, truncated: 0, worktreeOf }) as unknown as RepoStatus;
const term = (id: string, cwd: string, session: Partial<SessionInfo> | null, extra: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id, projectRoot: '/p', cwd, title: id, name: null, color: '#fff', foreground: session ? '2.1.300' : 'zsh', createdAt: 0,
  session: session ? { sessionId: id, state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, ...session } as SessionInfo : null, ...extra
});
const repos = [repo('/p'), repo(ROOT, '/p')];

test('what works in a worktree: where Claude is, not where it started; its files\' tabs, the unsaved ones apart', () => {
  const use = treeUse({
    terminals: [term('in', ROOT, {}), term('moved', '/p', { cwd: `${ROOT}/src` }), term('out', '/p', {}), term('server', `${ROOT}/api`, null), term('going', ROOT, {})],
    closing: { going: true }, repos, project: { root: '/p' }, folders: [],
    openFiles: [{ path: `${ROOT}/a.ts` }, { path: `${ROOT}/b.ts` }, { path: '/p/a.ts' }], dirty: { [`${ROOT}/b.ts`]: true, '/p/a.ts': true }
  }, ROOT);
  expect([use.sessions, use.terminals].map((l) => l.map((x) => x.id))).toEqual([['in', 'moved'], ['server']]);
  expect([use.tabs, use.unsaved]).toEqual([[`${ROOT}/a.ts`, `${ROOT}/b.ts`], [`${ROOT}/b.ts`]]);
});

test('a terminal that moved into the worktree, as main found it, is in it too', () => {
  const s = { terminals: [term('went', '/p', null), term('stays', '/p', null)], closing: {}, repos, project: { root: '/p' }, folders: [], openFiles: [], dirty: {} };
  expect(treeUse(s, ROOT, ['went']).terminals.map((x) => x.id)).toEqual(['went']);
});

test('what closing it would stop: a Claude at work, waiting or with something running, a program; not one at rest', () => {
  const work = { entries: [{ id: 'b' }], crons: [] } as unknown as TerminalInfo['work'];
  expect(atWork({
    sessions: [term('busy', ROOT, { state: 'running' }), term('asks', ROOT, { state: 'waiting' }), term('rests', ROOT, {}), term('serves', ROOT, {}, { work }), term('sleeps', ROOT, { state: 'waiting' }, { asleep: { since: 1 } })],
    terminals: [term('shell', ROOT, null), term('dev', ROOT, null, { foreground: 'node' })]
  })).toEqual(['busy', 'asks', 'serves', 'node in dev']);
});

test('who takes the conflicts: a session that is free, the last spoken to first; asleep it wakes; busy, it says why', () => {
  const old = term('old', ROOT, { lastMessageAt: 1 });
  const recent = term('recent', ROOT, { lastMessageAt: 9 });
  const busy = term('busy', ROOT, { state: 'running', lastMessageAt: 20 });
  expect(whoSolves([old, busy, recent])).toEqual({ id: 'recent', title: 'recent', why: null });
  expect(whoSolves([busy])).toEqual({ id: 'busy', title: 'busy', why: t.remoteBusy });
  expect(whoSolves([busy, term('zzz', ROOT, {}, { foreground: 'zsh', asleep: { since: 1 } })])?.id).toBe('zzz');
  expect(whoSolves([term('zzz', ROOT, {}, { foreground: 'zsh', asleep: { since: 1, waking: true, asking: true } })])).toEqual({ id: 'zzz', title: 'zzz', why: t.remoteWaiting });
  expect(whoSolves([])).toBeNull();
  // A prompt of yours half-written would be sent with the merge's.
  noteInput('recent', 'fix the');
  expect(whoSolves([old, recent])?.id).toBe('old');
  expect(whoSolves([recent])).toEqual({ id: 'recent', title: 'recent', why: t.panel.draft });
  forgetDraft('recent');
});

const git = { land: vi.fn(), worktreeRemove: vi.fn(), landCheck: vi.fn() };
const close = vi.fn();
beforeEach(() => {
  vi.stubGlobal('window', { atelier: { git, terminals: { close } } });
  close.mockResolvedValue(undefined);
  useApp.setState({ project: { root: '/p', name: 'p' } as never, repos, folders: [], terminals: [], closing: {}, openFiles: [], dirty: {}, toast: null });
});
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

const leave = (o: Partial<WorktreeLeave> = {}): WorktreeLeave => ({ base: 'main', branch: true, stays: null, ignored: [], hidden: [], terminals: [], ...o });
const goes = (o: Partial<WorktreeLeave> = {}) => ({ ok: false, reason: 'nothing', leave: leave(o) });
const plan = { branch: 'login', base: 'main', into: '/p', at: { branch: 'b1', base: 'm1' }, commits: 1, files: 1, conflicts: [], stop: null };

test('only what was shown lands; moved meanwhile, it is looked at again', async () => {
  git.land.mockResolvedValueOnce({ outcome: 'ok', sha: 'abc' });
  expect(await land(ROOT, plan)).toEqual({ sha: 'abc' });
  expect(git.land).toHaveBeenCalledWith({ root: ROOT, branch: 'b1', base: 'm1' });
  git.land.mockResolvedValueOnce({ outcome: 'stale', message: 'x' });
  expect(await land(ROOT, plan)).toEqual({ why: tw.moved, moved: true });
  git.land.mockRejectedValueOnce(new Error('gone'));
  expect(await land(ROOT, plan)).toMatchObject({ moved: false });
});

test('clearing away: its terminals close first, and only once they are gone does the worktree go', async () => {
  useApp.setState({ terminals: [term('s', ROOT, {}), term('sh', ROOT, null), term('other', '/p', {})] });
  git.landCheck.mockResolvedValue(goes());
  git.worktreeRemove.mockResolvedValue({ outcome: 'ok', branch: { name: 'login', oid: 'a' } });
  const done = clearAway(ROOT, leave());
  await new Promise((r) => setTimeout(r, 10));
  expect(close.mock.calls.map((c) => c[0])).toEqual(['s', 'sh']);
  expect(git.worktreeRemove).not.toHaveBeenCalled();
  useApp.setState({ terminals: [term('other', '/p', {})] });
  expect(await done).toEqual({ branch: true });
  expect(git.worktreeRemove).toHaveBeenCalledWith(ROOT);
  // Squash merged: the branch stays, and it is said.
  git.landCheck.mockResolvedValue(goes({ branch: false }));
  git.worktreeRemove.mockResolvedValue({ outcome: 'ok' });
  expect(await clearAway(ROOT, leave({ branch: false }))).toEqual({ branch: false });
});

test('it can\'t go, or not as it was shown: nothing closes', async () => {
  useApp.setState({ terminals: [term('s', ROOT, {})] });
  for (const [now, shown, why] of [
    [goes({ stays: { why: 'uncommitted', files: ['a', 'b'] } }), leave(), tw.stays.uncommitted(2)],
    [goes({ stays: { why: 'holds', path: `${ROOT}/x/inner` } }), leave(), tw.stays.holds('inner')],
    [goes({ stays: { why: 'used', titles: ['Dev'] } }), leave(), tw.stays.used(['Dev'])],
    [goes({ stays: { why: 'locked' } }), leave(), tw.stays.locked],
    [goes({ ignored: ['.env'] }), leave(), tw.moved],
    [goes({ hidden: ['config.json'] }), leave(), tw.moved],
    [goes({ terminals: ['x'] }), leave(), tw.moved],
    [goes({ branch: false }), leave(), tw.moved],
    [{ ok: true, plan }, leave(), tw.moved]
  ] as const) {
    git.landCheck.mockResolvedValue(now);
    expect(await clearAway(ROOT, shown)).toEqual({ why });
  }
  expect(close).not.toHaveBeenCalled();
  expect(git.worktreeRemove).not.toHaveBeenCalled();
});

test('something in it that doesn\'t close: the worktree stays', async () => {
  vi.useFakeTimers();
  useApp.setState({ terminals: [term('s', ROOT, {})] });
  git.landCheck.mockResolvedValue(goes());
  const done = clearAway(ROOT, leave());
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await done).toEqual({ why: tw.stillClosing });
  expect(git.worktreeRemove).not.toHaveBeenCalled();
  vi.useRealTimers();
});

test('a file with unsaved changes keeps it all: nothing closes', async () => {
  useApp.setState({ terminals: [term('s', ROOT, {})], openFiles: [{ path: `${ROOT}/a.ts` }] as never, dirty: { [`${ROOT}/a.ts`]: true } });
  expect(await clearAway(ROOT, leave())).toEqual({ why: tw.unsaved(1) });
  expect(close).not.toHaveBeenCalled();
  expect(git.worktreeRemove).not.toHaveBeenCalled();
});

test('its words: who, what goes and what stays', () => {
  expect(tw.busy(['A'])).toBe('A is still at work');
  expect(tw.busy(['A', 'B', 'C'])).toBe('A, B and C are still at work');
  expect(tw.busy(['A', 'B', 'C', 'D'])).toBe('A, B and 2 more are still at work');
  expect(tw.ignored(['.env'])).toBe('.env isn’t in git and will be deleted too');
  expect(tw.ignored(['.env', 'data/'])).toBe('.env and data/ aren’t in git and will be deleted too');
  expect(tw.removeNote('Login', true)).toBe('Removing it closes Login and deletes its folder and its branch.');
  expect(tw.removeNote(null, false)).toBe('Removing it deletes its folder. Its branch stays.');
});
