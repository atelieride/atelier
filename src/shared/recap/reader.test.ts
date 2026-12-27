import { describe, expect, test } from 'vitest';
import type { Attribution } from '../attribution';
import { commitsMade, RecapReader, type CommitCall, type GitCommit } from './reader';
import type { RecapRequest } from './types';

const T0 = Date.parse('2026-12-20T08:00:00.000Z');
/** `min` minutes after 08:00. */
const at = (min: number) => T0 + min * 60_000;
const iso = (min: number) => new Date(at(min)).toISOString();

let uuid = 0;
const line = (type: string, min: number, content: unknown, extra: Record<string, unknown> = {}) => ({ type, uuid: `u${++uuid}`, timestamp: iso(min), message: { role: type, content }, ...extra });
const ask = (min: number, text: string, promptId?: string, extra: Record<string, unknown> = {}) => line('user', min, text, { ...(promptId ? { promptId } : {}), ...extra });
const say = (min: number, text: string, extra: Record<string, unknown> = {}) => line('assistant', min, [{ type: 'text', text }], extra);
const use = (min: number, id: string, name: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) => line('assistant', min, [{ type: 'tool_use', id, name, input }], extra);
const done = (min: number, id: string, toolUseResult: unknown = {}, extra: Record<string, unknown> = {}, content: unknown = '', isError = false) =>
  line('user', min, [{ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }], { toolUseResult, ...extra });
const patch = (...lines: string[]) => ({ structuredPatch: [{ lines }] });

const read = (lines: unknown[]) => { const r = new RecapReader({ root: '/p', home: '/home/me' }); for (const l of lines) r.push(l); return r; };
const NONE = { since: at(0), attributions: [] as Attribution[], commits: new Map<CommitCall, GitCommit[]>() };
const requests = (lines: unknown[]): RecapRequest[] => read(lines).requests(NONE);
const bash = (min: number, id: string, command: string, result: Record<string, unknown> = {}, end = min) => [use(min, id, 'Bash', { command }), done(end, id, { stdout: '', stderr: '', ...result })];
const commit = (hash: string, min: number, over: Partial<GitCommit> = {}): GitCommit => ({ hash, at: at(min), authored: at(min), subject: `s ${hash}`, repo: '/p', ...over });
/** What a book says with these commits in the repository. */
const withCommits = (r: RecapReader, commits: GitCommit[]) => r.requests({ ...NONE, commits: commitsMade(r.commitCalls.map((call) => ({ sessionId: 's', call })), commits) });

describe('RecapReader', () => {
  test('each prompt is a request, with what Claude did until the next one', () => {
    const r = requests([
      ask(1, 'Fix the login', 'p1'), use(2, 't1', 'Edit', { file_path: '/p/src/auth.ts' }), done(2, 't1', patch(' a', '-b', '+c', '+d')),
      use(3, 't2', 'Edit', { file_path: '/p/src/auth.ts' }), done(3, 't2', patch('+e')), use(3, 't3', 'Write', { file_path: '/p/new.ts', content: 'x\ny\n' }),
      done(4, 't3', { type: 'create', content: 'x\ny\n', structuredPatch: [] }), say(5, 'The login works again.'),
      ask(9, 'And the logout?', 'p2'), say(10, 'It was fine already.')
    ]);
    expect(r).toEqual([
      { at: at(1), end: at(5), prompt: 'Fix the login', files: [{ path: '/p/src/auth.ts', added: 3, removed: 1 }, { path: '/p/new.ts', added: 2, removed: 0 }], commits: [], tests: null, left: [], reply: 'The login works again.' },
      { at: at(9), end: at(10), prompt: 'And the logout?', files: [], commits: [], tests: null, left: [], reply: 'It was fine already.', last: true }
    ]);
  });

  test('an edit that failed changed nothing; a file whose edit says no lines has no counts', () => {
    const [r] = requests([ask(1, 'x'), use(2, 'a', 'Edit', { file_path: '/p/a' }), done(2, 'a', 'Error: no match', {}, 'no match', true), use(3, 'b', 'NotebookEdit', { notebook_path: '/p/n.ipynb' }), done(3, 'b')]);
    expect(r!.files).toEqual([{ path: '/p/n.ipynb', added: null, removed: null }]);
  });

  test('a command of Claude Code\'s own, or a prompt nothing answered, is no request', () => {
    expect(requests([ask(1, '<command-name>/model</command-name><command-args></command-args>'), ask(2, 'Typed and taken back')])).toEqual([]);
  });

  test('what ended before the range is left out; the request still at work as it started stays, and reaches back', () => {
    const lines = [ask(1, 'Old', 'p1'), say(2, 'Done.'), ask(10, 'Long one', 'p2'), say(40, 'Finished.')];
    const r = read(lines);
    expect(r.reaches(at(30))).toBe(true);
    expect(r.requests({ ...NONE, since: at(30) }).map((x) => x.prompt)).toEqual(['Long one']);
    expect(read(lines.slice(2)).reaches(at(5))).toBe(false);
  });

  test('how its turn ended: interrupted, stopped by an error, or well after one', () => {
    expect(requests([ask(1, 'a'), say(2, 'On it'), ask(3, '[Request interrupted by user]')])[0]).toMatchObject({ prompt: 'a', stopped: 'interrupted' });
    expect(requests([ask(1, 'a'), say(2, 'API Error: 500', { isApiErrorMessage: true })])[0]).toMatchObject({ stopped: 'error' });
    expect(requests([ask(1, 'a'), say(2, 'API Error: 500', { isApiErrorMessage: true }), say(3, 'Done.')])[0]).not.toHaveProperty('stopped');
    // Interrupted, then asked again: the first one stays interrupted, the second is its own.
    expect(requests([ask(1, 'a'), say(2, 'On it'), ask(3, '[Request interrupted by user]'), ask(4, 'b'), say(5, 'Ok')]).map((r) => r.stopped)).toEqual(['interrupted', undefined]);
  });

  test('its last tests, and whether a file changed after them', () => {
    const run = (min: number, id: string, command: string, stdout: string) => [use(min, id, 'Bash', { command }), done(min, id, { stdout, stderr: '' })];
    const edit = (min: number, id: string) => [use(min, id, 'Edit', { file_path: '/p/a.ts' }), done(min, id, patch('+x'))];
    const red = run(2, 't1', 'npm test 2>&1 | tail -3', 'Tests  1 failed | 3 passed (4)');
    const green = run(4, 't2', 'npm test', 'Tests  4 passed (4)');
    expect(requests([ask(1, 'a'), ...red, ...edit(3, 'e1'), ...green])[0]!.tests).toEqual({ command: 'npm test', ok: true, passed: 4, at: at(4) });
    expect(requests([ask(1, 'a'), ...red, ...edit(3, 'e1')])[0]!.tests).toEqual({ command: 'npm test', ok: false, passed: 3, failed: 1, at: at(2), stale: true });
    // An interrupted run says nothing; the one before it does.
    expect(requests([ask(1, 'a'), ...red, use(5, 'i', 'Bash', { command: 'npm test' }), done(6, 'i', { stdout: '', interrupted: true })])[0]!.tests).toMatchObject({ ok: false, at: at(2) });
  });

  test('tests left in the background end when their notice comes', () => {
    const start = [ask(1, 'a', 'p1'), use(2, 'b1', 'Bash', { command: 'npm run e2e', run_in_background: true }), done(2, 'b1', { stdout: '', backgroundTaskId: 'x1' })];
    const text = (status: string, end: string) => `<task-notification>\n<tool-use-id>b1</tool-use-id>\n<status>${status}</status>\n<summary>Background command "e2e (exit code 9)" ${end}</summary>\n</task-notification>`;
    // It comes as a message, or, while Claude works, attached to what it is told next.
    const asked = (t: string) => line('user', 8, t);
    const attached = (t: string) => ({ type: 'attachment', uuid: 'n', timestamp: iso(8), attachment: { type: 'queued_command', prompt: t, commandMode: 'task-notification' } });
    const ok = (l: unknown) => requests([...start, l])[0]!.tests!.ok;
    expect(requests(start)[0]!.tests).toMatchObject({ command: 'npm run e2e', ok: null });
    for (const come of [asked, attached]) {
      expect(ok(come(text('completed', 'completed (exit code 0)')))).toBe(true);
      expect(ok(come(text('failed', 'failed with exit code 1')))).toBe(false);
      expect(ok(come(text('killed', 'was stopped')))).toBeNull();
    }
  });

  test('a command refused, or cut by its time limit, is no failed test, and made no commit', () => {
    const run = (content: string, result: unknown = `Error: ${content}`) => requests([ask(1, 'a'), use(2, 't', 'Bash', { command: 'npm test' }), done(3, 't', result, {}, content, true)])[0]!.tests;
    expect(run('Permission for this action was denied by the user')).toBeNull();
    expect(run('<tool_use_error>Blocked by a hook</tool_use_error>')).toBeNull();
    expect(run('Exit code 1\n      Tests  1 failed | 2 passed (3)')).toMatchObject({ ok: false, failed: 1 });
    expect(run('Command timed out after 2m', { stdout: '', stderr: '', timedOutAfterMs: 120_000 })).toMatchObject({ ok: null });
    const r = read([ask(1, 'a'), use(2, 'c', 'Bash', { command: 'git commit -m x' }), done(3, 'c', 'Error', {}, 'The user doesn\'t want to proceed with this tool use.', true)]);
    expect(r.commitCalls).toEqual([]);
  });

  test('tests seen to fail behind a pipe', () => {
    expect(requests([ask(1, 'a'), ...bash(2, 't', 'npm test | tail -1', { stdout: 'Duration 3s', hiddenRunFailure: 'tests' })])[0]!.tests).toMatchObject({ ok: false });
  });

  test('what was still to do of its list, in its last state', () => {
    const todos = (min: number, id: string, ...items: [string, string][]) => use(min, id, 'TodoWrite', { todos: items.map(([content, status]) => ({ content, status, activeForm: content })) });
    expect(requests([ask(1, 'a'), todos(2, 'l1', ['One', 'in_progress'], ['Two', 'pending']), todos(3, 'l2', ['One', 'completed'], ['Two', 'pending'])])[0]!.left).toEqual(['Two']);
    expect(requests([ask(1, 'a'), todos(2, 'l1', ['One', 'completed'])])[0]!.left).toEqual([]);
    // Another list altogether: nothing says the first one's was done.
    expect(requests([ask(1, 'a'), todos(2, 'l1', ['Migrate', 'pending']), ask(3, 'b'), todos(4, 'l2', ['Rename', 'completed'])]).map((r) => r.left)).toEqual([['Migrate'], []]);
    // Left open by the first request, done by the second.
    expect(requests([ask(1, 'a'), todos(2, 'l1', ['One', 'pending'], ['Two', 'pending']), ask(3, 'b'), todos(4, 'l2', ['One', 'completed'], ['Two', 'pending'])]).map((r) => r.left)).toEqual([['Two'], ['Two']]);
  });

  test('its tasks go by their names; one created before the part read, or deleted, is left out', () => {
    const create = (min: number, id: string, subject: string) => [use(min, `c${id}`, 'TaskCreate', { subject }), done(min, `c${id}`, { task: { id, subject } })];
    const update = (min: number, id: string, status: string) => [use(min, `u${id}${min}`, 'TaskUpdate', { taskId: id, status }), done(min, `u${id}${min}`)];
    expect(requests([ask(1, 'a'), ...update(2, '7', 'in_progress'), ...create(3, '8', 'Docs'), ...create(3, '9', 'Tests'), ...update(4, '9', 'completed')])[0]!.left).toEqual(['Docs']);
    expect(requests([ask(1, 'a'), ...create(2, '1', 'Docs'), ...create(2, '2', 'Site'), ask(3, 'b'), ...update(4, '1', 'deleted'), say(5, 'ok')]).map((r) => r.left)).toEqual([['Site'], ['Site']]);
    // Gone back to an earlier prompt, the list starts again: the names don't.
    const one = ask(1, 'a', 'p1', { parentUuid: null });
    const back = ask(4, 'b', 'p2', { parentUuid: null });
    expect(requests([one, ...create(2, '1', 'Docs'), say(3, 'ok'), back, ...update(5, '1', 'in_progress')])[1]!.left).toEqual(['Docs']);
  });

  test('a background command that ends after an interruption doesn\'t interrupt what was asked since', () => {
    const r = requests([
      ask(1, 'a', 'p1'), use(2, 'b1', 'Bash', { command: 'npm run dev', run_in_background: true }), done(2, 'b1', { stdout: '', backgroundTaskId: 'x' }), ask(3, '[Request interrupted by user]', 'p1'),
      ask(4, 'b', 'p2'), say(5, 'On it'), line('user', 6, '<task-notification>\n<tool-use-id>b1</tool-use-id>\n<status>completed</status>\n<summary>x</summary>\n</task-notification>')
    ]);
    expect(r.map((x) => x.stopped)).toEqual(['interrupted', undefined]);
  });

  test('a subagent\'s work is the request\'s that launched it, even once another was asked', () => {
    const r = read([ask(1, 'Rename it everywhere', 'p1'), use(2, 'ag', 'Agent', { description: 'x', prompt: 'y' }), ask(5, 'Meanwhile, why?', 'p2'), say(6, 'Because.')]);
    const side = { isSidechain: true, promptId: 'p1' };
    r.pushAgent(line('user', 2, 'what to do', side));
    r.pushAgent(use(7, 's1', 'Edit', { file_path: '/p/z.ts' }, side));
    r.pushAgent(done(7, 's1', patch('+q'), side));
    const [first, second] = r.requests(NONE);
    expect(first).toMatchObject({ prompt: 'Rename it everywhere', end: at(7), files: [{ path: '/p/z.ts', added: 1, removed: 0 }], reply: null });
    expect(second!.files).toEqual([]);
  });

  test('…and a queued prompt\'s, though its lines name the prompt before it', () => {
    const queued = { type: 'attachment', uuid: 'q', timestamp: iso(3), attachment: { type: 'queued_command', prompt: 'Also the docs', commandMode: 'prompt' } };
    const p1 = { promptId: 'p1' };
    const r = read([
      ask(1, 'Fix it', 'p1'), say(2, 'Looking', p1), queued, use(4, 'e', 'Write', { file_path: '/p/README.md', content: 'x' }, p1), done(4, 'e', { type: 'create', content: 'x' }, p1),
      use(5, 'ag', 'Agent', { description: 'x', prompt: 'y' }, p1), done(5, 'ag', { isAsync: true, agentId: 'a1' }, p1), say(6, 'Both under way.', p1), ask(7, '[Request interrupted by user]', 'p1')
    ]);
    const side = { isSidechain: true, promptId: 'p1', agentId: 'a1' };
    r.pushAgent(use(6, 's1', 'Edit', { file_path: '/p/z.md' }, side));
    r.pushAgent(done(6, 's1', patch('+q'), side));
    expect(r.requests(NONE).map((x) => [x.prompt, x.files.map((f) => f.path), x.reply, x.stopped])).toEqual([['Fix it', [], 'Looking', undefined], ['Also the docs', ['/p/README.md', '/p/z.md'], 'Both under way.', 'interrupted']]);
  });

  test('a subagent\'s tests count by when they ran, not by when its lines are read', () => {
    const r = read([ask(1, 'a', 'p1'), use(6, 'm', 'Bash', { command: 'npm test' }), done(6, 'm', { stdout: 'Tests  4 passed (4)' })]);
    const side = { isSidechain: true, promptId: 'p1' };
    r.pushAgent(use(3, 's', 'Bash', { command: 'npm test' }, side));
    r.pushAgent(done(3, 's', { stdout: 'Tests  1 failed (1)' }, side));
    expect(r.requests(NONE)[0]!.tests).toMatchObject({ ok: true, passed: 4 });
  });

  test('going back to an earlier prompt keeps what was done, and starts a request of its own', () => {
    const one = ask(1, 'One', 'p1', { parentUuid: null });
    const a1 = say(2, 'Did one.', { parentUuid: one.uuid });
    const two = ask(3, 'Two', 'p2', { parentUuid: a1.uuid });
    const a2 = say(4, 'Did two.', { parentUuid: two.uuid });
    const again = ask(5, 'Two, better', 'p3', { parentUuid: a1.uuid });
    expect(requests([one, a1, two, a2, again, say(6, 'Did it better.', { parentUuid: again.uuid })]).map((r) => [r.prompt, r.reply])).toEqual([['One', 'Did one.'], ['Two', 'Did two.'], ['Two, better', 'Did it better.']]);
  });

  test('a prompt queued while Claude worked is a request of its own', () => {
    const queued = { type: 'attachment', uuid: 'q', timestamp: iso(3), attachment: { type: 'queued_command', prompt: 'Also the docs', commandMode: 'prompt' } };
    const r = requests([ask(1, 'Fix it', 'p1'), say(2, 'Looking'), queued, use(4, 'e', 'Write', { file_path: '/p/README.md', content: 'x' }), done(4, 'e', { type: 'create', content: 'x' }), say(5, 'Both done.')]);
    expect(r.map((x) => [x.prompt, x.files.length, x.reply])).toEqual([['Fix it', 0, 'Looking'], ['Also the docs', 1, 'Both done.']]);
  });

  test('a secret is never kept', () => {
    const key = `sk-ant-api03-${'a1B2'.repeat(20)}`;
    const text = JSON.stringify(requests([ask(1, `Use ${key}`), use(2, 't', 'Bash', { command: `TOKEN=${key} npm test -- --key=${key}` }), done(2, 't', { stdout: '' }), say(3, `I used ${key}`)]));
    expect(text).not.toContain(key);
  });

  test('files its commands changed come from the attributions, by when they changed; an edit counts first', () => {
    const lines = [ask(1, 'a', 'p1'), use(2, 'e', 'Edit', { file_path: '/p/a.ts' }), done(2, 'e', patch('+x')), say(3, 'ok'), ask(10, 'b', 'p2'), say(12, 'ok')];
    const by = (path: string, min: number, extra: Partial<Attribution> = {}): Attribution => ({ path, terminalId: 't', sessionId: 's', color: 'x', title: 'y', at: at(min), via: 'bash', changedAt: at(min), ...extra });
    const book = read(lines);
    const o = { ...NONE, attributions: [by('/p/a.ts', 2), by('/p/gen.ts', 3), by('/p/lock', 11, { unclear: ['t', 'u'] }), by('/p/dev', 11, { maybe: true }), by('/p/edited.ts', 11, { via: undefined })] };
    const r = book.requests(o);
    // Asked again, it says the same: nothing of the first answer stays in it.
    expect(book.requests(o)).toEqual(r);
    expect(book.requests(NONE)[0]!.files).toHaveLength(1);
    expect(r.map((x) => x.files)).toEqual([
      [{ path: '/p/a.ts', added: 1, removed: 0 }, { path: '/p/gen.ts', added: null, removed: null, by: 'command' }],
      [{ path: '/p/lock', added: null, removed: null, by: 'command', unsure: true }, { path: '/p/dev', added: null, removed: null, by: 'command', unsure: true }]
    ]);
  });

  test('a prompt queued for a while starts when Claude takes it up: what a command changed until then is the one\'s before', () => {
    const queued = { type: 'attachment', uuid: 'q', timestamp: iso(3), attachment: { type: 'queued_command', prompt: 'Also the docs', commandMode: 'prompt' } };
    const r = read([ask(1, 'Fix it', 'p1'), ...bash(5, 'g', 'make gen', {}, 6), queued, say(8, 'Both done.')]);
    const by = (path: string, min: number): Attribution => ({ path, terminalId: 't', sessionId: 's', color: 'x', title: 'y', at: at(min), via: 'bash', changedAt: at(min) });
    expect(r.requests({ ...NONE, attributions: [by('/p/gen.ts', 5), by('/p/docs.md', 7)] }).map((x) => x.files.map((f) => f.path))).toEqual([['/p/gen.ts'], ['/p/docs.md']]);
  });

  test('files Claude Code saw a command change: its own when it names them, a doubt otherwise', () => {
    const diff = (over: Record<string, unknown>, ...files: string[]) => ({ bashEditDiff: { moreFiles: 0, files: files.map((filePath) => ({ filePath, hunks: [{ lines: ['-a', '+b', '+c'] }] })), ...over } });
    const one = (command: string, result: Record<string, unknown>, extra: unknown[] = []) => requests([ask(1, 'a'), ...extra, use(2, 'b', 'Bash', { command }), done(2, 'b', { stdout: '', ...result }, { cwd: '/p' })])[0]!.files;
    expect(one('sed -i "" s/a/b/ src/a.ts', diff({ changedFiles: ['/p/src/a.ts', '/p/other.ts'] }, '/p/src/a.ts'))).toEqual([
      { path: '/p/src/a.ts', added: 2, removed: 1, by: 'command' }, { path: '/p/other.ts', added: null, removed: null, by: 'command', unsure: true }
    ]);
    // Somebody else was at work there.
    expect(one('sed -i "" s/a/b/ src/a.ts', diff({ shared: true }, '/p/src/a.ts'))).toMatchObject([{ by: 'command', unsure: true }]);
    // Tests write no source: whatever changed meanwhile is somebody else's.
    expect(one('npm test', diff({}, '/p/src/a.ts'))).toEqual([]);
    // A branch switched changes files that are nobody's work.
    expect(one('git checkout main', diff({}, '/p/src/a.ts'))).toEqual([]);
    // Edited before: one entry, with both.
    const edited = [use(1, 'e', 'Edit', { file_path: '/p/src/a.ts' }), done(1, 'e', patch('+x'))];
    expect(one('sed -i "" s/a/b/ src/a.ts', diff({}, '/p/src/a.ts'), edited)).toEqual([{ path: '/p/src/a.ts', added: 3, removed: 1 }]);
    // Changes knows whose it is.
    const r = read([ask(1, 'a'), use(2, 'b', 'Bash', { command: 'make' }), done(2, 'b', { stdout: '', ...diff({}, '/p/gen.ts') }, { cwd: '/p' })]);
    const own: Attribution = { path: '/p/gen.ts', terminalId: 't', sessionId: 's', color: 'x', title: 'y', at: at(2), via: 'bash' };
    expect(r.requests({ ...NONE, attributions: [own] })[0]!.files).toEqual([{ path: '/p/gen.ts', added: 2, removed: 1, by: 'command' }]);
  });

  test('its commits: those made while its `git commit` ran, a commit named in passing left out', () => {
    const lines = [ask(1, 'a'), use(2, 'c', 'Bash', { command: 'git add -A && git commit -qm "fix: login"' }), done(3, 'c', { stdout: '' }), say(4, 'ok')];
    const r = withCommits(read(lines), [commit('aaa', 1), commit('bbb', 2), commit('ccc', 3), commit('ddd', 4)]);
    expect(r[0]!.commits).toEqual([{ hash: 'bbb', subject: 's bbb' }, { hash: 'ccc', subject: 's ccc' }]);
    expect(read([ask(1, 'a'), use(2, 'c', 'Bash', { command: 'git log --grep commit' }), done(3, 'c', { stdout: '' })]).commitCalls).toEqual([]);
  });
});

describe('commitsMade', () => {
  const call = (command: string, from = 1, to = 2): CommitCall => ({ id: `${command}${from}`, from: at(from), to: at(to), command });
  const owners = (calls: [string, CommitCall][], c: GitCommit) => {
    const made = commitsMade(calls.map(([sessionId, x]) => ({ sessionId, call: x })), [c]);
    return calls.filter(([, x]) => made.has(x)).map(([id, x]) => `${id} ${x.command}`);
  };
  const c = commit('a', 1.5, { subject: 'fix: the "login"' });

  test('of two sessions committing at once, the one whose command has its subject, whatever the quotes', () => {
    expect(owners([['s1', call('git commit -m "fix: the \\"login\\""')], ['s2', call('git commit -m "docs"')]], c)).toHaveLength(1);
    // Neither says it (an editor, a file): nobody's rather than the wrong one's.
    expect(owners([['s1', call('git commit -F m')], ['s2', call('git commit -F n')]], c)).toEqual([]);
    expect(owners([['s1', call('git commit -F m')], ['s2', call('git commit', 5, 6)]], c)).toEqual(['s1 git commit -F m']);
  });

  test('made again by a rebase or an amend, it is still the one\'s that made it', () => {
    const again = commit('a', 30, { authored: at(1.5), subject: 'one' });
    expect(owners([['s1', call('git commit -m one')]], again)).toEqual(['s1 git commit -m one']);
    expect(owners([['s1', call('git commit -F m')], ['s1', call('git commit --amend --no-edit', 29, 31)]], again)).toEqual(['s1 git commit --amend --no-edit']);
    expect(owners([['s1', call('git commit -m one')], ['s2', call('git commit -m other', 29, 31)]], again)).toEqual(['s1 git commit -m one']);
  });

  test('a command that waited for a permission, or ran the tests first, has only the commit it names', () => {
    const long = call('npm test && git commit -m "feat: two"', 1, 500);
    expect(owners([['s1', long]], commit('b', 490, { subject: 'by hand' }))).toEqual([]);
    expect(owners([['s1', long]], commit('b', 490, { subject: 'feat: two' }))).toHaveLength(1);
  });
});
