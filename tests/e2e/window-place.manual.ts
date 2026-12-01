import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';

// Manual check, with a window that shows on screen (e2e windows never do, and a hidden window cannot enter full
// screen):
//   npm run build && npx playwright test --config playwright.manual.config.ts tests/e2e/window-place.manual.ts
// A project window put somewhere, maximized, then in full screen; the app quits and starts again. Expected: the saved
// place is the one it had just before full screen (maximized), the window comes back in full screen, leaving full screen
// brings it back maximized, and unmaximizing back where it was put. The display goes full screen twice, a few seconds
// each.

test('a window left in full screen comes back in full screen, over the place it had just before', async () => {
  const project = mkdtempSync(join(tmpdir(), 'atl-prj-'));
  const { env, home } = e2eEnv({ ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'), ATELIER_TEST_BACKGROUND: '' });
  writeFileSync(join(home, 'ui-state.json'), JSON.stringify({ openProjects: [], recent: [], quitInfoShown: true }));
  const put = { x: 120, y: 90, width: 1300, height: 820 };
  let app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const state = () => app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; return { full: w.isFullScreen(), max: w.isMaximized(), bounds: w.getBounds() }; });
  try {
    const first = await app.firstWindow();
    await expect(first.getByRole('button', { name: 'Open a terminal' })).toBeVisible();
    await app.evaluate(({ BrowserWindow }, b) => { const w = BrowserWindow.getAllWindows()[0]!; w.setBounds(b); w.maximize(); }, put);
    await expect.poll(async () => (await state()).max, { timeout: 10000 }).toBe(true);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFullScreen(true));
    await expect.poll(async () => (await state()).full, { timeout: 10000 }).toBe(true);
    await app.close();
    const saved = (JSON.parse(readFileSync(join(home, 'ui-state.json'), 'utf8')) as { windows: Record<string, unknown> }).windows;
    expect(Object.values(saved)).toEqual([{ ...put, maximized: true, fullScreen: true }]);
    app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
    const again = await app.firstWindow();
    await expect(again.getByRole('button', { name: 'Open a terminal' })).toBeVisible();
    await expect.poll(async () => (await state()).full, { timeout: 10000 }).toBe(true);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFullScreen(false));
    await expect.poll(async () => (await state()).full, { timeout: 10000 }).toBe(false);
    await expect.poll(async () => (await state()).max, { timeout: 10000 }).toBe(true);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.unmaximize());
    await expect.poll(async () => (await state()).bounds, { timeout: 10000 }).toEqual(put);
  } finally {
    await app.close();
    try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
  }
});
