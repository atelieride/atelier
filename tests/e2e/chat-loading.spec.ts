import { expect, test, type Page } from '@playwright/test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeSession, launch, menu, stop, terminal, type Launched } from './chat-app';
import { look } from './shots';

// The sessions Atelier starts with the chat on: Claude Code gets the bridge's plugin with its last flag. An organization may
// refuse it, and Claude Code then ends instead of starting: the session starts again without it, by itself.

const args = async (win: Page) => (/FAKE-CLAUDE args=(.*?)FAKE-CLAUDE cwd/.exec((await terminal(win).locator('.xterm-rows').innerText()).replace(/\n/g, ''))?.[1] ?? '').trim();
/** The plugin folders there are. */
const plugins = (l: Launched) => (existsSync(join(l.home, 'chat')) ? readdirSync(join(l.home, 'chat')).filter((n) => n.startsWith('plugin-')).map((n) => join(l.home, 'chat', n)) : []);
const book = (l: Launched) => Object.values((JSON.parse(readFileSync(join(l.home, 'chat', 'bridges.json'), 'utf8')) as { terminals: Record<string, { dir: string | null; why: string | null }> }).terminals);

test('with the chat on a new session has its bridge, in a folder nobody can write to; with the chat off nothing of it is there', async () => {
  const l = await launch({ extra: { ATELIER_FAKE_PRINT_ARGS: '1' } });
  try {
    await claudeSession(l.win, 'Alpha');
    const [dir, ...more] = plugins(l);
    expect(more).toEqual([]);
    expect(await args(l.win)).toBe(`--name=Alpha --plugin-dir ${dir}`);
    expect((readdirSync(dir!, { recursive: true }) as string[]).sort()).toEqual(['.claude-plugin', '.claude-plugin/plugin.json', 'hooks', 'hooks/hooks.json', 'hooks/register.js']);
    expect([statSync(dir!).mode & 0o777, statSync(join(dir!, 'hooks/register.js')).mode & 0o777, statSync(join(l.home, 'chat/bridges.json')).mode & 0o777]).toEqual([0o500, 0o400, 0o600]);
    expect(readFileSync(join(dir!, 'hooks/register.js'), 'utf8')).toContain(JSON.stringify(join(l.home, 'chat.sock')));
    expect(book(l)).toEqual([{ dir, why: null }]);
  } finally { await stop(l); }

  const off = await launch({ on: false, extra: { ATELIER_FAKE_PRINT_ARGS: '1' } });
  try {
    await claudeSession(off.win, 'Alpha');
    expect(await args(off.win)).toBe('--name=Alpha');
    expect(existsSync(join(off.home, 'chat'))).toBe(false);
  } finally { await stop(off); }
});

test('where an organization keeps plugins out the session starts all the same, and the next one at once', async () => {
  const refuses = join(mkdtempSync(join(tmpdir(), 'atl-refuses-')), 'yes');
  writeFileSync(refuses, '');
  const l = await launch({ extra: { ATELIER_FAKE_PRINT_ARGS: '1', ATELIER_FAKE_NO_PLUGINS: refuses } });
  try {
    await claudeSession(l.win, 'Alpha');
    await expect(terminal(l.win).locator('.xterm-rows')).toContainText('disableSideloadFlags');
    expect(await args(l.win)).toBe('--name=Alpha');
    expect(book(l)).toEqual([{ dir: null, why: 'managed' }]);
    await look(l.win, 'test-results/chat/loading-refused.png');
    await claudeSession(l.win, 'Beta');
    await expect(terminal(l.win).locator('.xterm-rows')).not.toContainText('disableSideloadFlags');
    expect(await args(l.win)).toBe('--name=Beta');
    expect(book(l)).toEqual([{ dir: null, why: 'managed' }, { dir: null, why: 'managed' }]);
  } finally { await stop(l); }
});

test('Restart Session gives the bridge to a session that is there; refused, the conversation comes back without it', async () => {
  const refuses = join(mkdtempSync(join(tmpdir(), 'atl-refuses-')), 'yes');
  writeFileSync(refuses, '');
  const l = await launch({ on: false, extra: { ATELIER_FAKE_NO_PLUGINS: refuses } });
  const restart = async () => {
    await expect.poll(() => l.win.evaluate(() => document.querySelector('.session-row.is-selected')?.className ?? '')).toMatch(/state-(done|idle)/);
    await menu(l.app, 'Restart Session');
  };
  try {
    await claudeSession(l.win, 'Alpha');
    await l.win.evaluate(() => (window as unknown as { atelier: { settings: { set(p: object): Promise<unknown> } } }).atelier.settings.set({ chatView: true }));
    await restart();
    await expect(terminal(l.win).locator('.xterm-rows')).toContainText('disableSideloadFlags', { timeout: 20000 });
    await expect(terminal(l.win).locator('.xterm-rows')).toContainText('FAKE-CLAUDE args=--resume', { timeout: 20000 });
    expect(await args(l.win)).toMatch(/^--resume \S+$/);
    expect(book(l)).toEqual([{ dir: null, why: 'managed' }]);
  } finally { rmSync(refuses, { force: true }); await stop(l); }
});
