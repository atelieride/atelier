import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { look } from './shots';

// resume: also finds a conversation by what was said in it: the person's messages and Claude's replies, never what a
// command printed. The transcripts are under ATELIER_TEST_CLAUDE_PROJECTS.

const LIVE = '9a1d2e3f-0000-4000-8000-00000000aaaa';
const PAST = '9a1d2e3f-0000-4000-8000-00000000bbbb';
const TITLED = '9a1d2e3f-0000-4000-8000-00000000cccc';
const PRINTED = '9a1d2e3f-0000-4000-8000-00000000dddd';
const LONG = '9a1d2e3f-0000-4000-8000-00000000eeee';
const WORDY = 'Look at every place where the mobile app, the web app and the public API read the time of the device, the server or the token, and write down which one each trusts';
const HOUR = 3600_000;

function transcripts(cwd: string): string {
  const projects = mkdtempSync(join(tmpdir(), 'atl-claude-projects-'));
  const dir = join(projects, cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir);
  const line = (at: number, type: 'user' | 'assistant', content: unknown, extra: object = {}) =>
    JSON.stringify({ type, cwd, gitBranch: 'main', timestamp: new Date(at).toISOString(), message: { role: type, content }, ...extra }) + '\n';
  const ask = (at: number, text: string) => line(at, 'user', text, { origin: { kind: 'human' } });
  const say = (at: number, text: string) => line(at, 'assistant', [{ type: 'text', text }]);
  const run = (at: number, command: string, printed: string) => line(at, 'assistant', [{ type: 'tool_use', id: `t${at}`, name: 'Bash', input: { command } }])
    + line(at + 1000, 'user', [{ type: 'tool_result', tool_use_id: `t${at}`, content: printed }], { toolUseResult: { stdout: printed, stderr: '' } });
  const write = (id: string, at: number, body: string) => { const file = join(dir, `${id}.jsonl`); writeFileSync(file, body); utimesSync(file, new Date(at), new Date(at)); };
  const now = Date.now();
  write(LIVE, now - HOUR, ask(now - 2 * HOUR, 'Tidy the settings page') + say(now - HOUR, 'Done. The clock skew setting moved under Advanced.'));
  write(PAST, now - 26 * HOUR, ask(now - 28 * HOUR, 'Why do people get signed out at night?')
    + run(now - 27 * HOUR, 'grep -rn leeway src', 'src/auth/token.ts:12: const LEEWAY = 0')
    + say(now - 27 * HOUR, 'The server **checks the expiry** with no tolerance, so a clock skew of a few seconds signs people out. The token in the log was `sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`.')
    + ask(now - 26 * HOUR, 'Then allow a clock skew of thirty seconds, però only on the refresh endpoint'));
  write(TITLED, now - 50 * HOUR, ask(now - 50 * HOUR, 'Clock skew in the mobile app') + say(now - 50 * HOUR, 'Clock skew there comes from the phone.'));
  write(PRINTED, now - 70 * HOUR, ask(now - 70 * HOUR, 'Run the linter') + run(now - 70 * HOUR, 'npm run lint', 'warning: clock skew detected') + say(now - 70 * HOUR, 'No errors.'));
  write(LONG, now - 90 * HOUR, ask(now - 90 * HOUR, WORDY) + say(now - 90 * HOUR, 'Three of them. A drift of the device clock goes unnoticed in two, and the third one writes a warning nobody reads because the log is rotated every hour, long before anyone looks at it.'));
  return projects;
}

const titles = (win: Page) => win.locator('.palette-item .palette-label').allTextContents();

test('resume: finds conversations by what was said in them: a line of it with the words marked, Enter goes to it', async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), 'atl-prj-')));
  const { env, home } = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'), ATELIER_FAKE_SESSION_ID: LIVE, ATELIER_TEST_CLAUDE_PROJECTS: transcripts(project) });
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  try {
    const win = await app.firstWindow();
    await win.locator('.btn-new').click();
    await win.getByRole('menuitem', { name: 'Claude Session' }).click();
    await win.getByPlaceholder('Session name (optional)').fill('Settings page');
    await win.keyboard.press('Enter');
    await expect(win.locator('.session-row', { hasText: 'Settings page' })).toHaveClass(/state-waiting/, { timeout: 20000 });
    await win.locator('.btn-new').click();
    await win.getByRole('menuitem', { name: /^Terminal\s*⌘T$/ }).click();
    await expect(win.locator('.tabs .tab')).toHaveCount(2);

    const palette = win.getByRole('dialog', { name: 'Search' });
    const input = win.locator('.palette-input');
    const open = async (query: string) => { await win.locator('.header .search').click(); await input.fill(`resume:${query}`); };
    await open('Clock SKEW');
    // One named after the words is listed once, above; one where only a command printed them isn't there.
    await expect(palette.locator('.palette-section')).toHaveText(['Claude conversations', 'Said in conversations']);
    await expect.poll(() => titles(win)).toEqual(['Clock skew in the mobile app', 'Settings page', 'Why do people get signed out at night?']);
    const said = palette.locator('.palette-item.is-said');
    await expect(said.nth(0).locator('.palette-hint')).toHaveText('open · 1h ago');
    await expect(said.nth(0).locator('.palette-said')).toHaveText('ClaudeDone. The clock skew setting moved under Advanced.');
    await expect(said.nth(1).locator('.palette-hint')).toHaveText('1d ago');
    await expect(said.nth(1).locator('.palette-said')).toHaveText('YouThen allow a clock skew of thirty seconds, però only on the refresh endpoint+1');
    await expect(said.locator('mark')).toHaveText(['clock skew', 'clock skew']);
    await rested(win);
    await look(win, 'test-results/said.png', { settle: 700 });
    const list = palette.locator('.palette-list');
    const parts = ['.palette-section', '.palette-item', '.palette-item.is-said .palette-label', '.palette-item.is-said .palette-hint', '.palette-said-who', '.palette-said-more'];
    expect(await layoutProblems(list, parts)).toEqual(NO_PROBLEMS);
    await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(320, 400); b.setSize(420, 700); });
    await expect.poll(() => palette.evaluate((el) => el.getBoundingClientRect().right <= innerWidth)).toBe(true);
    await rested(win);
    await look(win, 'test-results/said-narrow.png');
    expect(await layoutProblems(list, parts)).toEqual(NO_PROBLEMS);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1280, 860));

    // A long name gives way to the time, on its own line.
    await input.fill('resume:drift of the device');
    await expect(said).toHaveCount(1);
    for (const width of [420, 1280]) {
      await app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0]!.setSize(w, 860), width);
      await expect.poll(() => win.evaluate(() => innerWidth)).toBe(width);
      await rested(win);
      await look(win, `test-results/said-long-${width}.png`, { settle: 700 });
      expect(await layoutProblems(list, parts)).toEqual(NO_PROBLEMS);
      expect(await said.evaluate((row) => {
        const [label, hint, words] = ['.palette-label', '.palette-hint', '.palette-said'].map((s) => row.querySelector(s)!.getBoundingClientRect());
        return [Math.abs(label!.top + label!.height / 2 - hint!.top - hint!.height / 2) < 3, label!.bottom <= words!.top + 2, row.getBoundingClientRect().height];
      })).toEqual([true, true, 50]);
    }

    // Words apart, accents left out; a secret is never shown; what a command printed is never found.
    await input.fill('resume:pero refresh');
    await expect(said).toHaveCount(1);
    await expect(said.locator('mark')).toHaveText(['però', 'refresh']);
    await input.fill('resume:token in the log');
    await expect(said).toHaveCount(1);
    await expect(said).not.toContainText('sk-ant');
    await input.fill('resume:leeway');
    await expect(palette.locator('.palette-list .empty')).toHaveText('Nothing found');

    // The one running here is shown, not started again.
    await input.fill('resume:moved under advanced');
    await expect(said).toHaveCount(1);
    await win.keyboard.press('Enter');
    await expect(palette).toBeHidden();
    await expect(win.locator('.tabs .tab.is-active, .tabs .tab[aria-selected="true"]').first()).toContainText('Settings page');
    await expect(win.locator('.tabs .tab')).toHaveCount(2);

    // One of the past resumes.
    await open('no tolerance');
    await expect(said).toHaveCount(1);
    await win.keyboard.press('Enter');
    await expect(palette).toBeHidden();
    await expect(win.locator('.xterm-rows', { hasText: `--resume ${PAST}` })).toBeVisible({ timeout: 15000 });
  } finally {
    await app.close();
    try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
  }
});
