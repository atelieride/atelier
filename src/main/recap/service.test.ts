import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, utimesSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, expect, test } from 'vitest';
import type { Attribution } from '@shared/attribution';
import type { TerminalInfo } from '@shared/protocol';
import type { GitCommit } from '@shared/recap/reader';
import { posixTest } from '../../../tests/support/platform';
import { ClaudeHistory, encodeProjectPath } from '../claude-history';
import { toOut } from '../cpath';
import { RecapService, type RecapDeps } from './service';

const T0 = Date.parse('2026-12-20T08:00:00.000Z');
const at = (min: number) => T0 + min * 60_000;
const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';

let root: string;
let projects: string;
beforeEach(() => {
  const dir = toOut(realpathSync(mkdtempSync(join(tmpdir(), 'recap-'))));
  root = join(dir, 'app');
  projects = join(dir, 'projects');
  mkdirSync(root);
});

const json = (type: string, min: number, content: unknown, extra: Record<string, unknown> = {}) =>
  `${JSON.stringify({ type, cwd: root, gitBranch: 'main', timestamp: new Date(at(min)).toISOString(), message: { role: type, content }, ...extra })}\n`;
const ask = (min: number, text: string) => json('user', min, text);
const say = (min: number, text: string) => json('assistant', min, [{ type: 'text', text }]);
const bash = (min: number, id: string, command: string, end = min) => json('assistant', min, [{ type: 'tool_use', id, name: 'Bash', input: { command } }])
  + json('user', end, [{ type: 'tool_result', tool_use_id: id, content: '' }], { toolUseResult: { stdout: '', stderr: '' } });
const commit = (hash: string, min: number, subject: string, over: Partial<GitCommit> = {}): GitCommit => ({ hash, at: at(min), authored: at(min), subject, repo: root, ...over });
const pathOf = (id: string) => join(projects, encodeProjectPath(root), `${id}.jsonl`);
/** A transcript last written at `min`. */
function write(path: string, min: number, ...lines: string[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.join(''));
  utimesSync(path, at(min) / 1000, at(min) / 1000);
}

function service(over: Partial<RecapDeps> = {}) {
  const asked: number[] = [];
  const history = new ClaudeHistory(() => projects);
  const svc = new RecapService({
    conversations: (project, since, limit) => history.writtenSince({ root: project, realRoot: project, exclude: new Set([A]) }, since, limit),
    sessions: () => ({ attributions: [], terminals: [] }),
    commits: async (_p, since) => { asked.push(since); return []; },
    commitFiles: async () => [],
    home: '/home/me', now: () => at(50), ...over
  });
  return { svc, asked };
}

test('every conversation written since then, running or not, the latest news first', async () => {
  write(pathOf(A), 30, ask(1, 'Old'), say(2, 'Did it.'), ask(20, 'New'), say(30, 'Done too.'));
  write(pathOf(B), 40, ask(35, 'Other'), say(40, 'There.'));
  write(pathOf('cccccccc-0000-4000-8000-000000000003'), 5, ask(1, 'Before'), say(5, 'Long ago.'));
  const terminal = { id: 't1', session: { sessionId: A } } as TerminalInfo;
  const { svc, asked } = service({ sessions: () => ({ attributions: [], terminals: [terminal] }) });
  const r = await svc.read(root, at(10));
  expect(r).toMatchObject({ since: at(10), at: at(50), sessions: [{ sessionId: B, title: 'Other', cwd: root, requests: [{ prompt: 'Other', reply: 'There.' }] }, { sessionId: A, terminalId: 't1', requests: [{ prompt: 'New' }] }] });
  expect(r.sessions[0]).not.toHaveProperty('terminalId');
  expect(r).not.toHaveProperty('partial');
  // Nobody ran `git commit`: no repository was asked.
  expect(asked).toEqual([]);
});

test('commits and commands\' files go to the session they are of', async () => {
  write(pathOf(A), 30, ask(20, 'a'), bash(21, 'x', 'git commit -qm "one"', 22), say(30, 'ok'));
  write(pathOf(B), 30, ask(20, 'b'), bash(25, 'y', 'git commit -qm "two"', 26), say(30, 'ok'));
  const gen: Attribution = { path: `${root}/gen.ts`, terminalId: 't', sessionId: B, color: '', title: '', at: at(27), via: 'bash' };
  const { svc } = service({ commits: async () => [commit('h1', 21, 'one'), commit('h2', 26, 'two'), commit('h3', 28, 'mine')], sessions: () => ({ attributions: [gen], terminals: [] }) });
  const by = Object.fromEntries((await svc.read(root, at(10))).sessions.map((s) => [s.sessionId, s.requests[0]!]));
  expect(by[A]).toMatchObject({ commits: [{ hash: 'h1' }], files: [] });
  expect(by[B]).toMatchObject({ commits: [{ hash: 'h2' }], files: [{ path: `${root}/gen.ts`, by: 'command' }] });
});

test('a repository and its worktree tell the same commit once', async () => {
  write(pathOf(A), 30, ask(20, 'a'), bash(21, 'x', 'git commit -qm "one"', 22), say(30, 'ok'));
  const { svc } = service({ commits: async () => [commit('h1', 21, 'one'), commit('h1', 21, 'one', { repo: `${root}/wt` })] });
  expect((await svc.read(root, at(10))).sessions[0]!.requests[0]!.commits).toEqual([{ hash: 'h1', subject: 'one' }]);
});

test('a committed file no session is known to have changed is told by its commit', async () => {
  const edit = json('assistant', 21, [{ type: 'tool_use', id: 'e', name: 'Edit', input: { file_path: `${root}/a.ts` } }]) + json('user', 21, [{ type: 'tool_result', tool_use_id: 'e', content: '' }], { toolUseResult: { structuredPatch: [{ lines: ['+x'] }] } });
  write(pathOf(B), 30, ask(12, 'b'), json('assistant', 13, [{ type: 'tool_use', id: 'w', name: 'Write', input: { file_path: '/tmp/wt/src/theirs.ts', content: 'x' } }]) + json('user', 13, [{ type: 'tool_result', tool_use_id: 'w', content: '' }], { toolUseResult: { type: 'create', content: 'x' } }), say(14, 'ok'));
  write(pathOf(A), 30, ask(20, 'a'), edit, bash(22, 'x', 'git add -A && git commit -qm "one"', 22), bash(24, 'z', 'git commit -qm "two"', 24), bash(25, 'm', 'git merge side', 25), say(30, 'ok'));
  let asked = 0;
  const files: Record<string, { rel: string; added: number | null; removed: number | null }[]> = {
    h1: [{ rel: 'a.ts', added: 1, removed: 0 }, { rel: 'src/theirs.ts', added: 1, removed: 0 }, { rel: 'gen.ts', added: 4, removed: 2 }], h2: [{ rel: 'gen.ts', added: 1, removed: 1 }], h3: [{ rel: 'merged.ts', added: 9, removed: 9 }]
  };
  const { svc } = service({ commits: async () => [commit('h1', 22, 'one'), commit('h2', 24, 'two'), commit('h3', 25, 'Merge', { merge: true })], commitFiles: async (c) => { asked++; return files[c.hash]!; } });
  const read = async () => (await svc.read(root, at(10))).sessions.find((s) => s.sessionId === A)!.requests[0]!;
  const want = [{ path: `${root}/a.ts`, added: 1, removed: 0 }, { path: `${root}/gen.ts`, added: 5, removed: 3, by: 'commit' }];
  expect((await read()).files).toEqual(want);
  // A commit never changes: its files are asked once.
  expect((await read()).files).toEqual(want);
  expect(asked).toBe(2);
});

test('what a fork of a conversation copied stays the first one\'s', async () => {
  const both = ask(20, 'a') + bash(21, 'x', 'git commit -qm "one"', 22) + say(23, 'ok');
  write(pathOf(A), 30, both);
  await new Promise((r) => setTimeout(r, 20));
  write(pathOf(B), 40, both, ask(35, 'in the fork'), say(40, 'ok'));
  const { svc } = service({ commits: async () => [commit('h1', 21, 'one')] });
  expect((await svc.read(root, at(10))).sessions.map((s) => [s.sessionId, s.requests.map((r) => [r.prompt, r.commits.length])])).toEqual([[B, [['in the fork', 0]]], [A, [['a', 1]]]]);
});

test('a range that is read whole says so, whatever was asked before it', async () => {
  const filler = Array.from({ length: 700 }, () => say(1, 'x'.repeat(100_000))).join('');
  write(pathOf(A), 30, filler, ask(20, 'New'), say(30, 'Done.'));
  const { svc } = service();
  expect(await svc.read(root, at(0))).toMatchObject({ partial: true });
  expect(await svc.read(root, at(25))).not.toHaveProperty('partial');
});

test('a long transcript is read from its end, as far back as the range asks', async () => {
  const filler = Array.from({ length: 30 }, (_, i) => ask(i / 10, `old ${i}`) + say(i / 10, 'x'.repeat(100_000))).join('');
  write(pathOf(A), 30, filler, ask(20, 'New'), say(30, 'Done.'));
  const { svc } = service();
  expect((await svc.read(root, at(10))).sessions[0]!.requests.map((r) => r.prompt)).toEqual(['New']);
  expect(svc.bytesRead).toBeLessThan(1.1 * 1024 * 1024);
  // Read already, and not written since: nothing is read again.
  const before = svc.bytesRead;
  await svc.read(root, at(15));
  expect(svc.bytesRead).toBe(before);
  // Further back, more of it.
  expect((await svc.read(root, at(0))).sessions[0]!.requests).toHaveLength(31);
});

test('a conversation that grew is read again', async () => {
  write(pathOf(A), 30, ask(20, 'One'), say(30, 'Done.'));
  const { svc } = service();
  await svc.read(root, at(10));
  appendFileSync(pathOf(A), ask(40, 'Two') + say(41, 'Done.'));
  utimesSync(pathOf(A), at(41) / 1000, at(41) / 1000);
  expect((await svc.read(root, at(10))).sessions[0]!.requests.map((r) => r.prompt)).toEqual(['One', 'Two']);
});

test('its subagents\' work is read from their own transcripts', async () => {
  write(pathOf(A), 30, ask(20, 'a'), say(30, 'ok'));
  const agent = join(projects, encodeProjectPath(root), A, 'subagents', 'agent-x1.jsonl');
  write(agent, 25, json('assistant', 24, [{ type: 'tool_use', id: 'e', name: 'Write', input: { file_path: `${root}/n.ts`, content: 'x' } }], { isSidechain: true })
    + json('user', 25, [{ type: 'tool_result', tool_use_id: 'e', content: '' }], { isSidechain: true, toolUseResult: { type: 'create', content: 'x' } }));
  expect((await service().svc.read(root, at(10))).sessions[0]!.requests[0]!.files).toEqual([{ path: `${root}/n.ts`, added: 1, removed: 0 }]);
});

posixTest('a transcript that is a link is not read', async () => {
  const real = join(projects, 'elsewhere.jsonl');
  write(real, 30, ask(20, 'Secret'), say(30, 'ok'));
  mkdirSync(dirname(pathOf(A)), { recursive: true });
  symlinkSync(real, pathOf(A));
  expect((await service().svc.read(root, at(10))).sessions).toEqual([]);
});

test('repositories that can\'t be read leave the rest as it is', async () => {
  write(pathOf(A), 30, ask(20, 'a'), bash(21, 'x', 'git commit -qm "one"'), say(30, 'ok'));
  const { svc } = service({ commits: async () => { throw new Error('no git'); } });
  expect((await svc.read(root, at(10))).sessions[0]!.requests[0]).toMatchObject({ prompt: 'a', commits: [] });
});
