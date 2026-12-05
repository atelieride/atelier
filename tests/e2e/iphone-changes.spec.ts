// A paired phone sees what a Claude session changed in a git project, end to end with a fake phone (tests/support/
// fake-phone.ts): the counts in `state`, the files with their session in `changes`, one file's hunks in `diff`, and
// `not-found` once the change is committed.
import { _electron as electron, expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { startTestRelay } from '../support/test-relay';
import { FakePhone, type Msg } from '../support/fake-phone';
import { close, pairPhone } from './iphone-fixture';

// Test repos isolated from the user's git configuration (global hooks, commit signing, ...).
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, env: gitEnv });

test('a phone sees what a session changed: counts in state, the file with its session, its hunks', async () => {
  test.setTimeout(180_000);
  // A project that is itself a repository, one file committed.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-iph-chg-')));
  mkdirSync(join(root, 'src'));
  const file = join(root, 'src', 'app.ts');
  const lines = Array.from({ length: 12 }, (_, i) => `export const v${i + 1} = ${i + 1};`);
  writeFileSync(file, lines.join('\n') + '\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'first');

  const relay = await startTestRelay();
  // The fake Claude reports an Edit of that file (it does not write it: the test does, below).
  const { env, home } = e2eEnv({ ATELIER_TEST_RELAY_URL: relay.url, ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude-edit.pl'), ATELIER_FAKE_EDIT: file, ATELIER_FAKE_NO_STOP: '1' });
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${root}`], env });
  const phone = new FakePhone({ relay: relay.url });
  const win = await app.firstWindow();
  const l = { app, win, home, root, relay, phone };
  try {
    await win.getByRole('button', { name: 'Open a terminal' }).click();
    await expect(win.locator('.terminal-slot:visible .xterm-rows')).toContainText('›', { timeout: 15000 });
    await pairPhone(l.app, l.win, phone);
    const project = ((await phone.state()).projects as { id: string; name: string }[]).find((p) => p.name === basename(root))!.id;

    // The session's edit lands on disk and is reported by its hook: the line changed is its.
    const edited = [...lines];
    edited[4] = 'export const v5 = 500;';
    writeFileSync(file, edited.join('\n') + '\n');
    const made = await phone.create(project, 'claude');
    expect(made.t).toBe('created');
    const id = made.id as string;

    // state: the project's count and the session's.
    const counted = await phone.state((s) => (s.sessions as { id: string; changes?: { files: number } }[]).find((x) => x.id === id)?.changes?.files === 1, 30000);
    const session = (counted.sessions as { id: string; changes: Msg }[]).find((x) => x.id === id)!;
    expect(session.changes).toEqual({ files: 1, added: 1, removed: 1 });
    expect((counted.projects as { id: string; changes?: Msg }[]).find((p) => p.id === project)!.changes).toMatchObject({ files: 1 });

    // changes: the file, with the session that touched it, and no path outside the project.
    const list = await phone.changes(project);
    expect(list.t).toBe('changes');
    const files = list.files as { key: string; path: string; by: { id: string }[] }[];
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: 'src/app.ts' });
    expect(files[0]!.by[0]!.id).toBe(id);
    expect(JSON.stringify(list)).not.toContain(root);

    // diff: the hunk holds the edited line, added, and the one it replaced, removed.
    const diff = await phone.diff(project, files[0]!.key);
    expect(diff.t).toBe('diff');
    const hunk = (diff.hunks as { lines: string[] }[])[0]!;
    expect(hunk.lines).toContain('+export const v5 = 500;');
    expect(hunk.lines).toContain('-export const v5 = 5;');

    // Committed (by the test, not by Atelier): the file is no longer changed.
    git(root, 'commit', '-q', '-am', 'second');
    await expect.poll(async () => (await phone.diff(project, files[0]!.key)).code, { timeout: 15000 }).toBe('not-found');
    expect(await phone.diff(project, files[0]!.key)).toMatchObject({ t: 'error', code: 'not-found', message: 'That file is no longer changed.' });
  } finally {
    await close(l);
  }
});
