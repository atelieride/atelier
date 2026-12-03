import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { look } from './shots';

// Live dictation with Apple's recognizer, played by the fake speech helper (tests/fixtures/fake-speech.mjs): scripted
// pending and firm words, never the microphone. Claude is the fake one with its prompt box (ATELIER_FAKE_CONVERSATION),
// which answers every prompt sent with Enter "You said: <prompt>". Polish is the fake one that upper-cases: live
// dictation never polishes, so no upper case may show up.

type SpeechEvent = { after?: number; t: 'volatile' | 'final'; text: string };
interface Script { sessions: SpeechEvent[][]; onStop?: SpeechEvent[]; crash?: { session: number; after: number }; prepareDelay?: number | 'feed' }
type W = {
  atelier: {
    settings: { set(p: object): Promise<unknown> };
    dictation: { status(): Promise<{ engineKind: string; apple: { model: string } }> };
  };
};

async function launch(script: Script, o: { prefs?: Record<string, unknown>; extra?: Record<string, string> } = {}): Promise<{ app: ElectronApplication; win: Page; home: string }> {
  const project = mkdtempSync(join(tmpdir(), 'atl-prj-'));
  const { env, home } = e2eEnv({
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_FAKE_CONVERSATION: '1',
    ATELIER_TEST_FAKE_MIC: resolve('tests/fixtures/dictation-it.wav'),
    ATELIER_TEST_SPEECH_BIN: resolve('tests/fixtures/fake-speech.mjs'),
    ATELIER_TEST_SYSTEM_LOCALE: 'it-IT',
    ATELIER_TEST_POLISH: 'upper',
    FAKE_SPEECH_SCRIPT: JSON.stringify({ assets: { 'it-IT': 'installed' }, ...script }),
    ...o.extra
  });
  writeFileSync(join(home, 'preferences.json'), JSON.stringify({ dictationEnabled: false, dictationSounds: false, ...o.prefs }));
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const win = await app.firstWindow();
  // Switched on here: main looks at Apple's models when dictation turns on (a launch looks once the window takes the
  // focus, which a hidden test window never does). Italian is installed, so the live engine is the one in use.
  await win.evaluate(() => (window as unknown as W).atelier.settings.set({ dictationEnabled: true }));
  await expect.poll(() => win.evaluate(() => (window as unknown as W).atelier.dictation.status().then((s) => `${s.engineKind} ${s.apple.model}`)), { timeout: 15000 }).toBe('apple installed');
  return { app, win, home };
}

async function stop(app: ElectronApplication, home: string) {
  await app.close();
  try { process.kill((JSON.parse(readFileSync(join(home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

/** A Claude session named `name`, its prompt box drawn. */
async function claudeSession(win: Page, name: string) {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
  await expect(win.locator('.session-row', { hasText: name })).toHaveClass(/is-selected/, { timeout: 20000 });
  await expect(win.locator('.xterm-rows:visible')).toContainText('Try "fix the tests"', { timeout: 20000 });
}

/** Everything the window types into its terminals from now on, in order, as main receives it. */
async function recordInput(app: ElectronApplication) {
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as { typed?: string[] };
    g.typed = [];
    ipcMain.on('term:input', (_e, arg: { data: string }) => { g.typed!.push(arg.data); });
  });
  return () => app.evaluate(() => (globalThis as { typed?: string[] }).typed ?? []);
}

const dictate = (win: Page) => win.getByRole('button', { name: /Dictate/ }).click();

/**
 * A feed for the fake helper (FAKE_SPEECH_FEED): `say` makes the capture running hear an event now, or, with `ready`, ends
 * a language load the script holds. A test says the next words only once it has seen what came before, so no phrase can
 * come and go between two of its looks.
 */
function speechFeed(): { feed: string; say: (e: SpeechEvent | { t: 'ready' }) => void } {
  const feed = join(mkdtempSync(join(tmpdir(), 'atl-speech-')), 'feed.jsonl');
  writeFileSync(feed, '');
  return { feed, say: (e) => appendFileSync(feed, `${JSON.stringify(e)}\n`) };
}
/** A log of the commands the fake helper handled (FAKE_SPEECH_LOG), and how many `start`s it has handled so far. */
function speechLog(): { log: string; starts: () => number } {
  const log = join(mkdtempSync(join(tmpdir(), 'atl-speech-')), 'log.jsonl');
  writeFileSync(log, '');
  return { log, starts: () => readFileSync(log, 'utf8').split('\n').filter((l) => l && (JSON.parse(l) as { t?: string }).t === 'start').length };
}
const said = async (win: Page) => ((await win.locator('.xterm-rows:visible').textContent()) ?? '').split('You said:').length - 1;

test('firm phrases reach Claude\'s prompt one by one as they\'re said; the pending words show only in the pill', async () => {
  const { app, win, home } = await launch({
    sessions: [[
      { after: 200, t: 'volatile', text: 'Apri una' },
      { after: 200, t: 'final', text: 'Apri una pull request.' },
      { after: 100, t: 'volatile', text: 'poi controlla' }
    ]],
    onStop: [{ t: 'final', text: 'Poi controlla i test.' }]
  });
  try {
    await claudeSession(win, 'Alfa');
    const rows = win.locator('.xterm-rows:visible');
    const pill = win.locator('.dictation-pill');
    const typed = await recordInput(app);
    await dictate(win);
    await expect(pill).toHaveClass(/is-live/);
    await expect(rows).toContainText('❯ Apri una pull request.', { timeout: 10000 });
    await expect(pill.locator('.dp-pending')).toHaveText('poi controlla');
    await expect(rows).not.toContainText('poi controlla');
    await rested(win);
    await look(win, 'test-results/dictation-live-pending.png');
    // Stop: the rest firms up and goes in after the rest, on the same line; no Enter without auto-send.
    await pill.getByRole('button', { name: /Stop/ }).click();
    await expect(rows).toContainText('❯ Apri una pull request. Poi controlla i test.', { timeout: 10000 });
    await expect(pill).toHaveCount(0, { timeout: 5000 });
    // No auto-send: nothing but the dictated pastes ever reached the terminal, and no Enter among them.
    const sent = await typed();
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((d) => d.includes('\r'))).toEqual([]);
    for (const d of sent) expect(d).toMatch(/^\x1b\[200~[^\x1b]*\x1b\[201~$/);
    expect(await said(win)).toBe(0);
  } finally {
    await stop(app, home);
  }
});

test('stop sends the rest; auto-send presses Enter once, at the end', async () => {
  const { app, win, home } = await launch({
    sessions: [[{ after: 200, t: 'final', text: 'Apri una pull request.' }, { after: 100, t: 'volatile', text: 'poi' }]],
    onStop: [{ t: 'final', text: 'Poi controlla i test.' }]
  }, { prefs: { dictationAutoSend: true } });
  try {
    await claudeSession(win, 'Alfa');
    const rows = win.locator('.xterm-rows:visible');
    const typed = await recordInput(app);
    await dictate(win);
    await expect(rows).toContainText('❯ Apri una pull request.', { timeout: 10000 });
    // Auto-send's Enter is for the end only: not yet.
    expect((await typed()).filter((d) => d === '\r')).toEqual([]);
    expect(await said(win)).toBe(0);
    // Enter while listening stops the dictation: it never reaches Claude as the message's Enter.
    await win.keyboard.press('Enter');
    await expect(rows).toContainText('You said: Apri una pull request. Poi controlla i test.', { timeout: 10000 });
    await expect(win.locator('.dictation-pill')).toHaveCount(0, { timeout: 5000 });
    expect(await said(win)).toBe(1);
    await expect(rows).not.toContainText('APRI UNA');
    const sent = await typed();
    expect(sent.filter((d) => d === '\r')).toHaveLength(1);
    expect(sent.at(-1)).toBe('\r');
  } finally {
    await stop(app, home);
  }
});

test('Esc keeps what is already in the prompt and drops the rest', async () => {
  // The first dictation's pending words stay until the Esc; what comes after it, through the feed.
  const { feed, say } = speechFeed();
  const { log, starts } = speechLog();
  const { app, win, home } = await launch({
    sessions: [
      [
        { after: 200, t: 'final', text: 'Apri una pull request.' },
        { after: 100, t: 'volatile', text: 'poi controlla' }
      ],
      []
    ]
  }, { extra: { FAKE_SPEECH_FEED: feed, FAKE_SPEECH_LOG: log } });
  try {
    await claudeSession(win, 'Alfa');
    const rows = win.locator('.xterm-rows:visible');
    const pill = win.locator('.dictation-pill');
    await dictate(win);
    await expect(rows).toContainText('❯ Apri una pull request.', { timeout: 10000 });
    await expect(pill.locator('.dp-pending')).toHaveText('poi controlla');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
    // The words the first dictation would have settled next, said after the Esc: a capture still running would hear
    // them before the next dictation's words, which come only once that one listens.
    say({ t: 'final', text: 'Poi controlla i test.' });
    await dictate(win);
    await expect(pill).toContainText('Listening');
    // The pill says Listening once the start is answered, which can be before the helper has read it; the helper hears
    // only what is said after it began, so the next words come once it has.
    await expect.poll(starts).toBe(2);
    say({ t: 'final', text: 'Fatto.' });
    await expect(rows).toContainText('Fatto.', { timeout: 10000 });
    await expect(rows).toContainText(/❯ Apri una pull request\. ?Fatto\./);
    await expect(rows).not.toContainText('controlla');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

test('switching to another session mid-dictation: the words keep going to the session where it started', async () => {
  // The second phrase comes through the feed once the switch is done.
  const { feed, say } = speechFeed();
  const { app, win, home } = await launch({ sessions: [[{ after: 300, t: 'final', text: 'Prima frase.' }]] }, { extra: { FAKE_SPEECH_FEED: feed } });
  try {
    await claudeSession(win, 'Alfa');
    await claudeSession(win, 'Beta');
    const rows = win.locator('.xterm-rows:visible');
    const pending = win.locator('.dictation-pill .dp-pending');
    await dictate(win);
    await expect(rows).toContainText('❯ Prima frase.', { timeout: 10000 });
    await win.locator('.session-row', { hasText: 'Alfa' }).click();
    await expect(win.locator('.session-row', { hasText: 'Alfa' })).toHaveClass(/is-selected/);
    // Switched before the second phrase came: the pill still holds the first one.
    await expect(pending).toHaveText('Prima frase.');
    say({ t: 'final', text: 'Seconda frase.' });
    await expect(pending).toHaveText('Seconda frase.', { timeout: 10000 });
    say({ t: 'volatile', text: 'dopo' });
    await expect(pending).toHaveText('dopo', { timeout: 10000 });
    await win.locator('.dictation-pill').getByRole('button', { name: /Stop/ }).click();
    await expect(win.locator('.dictation-pill')).toHaveCount(0, { timeout: 5000 });
    // Alfa stays in front, its prompt untouched.
    await expect(win.locator('.session-row', { hasText: 'Alfa' })).toHaveClass(/is-selected/);
    await expect(rows).toContainText('Try "fix the tests"');
    await expect(rows).not.toContainText('frase');
    await win.locator('.session-row', { hasText: 'Beta' }).click();
    await expect(rows).toContainText('❯ Prima frase. Seconda frase.');
  } finally {
    await stop(app, home);
  }
});

test('the helper dying mid-dictation: what went in stays, the pill says why, the next dictation works', async () => {
  const { app, win, home } = await launch({
    sessions: [[{ after: 200, t: 'final', text: 'Prima frase.' }], [{ after: 200, t: 'final', text: 'Seconda frase.' }]],
    crash: { session: 0, after: 900 }
  }, { extra: { FAKE_SPEECH_COUNT: join(mkdtempSync(join(tmpdir(), 'atl-speech-')), 'count') } });
  try {
    await claudeSession(win, 'Alfa');
    const rows = win.locator('.xterm-rows:visible');
    const pill = win.locator('.dictation-pill');
    await dictate(win);
    await expect(rows).toContainText('❯ Prima frase.', { timeout: 10000 });
    await expect(pill).toHaveClass(/is-error/, { timeout: 10000 });
    await expect(pill).toContainText('Transcription failed');
    // No audio is kept: nothing to try again.
    await expect(pill.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await expect(rows).toContainText('❯ Prima frase.');
    await pill.getByRole('button', { name: 'Close' }).click();
    await expect(pill).toHaveCount(0);
    await dictate(win);
    await expect(rows).toContainText('Seconda frase.', { timeout: 10000 });
    await expect(rows).toContainText(/❯ Prima frase\. ?Seconda frase\./);
    await pill.getByRole('button', { name: /Stop/ }).click();
    await expect(pill).toHaveCount(0, { timeout: 5000 });
  } finally {
    await stop(app, home);
  }
});

test('the length limit stops it and sends the rest', async () => {
  // Twenty phrases, one of them longer than Claude Code shows a paste inline (800 characters).
  const long = Array.from({ length: 110 }, (_, i) => `parola${i}`).join(' ');
  const phrases = Array.from({ length: 20 }, (_, i) => (i === 10 ? `${long}.` : `Frase numero ${i + 1}.`));
  const { app, win, home } = await launch({
    sessions: [phrases.map((text) => ({ after: 40, t: 'final' as const, text }))],
    onStop: [{ t: 'final', text: 'Ultima frase.' }]
  }, { prefs: { dictationAutoSend: true }, extra: { ATELIER_TEST_DICTATION_LIMIT_MS: '1500' } });
  try {
    await claudeSession(win, 'Alfa');
    const rows = win.locator('.xterm-rows:visible');
    const typed = await recordInput(app);
    await dictate(win);
    // Nobody stops it: the limit does, and the last words still go in, then Enter.
    await expect(rows).toContainText('Frase numero 20. Ultima frase.', { timeout: 10000 });
    await expect.poll(() => said(win), { timeout: 10000 }).toBe(1);
    await expect(win.locator('.dictation-pill')).toHaveCount(0, { timeout: 5000 });
    await expect(rows).not.toContainText('Pasted text');
    const sent = await typed();
    const pastes = sent.filter((d) => d !== '\r');
    for (const p of pastes) {
      expect(p).toMatch(/^\x1b\[200~[^\x1b]*\x1b\[201~$/);
      expect(p.length - '\x1b[200~\x1b[201~'.length).toBeLessThanOrEqual(700);
    }
    expect(pastes.map((p) => p.slice(6, -6)).join('')).toBe(`${phrases.join(' ')} Ultima frase.`);
    expect(sent.filter((d) => d === '\r')).toHaveLength(1);
    expect(sent.at(-1)).toBe('\r');
  } finally {
    await stop(app, home);
  }
});

test('Preparing shows while the language loads, then Listening; Esc during it leaves nothing', async () => {
  // Each language load lasts until the test ends it through the feed: Preparing stays as long as the test looks at it.
  const { feed, say } = speechFeed();
  const { log, starts } = speechLog();
  const { app, win, home } = await launch({ prepareDelay: 'feed', sessions: [[{ after: 200, t: 'volatile', text: 'Apri una' }], []] },
    { extra: { FAKE_SPEECH_FEED: feed, FAKE_SPEECH_LOG: log } });
  try {
    await claudeSession(win, 'Alfa');
    const pill = win.locator('.dictation-pill');
    await dictate(win);
    await expect(pill).toContainText('Preparing…');
    await expect(pill.locator('.dp-bars')).toHaveCount(0);
    const parts = ['.dp-mic', '.dp-label', '.dp-btn'];
    expect(await layoutProblems(pill, parts)).toEqual(NO_PROBLEMS);
    await rested(win);
    await look(win, 'test-results/dictation-live-preparing-wide.png');
    say({ t: 'ready' });
    await expect(pill.locator('.dp-bars')).toHaveCount(1, { timeout: 10000 });
    await expect(pill).not.toContainText('Preparing…');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
    // Esc while it still prepares: gone at once, and the dictation never starts.
    await dictate(win);
    await expect(pill).toContainText('Preparing…');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
    // The helper answers that prepare after the Esc: it starts nothing (checked below, once a later answer was read).
    say({ t: 'ready' });
    // At a 320 px pane too.
    await narrowPane(app, win);
    await dictate(win);
    await expect(pill).toContainText('Preparing…');
    expect((await pillGeometry(pill, '.pane-frame[data-pane="0"]', '.dp-label'))).toMatchObject({ inside: true, height: 40 });
    expect(await layoutProblems(pill, parts)).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-live-preparing-narrow.png');
    say({ t: 'ready' });
    await expect(pill.locator('.dp-bars')).toHaveCount(1, { timeout: 10000 });
    // The helper's answers are read in order: the one that came after the Esc was read before this one, and only the
    // dictations that were still there began.
    expect(starts()).toBe(2);
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

test('between two phrases the pill keeps the last one, dimmed, at the width it had: Listening does not come back', async () => {
  // Each dictation's script starts with the pending words alone, and they stay until the test says the next words
  // through the feed: every phrase is on screen until the test has seen it, however late it looks.
  const first = { after: 300, t: 'volatile', text: 'Apri una pull request' } as const;
  const { feed, say } = speechFeed();
  // One list per dictation: the wide one, then the one at a narrow pane.
  const { app, win, home } = await launch({ sessions: [[first], [first]] }, { extra: { FAKE_SPEECH_FEED: feed } });
  try {
    await claudeSession(win, 'Alfa');
    const pill = win.locator('.dictation-pill');
    const slot = pill.locator('.dp-pending');
    await dictate(win);
    await expect(pill).toContainText('Listening');
    await expect(slot).toHaveText('Apri una pull request', { timeout: 10000 });
    say({ t: 'final', text: 'Apri una pull request.' });
    await expect(slot).toHaveText('Apri una pull request.');
    const width = () => slot.evaluate((el) => Math.round(el.getBoundingClientRect().width));
    const held = await width();
    // The gap before the next phrase: only the held phrase, never the label back.
    for (let i = 0; i < 6; i++) {
      await expect(pill.locator('.dp-label')).toHaveCount(0);
      await expect(slot).toHaveText('Apri una pull request.');
      await win.waitForTimeout(250);
    }
    await rested(win);
    await look(win, 'test-results/dictation-live-held-wide.png');
    expect(await layoutProblems(pill, ['.dp-mic', '.dp-bars', '.dp-pending', '.dp-time', '.dp-btn'])).toEqual(NO_PROBLEMS);
    // A shorter phrase takes its place without narrowing the slot, and the label stays away.
    say({ t: 'volatile', text: 'poi' });
    await expect(slot).toHaveText('poi', { timeout: 10000 });
    expect(await width()).toBeGreaterThanOrEqual(held - 1);
    await expect(pill.locator('.dp-label')).toHaveCount(0);
    // A screen reader hears the state, never each phrase: the slot is hidden from it, and the state is read out.
    await expect(slot).toHaveAttribute('aria-hidden', 'true');
    await expect(pill.locator('.sr-only')).toHaveText('Listening');
    // The elapsed time ticks every second: it stays out of what the live region reads.
    await expect(pill.locator('.dp-time')).toHaveAttribute('aria-hidden', 'true');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
    // At a 320 px pane the held phrase stays inside, one line.
    await narrowPane(app, win);
    await dictate(win);
    await expect(slot).toHaveText('Apri una pull request', { timeout: 10000 });
    say({ t: 'final', text: 'Apri una pull request.' });
    await expect(slot).toHaveText('Apri una pull request.');
    expect(await pillGeometry(pill, '.pane-frame[data-pane="0"]')).toMatchObject({ inside: true, height: 40, lines: 1 });
    expect(await layoutProblems(pill, ['.dp-mic', '.dp-bars', '.dp-pending', '.dp-time', '.dp-btn'])).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-live-held-narrow.png');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});

/**
 * The live pill over `area` once its entrance and the words' fade are over (the breathing mic and the bars move on: they
 * never end): inside the area, its height, the lines of its pending words, whether their end (the newest words) is in
 * view, and the room they have.
 */
async function pillGeometry(pill: Locator, area: string, words = '.dp-pending') {
  await expect.poll(() => pill.evaluate((el) => el.getAnimations({ subtree: true })
    .filter((a) => a instanceof CSSAnimation && a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity).length)).toBe(0);
  return pill.evaluate((el, [sel, wordsSel]) => {
    const p = el.getBoundingClientRect();
    const f = document.querySelector(sel!)!.getBoundingClientRect();
    const pending = el.querySelector(wordsSel!)!;
    const range = document.createRange();
    range.selectNodeContents(pending);
    const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
    const text = document.createTreeWalker(pending, NodeFilter.SHOW_TEXT).nextNode()!;
    const end = document.createRange();
    end.setStart(text, Math.max(0, (text.textContent ?? '').length - 4));
    end.setEnd(text, (text.textContent ?? '').length);
    const e = end.getBoundingClientRect();
    const b = pending.getBoundingClientRect();
    return {
      inside: p.left >= f.left - 0.5 && p.right <= f.right + 0.5 && p.top >= f.top - 0.5 && p.bottom <= f.bottom + 0.5,
      height: Math.round(p.height), lines, newest: e.left >= b.left - 0.5 && e.right <= b.right + 0.5,
      width: Math.round(p.width), room: Math.round(b.width)
    };
  }, [area, words]);
}

/** Splits the view right and sizes the window so the session's pane (the first one) is 320 px wide. */
async function narrowPane(app: ElectronApplication, win: Page) {
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) { if (it.label === 'Split Right') return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
      return undefined;
    };
    walk(Menu.getApplicationMenu()!.items)!.click(undefined, BrowserWindow.getAllWindows()[0]);
  });
  await rested(win);
  // The window sized so the session's pane (the first one) is 320 px wide.
  const frame = win.locator('.pane-frame[data-pane="0"]');
  for (let i = 0; i < 3; i++) {
    const [w, pane, body] = await win.evaluate(() => [window.innerWidth, document.querySelector('.pane-frame[data-pane="0"]')!.getBoundingClientRect().width, document.querySelector('.workspace-body')!.getBoundingClientRect().width]);
    const next = Math.round(w! - (pane! - 320) * (body! / pane!));
    await app.evaluate(({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]!.setContentSize(s, 800), next);
    await expect.poll(() => win.evaluate(() => window.innerWidth)).toBe(next);
    await rested(win);
  }
  expect(Math.abs(await frame.evaluate((el) => el.getBoundingClientRect().width) - 320)).toBeLessThanOrEqual(2);
}

test('narrow pane: the live pill with long pending words stays inside the pane, one line, nothing clipped outside', async () => {
  const words = 'controlla perché il rinnovo dei crediti salta un giorno per i clienti europei e poi apri una pull request su main';
  const { app, win, home } = await launch({ sessions: [[{ after: 200, t: 'volatile', text: words }], [{ after: 200, t: 'volatile', text: words }]] });
  try {
    await claudeSession(win, 'Alfa');
    const pill = win.locator('.dictation-pill');
    const parts = ['.dp-mic', '.dp-bars', '.dp-pending', '.dp-time', '.dp-btn'];
    // A wide pane first: the pill grows with the words up to 560 px, then they give way from their start.
    await dictate(win);
    await expect(pill.locator('.dp-pending')).toContainText('main', { timeout: 10000 });
    const wide = await pillGeometry(pill, '.workspace-body');
    expect(wide).toMatchObject({ inside: true, height: 40, lines: 1, newest: true, width: 560 });
    expect(await layoutProblems(pill, parts)).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-live-wide.png');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
    await narrowPane(app, win);
    // The words keep some room: the waveform narrows first.
    await dictate(win);
    await expect(pill.locator('.dp-pending')).toContainText('main', { timeout: 10000 });
    const narrow = await pillGeometry(pill, '.pane-frame[data-pane="0"]');
    expect(narrow).toMatchObject({ inside: true, height: 40, lines: 1, newest: true });
    expect(narrow.room).toBeGreaterThanOrEqual(40);
    expect(await layoutProblems(pill, parts)).toEqual(NO_PROBLEMS);
    await look(win, 'test-results/dictation-live-narrow.png');
    await win.keyboard.press('Escape');
    await expect(pill).toHaveCount(0);
  } finally {
    await stop(app, home);
  }
});
