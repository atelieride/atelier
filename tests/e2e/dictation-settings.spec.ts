import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS } from './layout';
import { look } from './shots';

test('Settings › Dictation: enabling, steps with their state, model download and removal, try it', async () => {
  // Fake model served locally (300 KB, real hash): the download, verification and removal are the real ones.
  const body = randomBytes(300_000);
  const server = createServer((_req, res) => { res.writeHead(200, { 'Content-Length': String(body.length) }); res.end(body); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/m.bin`;
  const spec = { file: 'm.bin', url, size: body.length, sha256: createHash('sha256').update(body).digest('hex') };
  const project = mkdtempSync(join(tmpdir(), 'atl-prj-'));
  const { env, home } = e2eEnv({
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_TEST_FAKE_MIC: resolve('tests/fixtures/dictation-it.wav'),
    ATELIER_TEST_WHISPER_BIN: resolve('tests/fixtures/fake-whisper.mjs'),
    ATELIER_TEST_MODEL_SPEC: JSON.stringify(spec),
    ATELIER_TEST_POLISH: 'upper',
    FAKE_WHISPER_TEXT: 'prova di dettatura'
  });
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  try {
    const win = await app.firstWindow();
    await win.getByRole('button', { name: 'Settings' }).click();
    const dialog = win.getByRole('dialog', { name: 'Settings' });
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    const enable = dialog.getByRole('switch', { name: 'Enable dictation' });
    await expect(enable).toHaveAttribute('aria-checked', 'false');
    await enable.click();
    await expect(enable).toHaveAttribute('aria-checked', 'true');

    const step = (name: string) => dialog.locator('.dict-step', { hasText: name });
    await expect(step('Microphone')).toContainText('Granted');
    await expect(step('Speech model')).toContainText('Not downloaded');
    await expect(step('Polish with Claude')).toContainText('Available');
    await step('Speech model').getByRole('button', { name: /Download/ }).click();
    await expect(step('Speech model')).toContainText('Ready', { timeout: 15000 });
    await expect(step('Recognizer')).toContainText(/Ready|Loading/, { timeout: 10000 });
    await look(win, 'test-results/dictation-settings.png');

    // Try it: dictate (test WAV) and see the polished text, without sessions.
    await dialog.getByRole('button', { name: 'Try it' }).click();
    await expect(dialog.locator('.dict-try')).toContainText('Listening');
    await win.waitForTimeout(800);
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await expect(dialog.locator('.dict-try-result')).toContainText('PROVA DI DETTATURA', { timeout: 10000 });

    await step('Speech model').getByRole('button', { name: 'Remove' }).click();
    await expect(step('Speech model')).toContainText('Not downloaded');
    expect(JSON.parse(readFileSync(join(home, 'preferences.json'), 'utf8')).dictationEnabled).toBe(true);
  } finally {
    await app.close();
    server.close();
    try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
  }
});

// Apple's engine, played by the fake speech helper (tests/fixtures/fake-speech.mjs): Italian is supported by the
// recognizer but its model is not installed yet; installing takes a moment so the progress can be seen.
type W = { atelier: { settings: { set(p: object): Promise<unknown> }; dictation: { status(): Promise<{ engineKind: string; apple: { model: string } }> } } };

async function launchApple(o: { assets?: string; prefs?: Record<string, unknown>; script?: object; settle?: boolean } = {}): Promise<{ app: ElectronApplication; win: Page; home: string; dialog: ReturnType<Page['getByRole']> }> {
  const project = mkdtempSync(join(tmpdir(), 'atl-prj-'));
  const { env, home } = e2eEnv({
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_TEST_SPEECH_BIN: resolve('tests/fixtures/fake-speech.mjs'),
    ATELIER_TEST_SYSTEM_LOCALE: 'it-IT',
    FAKE_SPEECH_SCRIPT: JSON.stringify({ assets: o.assets ? { 'it-IT': o.assets } : {}, installDelay: 2500, ...o.script })
  });
  writeFileSync(join(home, 'preferences.json'), JSON.stringify({ dictationEnabled: false, dictationSounds: false, ...o.prefs }));
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const win = await app.firstWindow();
  await win.evaluate(() => (window as unknown as W).atelier.settings.set({ dictationEnabled: true }));
  if (o.settle === false) return { app, win, home, dialog: win.getByRole('dialog', { name: 'Settings' }) };
  const model = o.assets === 'installed' ? 'installed' : o.assets === 'supported' ? 'missing' : 'unsupported';
  await expect.poll(() => win.evaluate(() => (window as unknown as W).atelier.dictation.status().then((s) => `${s.engineKind} ${s.apple.model}`)), { timeout: 15000 }).toBe(`apple ${model}`);
  return { app, win, home, dialog: win.getByRole('dialog', { name: 'Settings' }) };
}

async function stopApple(app: ElectronApplication, home: string) {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

test("Apple's speech model: Install shows progress, then Installed; the shortcut before that opens this step", async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'supported' });
  try {
    await expect(dialog).toHaveCount(0);
    // The shortcut (the bar's button) with the model missing: Settings opens at Dictation, never a silent failure.
    await win.locator('.btn-new').click();
    await win.getByRole('menuitem', { name: 'Claude Session' }).click();
    await win.getByPlaceholder('Session name (optional)').fill('live');
    await win.keyboard.press('Enter');
    await expect(win.locator('.session-row', { hasText: 'live' })).toHaveClass(/is-selected/, { timeout: 20000 });
    await win.getByRole('button', { name: /Dictate/ }).click();
    await expect(dialog).toBeVisible();
    const model = dialog.locator('.dict-step', { hasText: 'Speech model' });
    await expect(model).toContainText('Not installed');
    await model.getByRole('button', { name: 'Install' }).click();
    await expect(model).toContainText('Installing… 50%');
    await expect(model).toContainText('Italian · on this Mac', { timeout: 10000 });
    await expect(model.getByRole('button', { name: 'Install' })).toHaveCount(0);
  } finally { await stopApple(app, home); }
});

test('Engine: Whisper shows whisper\'s model step; back to Automatic shows Apple\'s', async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'installed' });
  try {
    await win.getByRole('button', { name: 'Settings' }).click();
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    const engine = dialog.getByRole('radiogroup', { name: 'Engine' });
    await expect(engine.getByRole('radio', { name: 'Automatic' })).toHaveAttribute('aria-checked', 'true');
    await expect(dialog).toContainText("Apple's on-device recognizer: words appear while you speak.");
    await expect(dialog.locator('.dict-step', { hasText: 'Speech model' })).toContainText('Italian · on this Mac');
    await engine.getByRole('radio', { name: 'Whisper' }).click();
    await expect(dialog.locator('.dict-step', { hasText: 'Speech model' })).toContainText('Not downloaded');
    await expect(dialog.locator('.dict-step', { hasText: 'Speech model' })).not.toContainText('on this Mac');
    // The arrow keys choose, like any radio group: left from Whisper is Apple (live).
    await engine.getByRole('radio', { name: 'Whisper' }).press('ArrowLeft');
    await expect(engine.getByRole('radio', { name: 'Apple (live)' })).toHaveAttribute('aria-checked', 'true');
    await engine.getByRole('radio', { name: 'Automatic' }).click();
    await expect(dialog.locator('.dict-step', { hasText: 'Speech model' })).toContainText('Italian · on this Mac');
    expect(JSON.parse(readFileSync(join(home, 'preferences.json'), 'utf8')).dictationEngine).toBe('auto');
  } finally { await stopApple(app, home); }
});

test('Apple\'s model for a language it lacks: the step says so and points to Whisper', async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'unsupported', prefs: { dictationLanguage: 'it' } });
  try {
    await win.getByRole('button', { name: 'Settings' }).click();
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    const model = dialog.locator('.dict-step', { hasText: 'Speech model' });
    await expect(model).toContainText('Not available for Italian. Choose Whisper or another language.');
    await expect(model.getByRole('button')).toHaveCount(0);
  } finally { await stopApple(app, home); }
});

/** The window sized so the Settings sheet is 560 px wide. */
async function sheet560(app: ElectronApplication, dialog: ReturnType<Page['getByRole']>) {
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.setMinimumSize(400, 600); w.setSize(608, 900); });
  await expect.poll(() => dialog.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(560);
}
const STEP_PARTS = ['.dict-step', '.dict-step-title', '.dict-step-status', '.dict-step-detail', '.set-row', '.set-hint', '.set-label', '.sb-btn', '.set-seg', '.set-seg-opt'];

test("Whisper's steps: its engine step is the Recognizer, the Engine label stays the choice's alone", async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'installed' });
  try {
    await win.getByRole('button', { name: 'Settings' }).click();
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    await dialog.getByRole('radiogroup', { name: 'Engine' }).getByRole('radio', { name: 'Whisper' }).click();
    await expect(dialog.locator('.dict-step', { hasText: 'Recognizer' })).toHaveCount(1);
    await expect(dialog.getByText('Engine', { exact: true })).toHaveCount(1);
    await expect(dialog.locator('.dict-step-title', { hasText: /^Engine$/ })).toHaveCount(0);
    expect(await layoutProblems(dialog.locator('.set-body'), STEP_PARTS)).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-settings-whisper-wide.png');
    await sheet560(app, dialog);
    expect(await layoutProblems(dialog.locator('.set-body'), STEP_PARTS)).toEqual(NO_PROBLEMS);
    // The Speech model row's Download stays inside its row, and no scroller of the sheet scrolls sideways.
    const row = await dialog.locator('.dict-step', { hasText: 'Speech model' }).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const b = el.querySelector('.sb-btn')!.getBoundingClientRect();
      return { inside: b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && b.top >= r.top - 0.5 && b.bottom <= r.bottom + 0.5, button: Math.round(b.width) };
    });
    expect(row.inside, `Download is ${row.button} px wide`).toBe(true);
    const sideways = await dialog.evaluate((d) => [d, ...d.querySelectorAll('*')].filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1).map((e) => e.className));
    expect(sideways).toEqual([]);
    await look(win, 'test-results/dictation-settings-whisper-narrow.png');
  } finally { await stopApple(app, home); }
});

test('Apple\'s model while it is still being looked at reads Checking…, with no button', async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'supported', script: { assetsDelay: 3000 }, settle: false });
  try {
    await win.getByRole('button', { name: 'Settings' }).click();
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    const model = dialog.locator('.dict-step', { hasText: 'Speech model' });
    await expect(model).toContainText('Checking…');
    await expect(model).not.toContainText('Not installed');
    await expect(model.getByRole('button')).toHaveCount(0);
    expect(await layoutProblems(dialog.locator('.set-body'), STEP_PARTS)).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-settings-checking-wide.png');
    await sheet560(app, dialog);
    await look(win, 'test-results/dictation-settings-checking-narrow.png');
    await expect(model).toContainText('Not installed', { timeout: 15000 });
    await expect(model.getByRole('button', { name: 'Install' })).toHaveCount(1);
  } finally { await stopApple(app, home); }
});

test('A failed install of Apple\'s model says so, with the helper\'s message, and Install stays to try again', async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'supported', script: { installError: 'Not enough disk space' } });
  try {
    await win.getByRole('button', { name: 'Settings' }).click();
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    const model = dialog.locator('.dict-step', { hasText: 'Speech model' });
    await model.getByRole('button', { name: 'Install' }).click();
    await expect(model.locator('.dict-step-status')).toHaveText("Couldn't install", { timeout: 10000 });
    // The reason has a line of its own under the row, as wide as the row.
    const detail = model.locator('.dict-step-detail');
    await expect(detail).toHaveText('Not enough disk space');
    expect(await model.evaluate((el) => Math.abs(el.querySelector('.dict-step-detail')!.getBoundingClientRect().width - (el.getBoundingClientRect().width - 20)) < 20)).toBe(true);
    await expect(model).not.toContainText('Not installed');
    await expect(model.getByRole('button', { name: 'Install' })).toHaveCount(1);
    expect(await layoutProblems(dialog.locator('.set-body'), STEP_PARTS)).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-settings-install-failed-wide.png');
    // At 560 px wide too.
    await sheet560(app, dialog);
    expect(await layoutProblems(dialog.locator('.set-body'), STEP_PARTS)).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-settings-install-failed-narrow.png');
  } finally { await stopApple(app, home); }
});

test('Polish is off and explained under Apple', async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'installed' });
  try {
    await win.evaluate(() => (window as unknown as W).atelier.settings.set({ dictationPolish: true }));
    await win.getByRole('button', { name: 'Settings' }).click();
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    const polish = dialog.getByRole('switch', { name: 'Polish with Claude' });
    await expect(polish).toBeDisabled();
    await expect(polish).toHaveAttribute('aria-checked', 'false');
    await expect(dialog.locator('.dict-step', { hasText: 'Polish with Claude' })).toHaveCount(0);
    await expect(dialog).not.toContainText('skip polishing');
    await expect(dialog).toContainText("Polish doesn't run with Apple's live engine: the text is already in the prompt as you speak.");
    await dialog.getByRole('radiogroup', { name: 'Engine' }).getByRole('radio', { name: 'Whisper' }).click();
    await expect(polish).toBeEnabled();
    await expect(dialog.locator('.dict-step', { hasText: 'Polish with Claude' })).toHaveCount(1);
    await expect(dialog).toContainText('to skip polishing');
    await expect(dialog).not.toContainText("Polish doesn't run with Apple's live engine");
  } finally { await stopApple(app, home); }
});

test('Settings › Dictation at 560 px wide: no overlap, wrap or clip', async () => {
  const { app, win, home, dialog } = await launchApple({ assets: 'supported' });
  try {
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.setMinimumSize(400, 600); w.setSize(608, 900); });
    await win.getByRole('button', { name: 'Settings' }).click();
    await dialog.getByRole('button', { name: 'Dictation' }).click();
    const box = dialog.locator('.dict-step').first();
    await expect(box).toBeVisible();
    await expect.poll(() => dialog.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(560);
    const parts = ['.dict-step', '.dict-step-title', '.dict-step-status', '.set-row', '.set-hint', '.set-label', '.set-text', '.set-control', '.sb-btn', '.dict-progress', '.set-seg', '.set-seg-opt', '.switch'];
    expect(await layoutProblems(dialog.locator('.set-body'), parts)).toEqual(NO_PROBLEMS);
    // A row's description is not squeezed beside its choice: it keeps at least 200 px, or the choice drops under it.
    for (const label of ['Engine', 'Shortcut']) {
      const row = dialog.locator('.set-row', { has: dialog.page().getByRole('radiogroup', { name: label }) });
      const g = await row.evaluate((el) => {
        const text = el.querySelector('.set-text')!.getBoundingClientRect();
        const control = el.querySelector('.set-control')!.getBoundingClientRect();
        return { text: Math.round(text.width), below: control.top >= text.bottom - 0.5 };
      });
      expect(g.text >= 200 || g.below, `${label} row: description ${g.text} px wide, choice ${g.below ? 'below' : 'beside'}`).toBe(true);
    }
    await dialog.locator('.dict-step', { hasText: 'Speech model' }).getByRole('button', { name: 'Install' }).click();
    await expect(dialog.locator('.dict-step', { hasText: 'Speech model' })).toContainText('Installing… 50%');
    expect(await layoutProblems(dialog.locator('.set-body'), parts)).toEqual(NO_PROBLEMS);
    await dialog.locator('.set-body').evaluate((el) => el.querySelectorAll('*').forEach((c) => { c.scrollTop = 0; }));
    await look(win, 'test-results/dictation-settings-apple-narrow.png');
  } finally { await stopApple(app, home); }
});
