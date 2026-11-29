// What the side views' specs share: a window on a small git repository, its settings and menu commands, its size, and
// the arrangement as the activity bar, the tab row and the saved settings show it.
import { _electron as electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { e2eEnv } from './env';

export type Box = { x: number; y: number; w: number; h: number };
export type Views = { sidebar: string[]; second: string[] };

/** A repository with one committed file, `a.ts`: a clean tree, so the changed-files count starts at none. */
export function gitProject(prefix = 'atl-prj-'): string {
  const project = mkdtempSync(join(tmpdir(), prefix));
  execFileSync('git', ['init', '-q', '-b', 'main', project]);
  writeFileSync(join(project, 'a.ts'), 'export const a = 1;\n');
  execFileSync('git', ['-C', project, 'add', '.']);
  execFileSync('git', ['-C', project, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'init']);
  return project;
}

export async function launch(extra: Record<string, string> = {}): Promise<{ app: ElectronApplication; home: string; win: Page; project: string }> {
  const project = gitProject();
  const { env, home } = e2eEnv(extra);
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  return { app, home, win: await app.firstWindow(), project };
}

export async function stop(app: ElectronApplication, home: string) {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

/** A menu command, as the native menu sends it (Playwright's keys never reach macOS's menu). */
export const command = (app: ElectronApplication, cmd: string) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', c), cmd);
export const settings = (win: Page, patch: Record<string, unknown>) => win.evaluate((p) => (window as unknown as { atelier: { settings: { set(p: Record<string, unknown>): Promise<unknown> } } }).atelier.settings.set(p), patch);
/** The arrangement as saved. */
export const savedViews = (win: Page) => win.evaluate(() => (window as unknown as { atelier: { settings: { get(): Promise<{ sidebarViews: Views }> } } }).atelier.settings.get().then((s) => s.sidebarViews));

export async function size(app: ElectronApplication, win: Page, w: number, h: number) {
  await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0]!.setContentSize(cw!, ch!), [w, h]);
  await expect.poll(() => win.evaluate(() => [window.innerWidth, window.innerHeight])).toEqual([w, h]);
}

export const boxOf = async (l: Locator): Promise<Box> => {
  const b = (await l.boundingBox())!;
  return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
};

export const tabsOf = (win: Page) => win.locator('.second-sidebar .dock-tabs [role="tab"]');
/** The activity bar's view icons, by plain name, top to bottom (Settings left out; the spaces after the views). */
export const ACT_VIEWS = (win: Page) => win.locator('.activity-bar .act:not(.act-bottom)').evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? '').replace(/ \(.*\)$/, '')));
