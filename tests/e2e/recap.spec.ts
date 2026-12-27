import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems } from './layout';
import { look } from './shots';

// Recap: a session running here and a conversation closed, their transcripts under ATELIER_TEST_CLAUDE_PROJECTS. The
// person's absence is played with the app's own focus events, and lasts a second (ATELIER_TEST_AWAY_MS).

const LIVE = '7c1d2e3f-0000-4000-8000-00000000aaaa';
const CLOSED = '7c1d2e3f-0000-4000-8000-00000000bbbb';
const MIN = 60_000;
type Api = { terminals: { list(): Promise<{ id: string; title: string }[]>; input(id: string, data: string): void } };

const gitEnv = (at: number) => ({ ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() });
const git = (cwd: string, at: number, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, env: gitEnv(at) });

/** A transcript, written as Claude Code does: prompts, replies, tool calls with their results. */
function transcript(cwd: string) {
  let n = 0;
  const line = (at: number, type: 'user' | 'assistant', content: unknown, extra: object = {}) =>
    JSON.stringify({ type, uuid: `u${++n}`, cwd, timestamp: new Date(at).toISOString(), message: { role: type, content }, ...extra }) + '\n';
  return {
    ask: (at: number, text: string) => line(at, 'user', text, { promptId: `p${at}`, origin: { kind: 'human' } }),
    say: (at: number, text: string) => line(at, 'assistant', [{ type: 'text', text }]),
    tool: (at: number, name: string, input: object, result: object = {}, failed = false) => {
      const id = `t${n}`;
      return line(at, 'assistant', [{ type: 'tool_use', id, name, input }]) + line(at + 1000, 'user', [{ type: 'tool_result', tool_use_id: id, content: failed ? 'Exit code 1' : '', is_error: failed }], { toolUseResult: result });
    }
  };
}

const patch = (...lines: string[]) => ({ structuredPatch: [{ oldStart: 1, newStart: 1, oldLines: 1, newLines: 1, lines }] });

interface World { app: ElectronApplication; win: Page; home: string; repo: string; live: string }

async function launch(): Promise<World> {
  const now = Date.now();
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'atl-recap-')));
  const repo = join(project, 'shop');
  mkdirSync(join(repo, 'src/auth'), { recursive: true });
  writeFileSync(join(repo, 'src/auth/login-form.tsx'), 'one\n');
  writeFileSync(join(repo, 'src/auth/session.ts'), 'one\n');
  git(repo, now - 300 * MIN, 'init', '-q', '-b', 'main');
  git(repo, now - 300 * MIN, 'add', '.');
  git(repo, now - 300 * MIN, 'commit', '-q', '-m', 'first');
  // The live session's commit, made as its transcript says; then a change of its own still to commit.
  writeFileSync(join(repo, 'src/auth/session.ts'), 'one\ntwo\n');
  writeFileSync(join(repo, 'src/auth/routes.gen.ts'), 'one\ntwo\nthree\n');
  git(repo, now - 44 * MIN, 'add', '.');
  git(repo, now - 44 * MIN, 'commit', '-q', '-m', 'feat: the session check stands on its own');
  writeFileSync(join(repo, 'src/auth/login-form.tsx'), 'two\n');

  const projects = join(project, '..', `${project.split('/').at(-1)}-claude`);
  const dir = join(projects, repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const l = transcript(repo);
  const live = join(dir, `${LIVE}.jsonl`);
  writeFileSync(live, l.ask(now - 4000 * MIN, 'Something of three days ago') + l.say(now - 3999 * MIN, 'Done.')
    + l.ask(now - 56 * MIN, 'Move the session check out of the login form, and keep the old one for the mobile app until its next release')
    + l.tool(now - 54 * MIN, 'Edit', { file_path: join(repo, 'src/auth/session.ts') }, patch(' one', '+two', '+three'))
    + l.tool(now - 50 * MIN, 'Bash', { command: 'npx vitest run src/auth' }, { stdout: ' Test Files  3 passed (3)\n      Tests  42 passed (42)\n', stderr: '' })
    + l.tool(now - 48 * MIN, 'Edit', { file_path: join(repo, 'src/auth/login-form.tsx') }, patch('-one', '+two'))
    + l.tool(now - 46 * MIN, 'TodoWrite', { todos: [{ content: 'Move the check', status: 'completed' }, { content: 'Tell the mobile team', status: 'pending' }] })
    + l.tool(now - 44 * MIN - 500, 'Bash', { command: 'git commit -qam "feat: the session check stands on its own"' }, { stdout: '', stderr: '' })
    + l.say(now - 43 * MIN, 'The check is in `src/auth/session.ts` now, and the form only calls it.\n\n- The mobile app still uses the old one\n- **Left:** telling the mobile team')
    + l.ask(now - 5 * MIN, 'And the docs?') + l.say(now - 4 * MIN, 'They say nothing of it yet.'));
  const c = transcript(repo);
  writeFileSync(join(dir, `${CLOSED}.jsonl`), c.ask(now - 30 * MIN, 'Why do the tests fail on Windows?')
    + c.tool(now - 28 * MIN, 'Write', { file_path: '/tmp/try/paths.mjs', content: 'x\n' }, { type: 'create', content: 'x\n' })
    + c.tool(now - 27 * MIN, 'Bash', { command: 'npm test' }, { stdout: 'Tests  2 failed | 10 passed (12)', stderr: '' }, true)
    + c.say(now - 26 * MIN, 'Two tests compare paths with `/`.'));

  const { env, home } = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'), ATELIER_FAKE_SESSION_ID: LIVE, ATELIER_TEST_CLAUDE_PROJECTS: projects, ATELIER_TEST_AWAY_MS: '1000' });
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${repo}`], env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1440, 900));
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill('Login');
  await win.keyboard.press('Enter');
  await expect(row(win, 'Login')).toHaveClass(/state-waiting/, { timeout: 20000 });
  await type(win, '\r');
  await expect(row(win, 'Login')).toHaveClass(/state-done/, { timeout: 10000 });
  return { app, win, home, repo, live };
}

const row = (win: Page, name: string) => win.locator('.session-row', { hasText: name });
/** Types into the live session without selecting it. */
const type = (win: Page, text: string) => win.evaluate(async (text) => {
  const api = (window as unknown as { atelier: Api }).atelier;
  api.terminals.input((await api.terminals.list()).find((x) => x.title === 'Login')!.id, text);
}, text);
const front = (app: ElectronApplication, on: boolean) => app.evaluate(({ app: a, BrowserWindow }, name) => { a.emit(name, {}, BrowserWindow.getAllWindows()[0]); }, on ? 'browser-window-focus' : 'browser-window-blur');

async function stop(w: World) {
  await w.app.close();
  try { process.kill((JSON.parse(readFileSync(join(w.home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

const openRecap = async (win: Page) => { await win.locator('.header .search').click(); await win.locator('.palette-input').fill('recap'); };

const PARTS = ['.git-sheet-title', '.rcp-range', '.rcp-totals', '.rcp-ibtn', '.rcp-row-name', '.rcp-state', '.rcp-time', '.rcp-chips > *', '.rcp-dhead h3', '.rcp-btn', '.rcp-prompt', '.rcp-file-name', '.rcp-file-dir', '.rcp-said', '.rcp-delta', '.rcp-hash', '.rcp-tests', '.rcp-run > *', '.rcp-foot'];
const clean = { overlaps: [], outside: [], wrapped: [], clipped: [] };

test('what each request came to: its files, commits, tests and what it left open; a file opens, Ask starts from it, a closed one resumes', async () => {
  const w = await launch();
  const { app, win } = w;
  try {
    await openRecap(win);
    await expect(win.locator('.palette-item.is-active')).toContainText('Recap: What the Sessions Did');
    await win.keyboard.press('Enter');
    const sheet = win.getByRole('dialog', { name: 'Recap' });
    // Never away yet: it opens on today. Since yesterday holds all of it, whatever the hour this runs at.
    await expect(sheet.getByRole('radio')).toHaveText(['Today', 'Since yesterday']);
    await sheet.getByRole('radio', { name: 'Since yesterday' }).click();
    await expect(sheet.locator('.rcp-totals')).toHaveText('2 sessions · 4 files · 1 commit');
    const rows = sheet.getByRole('option');
    await expect(rows).toHaveText([/Login.*And the docs\?/, /Why do the tests fail on Windows\?.*1 file.*Tests/, /Login.*Move the session check.*3 files.*1 commit.*Tests.*1 left open/]);
    await expect(rows.nth(0)).toHaveAttribute('aria-selected', 'true');
    // A conversation named after its first request says it once.
    await expect(sheet.getByText('Why do the tests fail on Windows?')).toHaveCount(1);
    const detail = sheet.locator('.rcp-detail');
    await expect(detail).toContainText('No file changes seen');
    await expect(detail).toContainText('No test run seen');

    await rows.nth(0).focus();
    await win.keyboard.press('End');
    await expect(rows.nth(2)).toBeFocused();
    await expect(detail).toContainText('took 13 min');
    await expect(detail.locator('.rcp-left li')).toHaveText(['Tell the mobile team']);
    await expect(detail.locator('.rcp-file')).toHaveText([/session\.ts.*src\/auth.*\+2 −0/, /login-form\.tsx.*src\/auth.*\+1 −1/, /routes\.gen\.ts.*src\/auth.*in its commit.*\+3 −0/]);
    await expect(detail.locator('.rcp-commits li')).toHaveText(/^[0-9a-f]{7}feat: the session check stands on its own$/);
    await expect(detail.locator('.rcp-run')).toHaveText(/Passed.*42 passed.*npx vitest run src\/auth.*files changed after this run/);
    await expect(detail.locator('.rcp-reply .ask-fchip')).toHaveText('session.ts');
    await expect(detail.locator('.rcp-reply .ask-ul').first()).toHaveCSS('list-style-type', 'disc');
    await look(win, 'test-results/recap.png');
    expect(await layoutProblems(sheet, PARTS)).toEqual(clean);
    await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(400, 500); b.setSize(700, 900); });
    await expect.poll(() => sheet.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(652);
    await look(win, 'test-results/recap-narrow.png');
    // The details scroll under the foot: its rows are read apart from it.
    expect(await layoutProblems(sheet, PARTS.filter((x) => x !== '.rcp-foot'))).toEqual(clean);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1440, 900));

    // A conversation closed: no Ask, and its file outside the project opens nothing.
    await rows.nth(1).click();
    await expect(detail.locator('.rcp-run')).toHaveText(/Failed.*2 failed, 10 passed.*npm test/);
    await expect(detail.locator('.rcp-file')).toHaveText(/paths\.mjs.*\/tmp\/try/);
    await expect(detail.getByRole('button', { name: 'paths.mjs' })).toHaveCount(0);
    await expect(detail.getByRole('button', { name: 'Ask About It' })).toHaveCount(0);
    await expect(detail.getByRole('button', { name: 'Resume' })).toBeVisible();

    // A file with changes to commit opens on them, and the sheet makes way.
    await rows.nth(2).click();
    await detail.getByRole('button', { name: 'login-form.tsx' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(win.locator('.tabs .tab', { hasText: 'login-form.tsx' })).toBeVisible();

    // Ask, with the question written and not sent.
    await openRecap(win);
    await win.keyboard.press('Enter');
    await sheet.getByRole('button', { name: 'Ask About It' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(win.locator('.ask-comp textarea')).toHaveValue('About “And the docs?”: what did you do, and why?');
  } finally { await stop(w); }
});

test('back after a while: a still line in the footer says how many finished, and opens Recap since then', async () => {
  const w = await launch();
  const { app, win } = w;
  try {
    const line = win.locator('.foot-recap');
    await front(app, true);
    await front(app, false);
    const left = Date.now();
    await win.waitForTimeout(1100);
    // Nothing finished meanwhile: nothing to say.
    await front(app, true);
    await win.waitForTimeout(300);
    await expect(line).toHaveCount(0);

    await front(app, false);
    await type(win, 'ev:stop\r');
    await expect.poll(() => win.evaluate(async () => ((await (window as unknown as { atelier: Api }).atelier.terminals.list()) as unknown as { session: { lastMessageAt?: number; state: string } }[])[0]!.session.lastMessageAt)).toBeGreaterThan(left);
    const t = transcript(w.repo);
    appendFileSync(w.live, t.ask(Date.now(), 'Tell the mobile team then') + t.say(Date.now() + 50, 'Written, in `docs/mobile.md`.'));
    await win.waitForTimeout(1100);
    await front(app, true);
    await expect(line).toHaveText(/^1 finished since (?:\w{3} \d+, )?\d\d:\d\dRecap$/);
    await look(win.locator('.footer'), 'test-results/recap-footer.png');
    await line.click();
    const sheet = win.getByRole('dialog', { name: 'Recap' });
    await expect(sheet.getByRole('radio', { checked: true })).toHaveText(/^Since \d\d:\d\d$/);
    await expect(sheet.getByRole('option')).toHaveText([/Tell the mobile team then/]);
    await win.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    await expect(line).toHaveCount(0);

    // Away again with nothing done: Recap says so, and offers more.
    await front(app, false);
    await win.waitForTimeout(1100);
    await front(app, true);
    await openRecap(win);
    await win.keyboard.press('Enter');
    await expect(sheet).toContainText('Nothing happened while you were away');
    await expect(sheet).toHaveCSS('opacity', '1');
    await look(win, 'test-results/recap-empty.png');
    await sheet.getByRole('button', { name: 'Show Since Yesterday' }).click();
    await expect(sheet.getByRole('option')).toHaveCount(4);
    // The button went away with the click: the keyboard goes on in the list, and Esc closes.
    await win.keyboard.press('ArrowDown');
    await expect(sheet.getByRole('option').nth(1)).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  } finally { await stop(w); }
});
