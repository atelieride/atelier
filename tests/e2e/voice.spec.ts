import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { look } from './shots';

// Voice mode's view, end to end: the fake Claude with its prompt box (ATELIER_FAKE_CONVERSATION), the fake speech helper in
// voice mode (utterances are fed to it while a test runs, tests/fixtures/fake-speech.mjs), the fake brain
// (tests/fixtures/fake-voice-brain.mjs, a script of rules) and a text-to-speech server on a free loopback port in this
// process that records what is spoken. Nothing reaches the microphone, the system voice, ElevenLabs or a real shortcut.
// The speech is Italian, as the voice speaks the user's language; the app's own labels are English.

const SHOTS = 'test-results/voice';
type Api = {
  settings: { set(p: object): Promise<unknown> };
  voice: {
    setKey(k: string): Promise<boolean>;
    view(): Promise<{ phase: string; terminalId: string | null; muted: boolean; claude: string; dialog: { key?: { ask: string | null; page: string } } | null }>;
    choose(n: number, key: unknown): Promise<void>;
  };
  terminals: { input(id: string, data: string): void };
};
type W = { atelier: Api };

interface Rule { match: string; header: object; speech?: string; delayMs?: number }
interface Tts {
  url: string; spoken: string[]; deleted: string[]; pcmMs: number;
  /** For each sentence in `spoken`, the context the request carried: the sentence before it and the one after. */
  context: { previous?: string; next?: string }[];
  /** A sentence containing this gets one chunk of audio, then its response stays open until the client goes away. */
  holdFor: string | null;
  /** The history ids of the responses held open, and of those whose connection the client closed before their end. */
  held: string[]; closed: string[];
  /** Every sentence answered with a server error (the service down). */
  failing: boolean;
  close(): Promise<void>;
}

/**
 * The text-to-speech stand-in: 0.3 s (or `pcmMs`) of 24 kHz PCM silence per request, a history id, DELETEs recorded; a
 * sentence matching `holdFor` gets 0.3 s and then nothing more, its response open.
 */
async function ttsServer(): Promise<Tts> {
  const spoken: string[] = [];
  const deleted: string[] = [];
  const context: Tts['context'] = [];
  let n = 0;
  const tts: Tts = {
    url: '', spoken, deleted, context, pcmMs: 300, holdFor: null, held: [], closed: [], failing: false,
    close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); })
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (req.method === 'POST' && req.url?.includes('/text-to-speech/') && tts.failing) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{}');
      } else if (req.method === 'POST' && req.url?.includes('/text-to-speech/')) {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text: string; previous_text?: string; next_text?: string };
        const text = body.text;
        spoken.push(text);
        context.push({ previous: body.previous_text, next: body.next_text });
        const id = `h${++n}`;
        res.writeHead(200, { 'content-type': 'audio/pcm', 'history-item-id': id });
        if (tts.holdFor !== null && text.includes(tts.holdFor)) {
          tts.held.push(id);
          res.on('close', () => { if (!res.writableEnded) tts.closed.push(id); });
          res.write(Buffer.alloc(24000 * 2 * 0.3));
          return;
        }
        res.end(Buffer.alloc(Math.round(24000 * 2 * tts.pcmMs / 1000)));
      } else if (req.method === 'DELETE') {
        deleted.push(req.url ?? '');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      } else {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  tts.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return tts;
}

interface Launched { app: ElectronApplication; win: Page; home: string; tts: Tts; feed: string; speechLog: string; brainLog: string }

async function launch(o: { brain?: Rule[]; prefs?: Record<string, unknown>; extra?: Record<string, string> } = {}): Promise<Launched> {
  const tmp = mkdtempSync(join(tmpdir(), 'atl-voice-'));
  const project = join(tmp, 'acme-billing');
  mkdirSync(project, { recursive: true });
  const feed = join(tmp, 'speech-feed.jsonl');
  const speechLog = join(tmp, 'speech.log');
  const brainLog = join(tmp, 'brain.log');
  for (const f of [feed, speechLog, brainLog]) writeFileSync(f, '');
  const tts = await ttsServer();
  const { env, home } = e2eEnv({
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_FAKE_CONVERSATION: '1',
    ATELIER_FAKE_UUID_SESSIONS: '1',
    ATELIER_FAKE_LINGER: '300',
    ATELIER_FAKE_ECHO_ESC: '1',
    ATELIER_FAKE_WORKING_HINT: '1',
    // Keys a window typed keep the voice's own typing away for this long; the specs type `ev:` lines and then talk.
    ATELIER_TEST_TYPED_RECENTLY_MS: '50',
    ATELIER_TEST_FAKE_MIC: resolve('tests/fixtures/dictation-it.wav'),
    ATELIER_TEST_SPEECH_BIN: resolve('tests/fixtures/fake-speech.mjs'),
    ATELIER_TEST_SYSTEM_LOCALE: 'it-IT',
    FAKE_SPEECH_SCRIPT: JSON.stringify({ assets: { 'it-IT': 'installed' }, sessions: [[]] }),
    FAKE_SPEECH_FEED: feed,
    FAKE_SPEECH_LOG: speechLog,
    ATELIER_TEST_VOICE_BRAIN_BIN: resolve('tests/fixtures/fake-voice-brain.mjs'),
    FAKE_BRAIN_SCRIPT: JSON.stringify(o.brain ?? []),
    FAKE_BRAIN_LOG: brainLog,
    ATELIER_TEST_VOICE_TTS_URL: tts.url,
    ATELIER_TEST_VOICE_FAKE_SHORTCUT: '1',
    ...o.extra
  });
  writeFileSync(join(home, 'preferences.json'), JSON.stringify({ dictationEnabled: false, voiceEnabled: true, voiceLanguage: 'it', voiceSounds: false, ...o.prefs }));
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800));
  // The ElevenLabs key goes to the test's secret store; the requests go to the stand-in server.
  await win.evaluate(() => (window as unknown as W).atelier.voice.setKey('sk_test_key_for_the_e2e_0123456789'));
  return { app, win, home, tts, feed, speechLog, brainLog };
}

async function stop(l: Launched) {
  await l.app.close();
  await l.tts.close();
  try { process.kill((JSON.parse(readFileSync(join(l.home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

/** A Claude session named `name`, shown with its prompt box (or, asking a permission, its dialog). */
async function claudeSession(win: Page, name: string, ready = 'Try "fix the tests"') {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
  await expect(win.locator('.session-row', { hasText: name })).toHaveClass(/is-selected/, { timeout: 20000 });
  await expect(win.locator('.xterm-rows:visible')).toContainText(ready, { timeout: 20000 });
}

const lines = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
const helperCommands = (l: Launched) => lines(l.speechLog).map((c) => c.t as string);
const heardByBrain = (l: Launched) => lines(l.brainLog).filter((m) => m.type === 'user').map((m) => JSON.stringify(m));

/** What a person says: the helper hears it (a muted microphone hears nothing) and ends the utterance. */
function say(l: Launched, text: string) {
  appendFileSync(l.feed, `${JSON.stringify({ t: 'speechStart' })}\n${JSON.stringify({ t: 'utterance', text, speechEnd: 0, finalizeMs: 0 })}\n`);
}
/** Words still being recognised. */
const mumble = (l: Launched, text: string) => appendFileSync(l.feed, `${JSON.stringify({ t: 'volatile', text })}\n`);

const hostOf = (win: Page) => win.locator('.voice-host');
const blobOf = (win: Page) => win.locator('.voice-host .vv-blob');
const blobState = (win: Page) => blobOf(win).getAttribute('data-blob-state');

/** Voice on from the session bar, listening. */
async function talk(l: Launched) {
  await l.win.locator('.sb-voice').click();
  await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
}

/** What the first start of voice mode on an idle session says. */
const GREETING = 'Cosa posso fare per te?';

/** Waits until the greeting has been said and the voice listens again (the caption keeps the last thing it said). */
const greeted = (l: Launched) => expect.poll(
  () => l.win.evaluate(() => (window as unknown as W).atelier.voice.view().then((v) => `${v.phase}|${v.claude}`)),
  { timeout: 20000 }
).toBe(`listening|${GREETING}`);

const rowsOf = (win: Page) => win.locator('.terminal-slot:visible .xterm-rows');
/** The terminal's text typed by the window itself (the fake Claude's prompt box reads it as typed). */
const typeInto = (win: Page, text: string) => win.evaluate((t) => {
  const id = document.querySelector('[data-term-row].is-selected')?.getAttribute('data-term-row');
  if (id) (window as unknown as W).atelier.terminals.input(id, t);
}, text);

/** An app menu item clicked for the given window (synthetic key presses don't go through NSMenu). */
async function menu(app: ElectronApplication, label: string, which: 'main' | 'popout' = 'main') {
  await app.evaluate(({ Menu, BrowserWindow }, { l, w }) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) { if (it.label === l) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
      return undefined;
    };
    const target = BrowserWindow.getAllWindows().find((b) => b.isFocusable() && (b.getMinimumSize()[0] === 480) === (w === 'popout'))!;
    walk(Menu.getApplicationMenu()!.items)!.click(undefined, target);
  }, { l: label, w: which });
}

// The built atelierd announces the guarded submit or it doesn't: a build without it types a message sent while Claude works
// only once Claude is idle.
const daemonCanGuardSubmit = readFileSync('out/main/daemon.js', 'utf8').includes('submit-guard');

test('turn on from the session bar: the blob listens, the chip says what the session does, the first-run hint shows until the first words', async () => {
  const l = await launch({ brain: [{ match: 'ciao', header: { intent: 'ask' }, speech: 'Sono qui.' }] });
  try {
    await claudeSession(l.win, 'Alfa');
    const btn = l.win.locator('.sb-voice');
    await expect(btn).toHaveAttribute('aria-pressed', 'false');
    // Its tip names the same toggle from the keyboard.
    await expect(btn).toHaveAttribute('data-tip', /⌘⌥V$/);
    await btn.click();
    const host = hostOf(l.win);
    await expect(host).toBeVisible();
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    // The screen reader's status region is there from the start; the first thing it announces is the greeting.
    const sr = host.locator('.vv-sr[role="status"]');
    await expect(sr).toHaveCount(1);
    await expect(sr).toHaveText(GREETING, { timeout: 15000 });
    await greeted(l);
    await expect(btn).toHaveAttribute('aria-pressed', 'true');
    await expect(host.locator('.vv-chip')).toHaveText('Claude · idle');
    await expect(host.locator('.vv-hint')).toHaveText('Ask where it’s at · Tell it what to do · Say “stop”');
    // The terminal stays mounted under the view, at its size.
    await expect(l.win.locator('.terminal-slot .xterm-rows')).toHaveCount(1);
    await rested(l.win);
    // Once the view's own fade-in is over (a CSS animation rested() doesn't wait for).
    await look(l.win, `${SHOTS}/listening.png`, { settle: 300 });
    // The first words end the hint.
    say(l, 'ciao');
    await expect(host.locator('.vv-hint')).toHaveCount(0, { timeout: 15000 });
    await expect(host.locator('.vv-cap.is-you .vv-cap-txt')).toHaveText('ciao');
    await expect(sr).toHaveText('Sono qui.', { timeout: 15000 });
  } finally { await stop(l); }
});

test('"controlla il bug" while idle: the message is submitted in the session, the caption shows it, the voice says what it will do in its own words', async () => {
  const l = await launch({
    brain: [
      { match: 'HEARD[\\s\\S]*controlla il bug', header: { intent: 'tell', message: 'controlla il bug' }, speech: 'Ci guardo subito. Ti dico appena ho finito.' },
      { match: 'EVENTS[\\s\\S]*Turn ended', header: { speak: true }, speech: 'Ho finito: il controllo è fatto.' }
    ]
  });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await rowsOf(l.win).waitFor();
    say(l, 'controlla il bug');
    await expect(l.win.locator('.vv-cap.is-you .vv-cap-txt')).toHaveText('controlla il bug', { timeout: 15000 });
    await expect(rowsOf(l.win)).toContainText('You said: controlla il bug', { timeout: 20000 });
    // The message went: the brain's own two sentences say so, each one whole, each with the other as its context; no
    // stock "Ok." of the phrase table.
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('Ci guardo subito. | Ti dico appena ho finito.');
    const at = l.tts.spoken.indexOf('Ci guardo subito.');
    expect(l.tts.context[at]).toEqual({ previous: undefined, next: 'Ti dico appena ho finito.' });
    expect(l.tts.context[at + 1]).toEqual({ previous: 'Ci guardo subito.', next: undefined });
    expect(l.tts.spoken).not.toContain('Ok.');
    // The session works on it and finishes: the voice tells the person.
    await typeInto(l.win, 'ev:work\r');
    await expect(l.win.locator('.voice-host .vv-chip')).toContainText('Claude · working', { timeout: 15000 });
    await typeInto(l.win, 'ev:stop\r');
    await expect(l.win.locator('.vv-cap.is-claude .vv-cap-txt')).toContainText('Ho finito', { timeout: 20000 });
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('Ho finito: il controllo è fatto.');
    // Each sentence spoken is deleted from the service's history once read.
    await expect.poll(() => l.tts.deleted.length, { timeout: 20000 }).toBeGreaterThan(0);
  } finally { await stop(l); }
});

test('a permission dialog: the view shows its options; "sì ma aspetta" types nothing and asks again; "sì vai" types the Yes digit once the request was said', async () => {
  const l = await launch({
    brain: [
      { match: 'HEARD[\\s\\S]*sì ma aspetta', header: { intent: 'answer', option: 'Yes' } },
      { match: 'HEARD[\\s\\S]*sì vai', header: { intent: 'answer', option: 'Yes' } }
    ],
    extra: { ATELIER_FAKE_PERMISSION_KEYS: '1' }
  });
  try {
    await claudeSession(l.win, 'Alfa', 'Do you want to proceed?');
    await l.win.locator('.sb-voice').click();
    const need = l.win.locator('.voice-host .vv-need');
    await expect(need).toBeVisible({ timeout: 20000 });
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'needs');
    await expect(l.win.locator('.voice-host .vv-chip')).toHaveText('Claude · waiting for you');
    await expect(need.locator('.vv-opt')).toHaveCount(3);
    await expect(need.locator('.vv-opt').nth(0)).toHaveText(/1\s*Yes$/);
    await expect(need.locator('.vv-opt').nth(2)).toContainText('No, and tell Claude what to do differently');
    // The numbers are the options' own, no key to press; the plain Yes is the one drawn as primary.
    await expect(need.locator('.vv-opt kbd')).toHaveCount(0);
    await expect(need.locator('.vv-opt .vv-opt-n')).toHaveText(['1', '2', '3']);
    await expect(need.locator('.vv-opt.is-primary')).toHaveText(/1\s*Yes$/);
    await rested(l.win);
    // Once the view's own fade-in is over (a CSS animation rested() doesn't wait for).
    await look(l.win, `${SHOTS}/needs-you.png`, { settle: 300 });

    // Hedged: nothing typed, the voice asks which option.
    say(l, 'sì ma aspetta');
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('Quale opzione?');
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE allowed');
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE key=');
    await expect(need).toBeVisible();

    // Clear, but the request was on screen before the voice started and was never said: the voice says it first, and
    // nothing is typed.
    say(l, 'sì vai');
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('Aspetto ancora una risposta: ');
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('npm test');
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE allowed');
    // Said now, to its end (a yes said over the request is no answer to it: the blob's tip goes once the voice is
    // done): the digit of "Yes", read from the screen, and nothing else.
    await expect(blobOf(l.win)).not.toHaveAttribute('data-tip', { timeout: 20000 });
    say(l, 'sì vai');
    await expect(rowsOf(l.win)).toContainText('FAKE-CLAUDE allowed', { timeout: 20000 });
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE key=');
    await expect(need).toHaveCount(0, { timeout: 15000 });
  } finally { await stop(l); }
});

test('a dialog replaced under the cursor: a click meant for the one before never answers the new one', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-voice-swap-'));
  const ask = join(dir, 'ask');
  const swap = join(dir, 'swap');
  const l = await launch({ extra: { ATELIER_FAKE_ASK_FILE: ask, ATELIER_FAKE_SWAP_FILE: swap } });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    writeFileSync(ask, '');
    const need = l.win.locator('.voice-host .vv-need');
    // The second option names the command: "Yes, and don't ask again for npm run build commands".
    await expect(need.locator('.vv-opt').nth(1)).toContainText('npm run build', { timeout: 20000 });
    await expect(need.locator('.vv-opt').first()).not.toHaveAttribute('aria-disabled');
    const first = (await l.win.evaluate(() => (window as unknown as W).atelier.voice.view())).dialog?.key;
    // The keyboard is on the dialog (its "No"), as when the person tabbed there.
    await need.locator('.vv-opt').nth(2).focus();
    // The moment the view draws the next request, its first option is clicked: what the person's click would hit.
    await l.win.evaluate(() => {
      const w = window as unknown as { swapSeen?: { unavailable: string | null } };
      const seen = new MutationObserver(() => {
        const opts = document.querySelectorAll<HTMLButtonElement>('.voice-host .vv-opt');
        const opt = opts[0];
        if (!opts[1]?.textContent?.includes('npm run lint') || !opt || w.swapSeen) return;
        w.swapSeen = { unavailable: opt.getAttribute('aria-disabled') };
        opt.click();
      });
      seen.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    // The request is answered on the computer and another one takes its place.
    writeFileSync(swap, '');
    await expect(rowsOf(l.win)).toContainText('npm run lint', { timeout: 20000 });
    await expect(need.locator('.vv-opt').nth(1)).toContainText('npm run lint', { timeout: 20000 });
    // Drawn as it will be, marked unavailable for a moment (a screen reader says so), and the click on it ignored.
    expect(await l.win.evaluate(() => (window as unknown as { swapSeen?: { unavailable: string | null } }).swapSeen)).toEqual({ unavailable: 'true' });
    // The keyboard stayed with the view, so M and Esc still reach it: on the new dialog, or on the view itself where the
    // screen was read in the moment between the two.
    await expect.poll(() => l.win.evaluate(() => document.activeElement?.matches('.voice-host, .voice-host .vv-need') ?? false)).toBe(true);
    await expect(need.locator('.vv-opt').first()).not.toHaveAttribute('aria-disabled');
    await rested(l.win);
    // Once the new request has popped in and its options are clickable.
    await look(l.win, `${SHOTS}/dialog-swapped.png`, { settle: 400 });
    // A click that left the window with the first request's key reaches main after the swap: refused, the screen asked for.
    expect(first?.ask).toEqual(expect.any(String));
    await l.win.evaluate((key) => (window as unknown as W).atelier.voice.choose(1, key), first);
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('Questa scegliela sullo schermo.');
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE allowed npm run lint');
    // Once the options have been on screen for a moment, a click answers the request they belong to.
    await need.locator('.vv-opt').first().click();
    await expect(rowsOf(l.win)).toContainText('FAKE-CLAUDE allowed npm run lint', { timeout: 20000 });
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE key=');
  } finally { await stop(l); }
});

test('a click on a dialog option answers it, and the keyboard stays with the view once the dialog is gone', async () => {
  const l = await launch({ extra: { ATELIER_FAKE_PERMISSION_KEYS: '1' } });
  try {
    await claudeSession(l.win, 'Alfa', 'Do you want to proceed?');
    await l.win.locator('.sb-voice').click();
    const need = l.win.locator('.voice-host .vv-need');
    await expect(need.locator('.vv-opt')).toHaveCount(3, { timeout: 20000 });
    // Whatever the voice says next takes long: the keyboard can't wait for it to end.
    l.tts.pcmMs = 20000;
    await need.locator('.vv-opt').nth(0).click();
    await expect(rowsOf(l.win)).toContainText('FAKE-CLAUDE allowed', { timeout: 20000 });
    await expect(need).toHaveCount(0, { timeout: 15000 });
    // The clicked option went with its dialog: M, pressed right away, still mutes.
    await l.win.keyboard.press('m');
    await expect(hostOf(l.win).locator('.vv-mute')).toHaveAttribute('aria-pressed', 'true', { timeout: 5000 });
  } finally { await stop(l); }
});

test('a long request shows whole: its title wraps, in a wide pane and a narrow one, nothing of it is cut, and its question is always in view', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-voice-long-'));
  const ask = join(dir, 'ask');
  const what = 'Remove the build and dist folders, install clean dependencies, build for production, run the unit and end-to-end suites, then force-push the result to origin main and tag it';
  const l = await launch({ extra: { ATELIER_FAKE_ASK_FILE: ask, ATELIER_FAKE_ASK_WHAT: what } });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    writeFileSync(ask, '');
    const host = hostOf(l.win);
    const need = host.locator('.vv-need');
    const title = host.locator('.vv-need-title');
    await expect(title).toContainText('origin main and tag it', { timeout: 20000 });
    await expect(need).toContainText('Do you want to proceed?');
    /**
     * The title's text against its box: nothing past its right edge (`across`), nothing below its last line (`down`;
     * past four lines it scrolls instead), how many lines it takes, whether it scrolls, and whether it shows that more
     * of it lies below (its last line shown fading).
     */
    const whole = () => title.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return {
        across: el.scrollWidth <= el.clientWidth + 1 && text.right <= box.right + 1,
        down: el.scrollHeight <= el.clientHeight + 1 || getComputedStyle(el).overflowY === 'auto',
        lines: Math.round(text.height / parseFloat(getComputedStyle(el).lineHeight)),
        scrolls: el.scrollHeight > el.clientHeight + 1,
        more: el.hasAttribute('data-more')
      };
    });
    /**
     * The question's words as they show, scrolled nowhere: whether every box that clips them (up to the view) and the
     * window show all of them, and the lines they take.
     */
    const question = () => need.evaluate((box, words) => {
      const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let node: Node | null;
      while ((node = walk.nextNode())) {
        const at = (node.textContent ?? '').indexOf(words);
        if (at >= 0) { range.setStart(node, at); range.setEnd(node, at + words.length); break; }
      }
      if (!node) return { found: false, inView: false, lines: 0 };
      const r = range.getBoundingClientRect();
      let inView = r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
      const view = box.closest('.voice-host')!;
      for (let el: Element | null = node.parentElement; el && el !== view.parentElement; el = el.parentElement) {
        const s = getComputedStyle(el);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const b = el.getBoundingClientRect();
        if (el.scrollTop !== 0 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5 || r.left < b.left - 0.5 || r.right > b.right + 0.5) inView = false;
      }
      return { found: true, inView, lines: new Set([...range.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top))).size };
    }, 'Do you want to proceed?');
    const wide = await whole();
    expect(wide).toMatchObject({ across: true, down: true, scrolls: false, more: false });
    expect(wide.lines).toBeGreaterThanOrEqual(2);
    expect(await question()).toEqual({ found: true, inView: true, lines: 1 });
    await rested(l.win);
    await look(l.win, `${SHOTS}/long-request.png`);
    // At 420 × 640 the header and what it asks about take more than four lines: they scroll, the question stays in view.
    // The fade follows the title's new size once its resize observer has run, a frame or more after the resize in a
    // hidden window.
    await fitsIn(host, 420, 640);
    await expect(title).toHaveAttribute('data-more', '');
    const narrow = await whole();
    expect(narrow).toMatchObject({ across: true, down: true, scrolls: true, more: true });
    expect(narrow.lines).toBeGreaterThan(wide.lines);
    expect(await question()).toEqual({ found: true, inView: true, lines: 1 });
    await look(host, `${SHOTS}/long-request-narrow.png`);
    // Scrolled to its end, nothing more lies below: its last line no longer fades.
    await title.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(title).not.toHaveAttribute('data-more');
    // The header and each line of what it asks about start a line of their own; the question is a line of its own under them.
    expect((await title.innerText()).split('\n')).toEqual(['Bash command', what]);
    await expect(need.locator('.vv-need-ask')).toHaveText('Do you want to proceed?');
  } finally { await stop(l); }
});

test('a plan to approve: its options show, "Tell Claude what to change" is said rather than clicked, and none is pushed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-voice-plan-'));
  const plan = join(dir, 'plan');
  const l = await launch({ extra: { ATELIER_FAKE_PLAN_FILE: plan } });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    writeFileSync(plan, '');
    const need = hostOf(l.win).locator('.vv-need');
    await expect(need.locator('.vv-opt')).toHaveCount(3, { timeout: 20000 });
    await expect(need.locator('.vv-opt').nth(0)).toContainText('Yes, and use auto mode');
    // "Yes, and use auto mode" comes first, but nothing is pushed in a plan.
    await expect(need.locator('.vv-opt.is-primary')).toHaveCount(0);
    // The field: not a button, it says to say it.
    const field = need.locator('.vv-opt.is-say');
    await expect(field).toContainText('Tell Claude what to change');
    await expect(field.locator('.vv-opt-say')).toHaveText('Say it');
    expect(await field.evaluate((el) => el.tagName)).toBe('SPAN');
    await expect(need.locator('button.vv-opt')).toHaveCount(2);
    await rested(l.win);
    await look(l.win, `${SHOTS}/plan.png`);
    // A click on it types nothing: the next key the dialog gets is the one the click on "Yes, manually approve edits"
    // sends (a 3 typed first would have kept the plan).
    await field.click();
    await need.locator('button.vv-opt').nth(1).click();
    await expect(rowsOf(l.win)).toContainText('FAKE-CLAUDE plan approved', { timeout: 20000 });
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE plan kept');
  } finally { await stop(l); }
});

test('ElevenLabs not answering: the Mac\'s voice takes over, and the voice\'s caption links to Settings › Voice', async () => {
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*parla', header: { intent: 'ask' }, speech: 'Ecco la risposta.' }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    l.tts.failing = true;
    say(l, 'parla');
    const link = hostOf(l.win).locator('.vv-cap.is-claude .vv-cap-link');
    await expect(link).toHaveText('Voice settings', { timeout: 20000 });
    await expect(hostOf(l.win).locator('.vv-cap.is-claude')).toContainText('uso quella del Mac');
    await rested(l.win);
    // The view came up a moment ago: once its fade-in is over.
    await look(l.win, `${SHOTS}/fallback-link.png`, { settle: 300 });
    // Hovered, then pressed: the link answers both ways; released, it opens Settings › Voice.
    await link.hover();
    const hovered = await link.evaluate((el) => getComputedStyle(el).color);
    await l.win.mouse.down();
    await expect.poll(() => link.evaluate((el) => getComputedStyle(el).color)).not.toBe(hovered);
    await l.win.mouse.up();
    const dialog = l.win.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.locator('.set-head h2')).toHaveText('Voice');
  } finally { await stop(l); }
});

test('voice mode ending by itself (the microphone went away) gives the keyboard back to the terminal', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await expect.poll(() => l.win.evaluate(() => document.activeElement?.classList.contains('voice-host') ?? false)).toBe(true);
    appendFileSync(l.feed, `${JSON.stringify({ t: 'error', code: 'mic-lost', text: 'lost' })}\n`);
    await expect(hostOf(l.win)).toHaveCount(0, { timeout: 15000 });
    await expect(l.win.locator('.toast')).toContainText('the microphone went away');
    await expect.poll(() => l.win.evaluate(() => {
      const a = document.activeElement;
      return !!a && a.classList.contains('xterm-helper-textarea') && !!a.closest('.terminal-slot');
    })).toBe(true);
  } finally { await stop(l); }
});

test('"fermati" while Claude works types Esc; while it is idle it types nothing', async () => {
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*fermati', header: { intent: 'stop' } }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    // Idle: nothing to stop.
    say(l, 'fermati');
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('Non c’è niente da fermare.');
    await expect(rowsOf(l.win)).not.toContainText('FAKE-CLAUDE esc');

    // Working (a turn that does not end): Esc goes to the prompt.
    await typeInto(l.win, 'ev:work\r');
    await expect(l.win.locator('.voice-host .vv-chip')).toContainText('Claude · working', { timeout: 15000 });
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'working');
    await rested(l.win);
    await look(l.win, `${SHOTS}/working.png`);
    say(l, 'fermati');
    await expect(rowsOf(l.win)).toContainText('FAKE-CLAUDE esc', { timeout: 20000 });

    // A draft of the person's own in the prompt: Claude Code hides "esc to interrupt" then, and an Esc would reach the
    // draft. Nothing is typed, and the voice says why.
    await typeInto(l.win, 'una mia bozza');
    await expect(rowsOf(l.win)).toContainText('una mia bozza', { timeout: 10000 });
    await expect(rowsOf(l.win)).not.toContainText('esc to interrupt');
    say(l, 'fermati');
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('C’è del testo nel prompt');
    await expect(rowsOf(l.win).getByText('FAKE-CLAUDE esc')).toHaveCount(1);
  } finally { await stop(l); }
});

test('a message while Claude works waits for idle when the build cannot guard the submit, and the voice says so', async () => {
  test.skip(daemonCanGuardSubmit, 'this atelierd announces the guarded submit: see the next test');
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*controlla il bug', header: { intent: 'tell', message: 'controlla il bug' } }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await typeInto(l.win, 'ev:work\r');
    await expect(l.win.locator('.voice-host .vv-chip')).toContainText('Claude · working', { timeout: 15000 });
    say(l, 'controlla il bug');
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain('L’ho messo in coda: ci arrivo appena finisco quello che sto facendo.');
    await expect(rowsOf(l.win)).not.toContainText('You said: controlla il bug');
    // The turn ends: the message goes.
    await typeInto(l.win, 'ev:stop\r');
    await expect(rowsOf(l.win)).toContainText('You said: controlla il bug', { timeout: 20000 });
  } finally { await stop(l); }
});

test('a message while Claude works is submitted at once when atelierd guards the submit', async () => {
  test.skip(!daemonCanGuardSubmit, 'the built atelierd lacks the guarded submit (it is not merged on this branch): nothing to check yet');
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*controlla il bug', header: { intent: 'tell', message: 'controlla il bug' } }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await typeInto(l.win, 'ev:work\r');
    await expect(l.win.locator('.voice-host .vv-chip')).toContainText('Claude · working', { timeout: 15000 });
    say(l, 'controlla il bug');
    await expect(rowsOf(l.win)).toContainText('You said: controlla il bug', { timeout: 20000 });
  } finally { await stop(l); }
});

test('Show terminal and Esc end voice mode; the terminal never paused; only the first start greets', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await expect.poll(() => l.tts.spoken, { timeout: 20000 }).toContain(GREETING);
    // The terminal keeps receiving output under the view.
    await typeInto(l.win, 'ev:idle\r');
    await expect(rowsOf(l.win)).toContainText('FAKE-CLAUDE got=ev:idle', { timeout: 15000 });

    await l.win.locator('.vv-show').click();
    await expect(hostOf(l.win)).toHaveCount(0);
    await expect.poll(() => l.win.evaluate(() => (window as unknown as W).atelier.voice.view().then((v) => v.phase))).toBe('off');
    await expect(l.win.locator('.sb-voice')).toHaveAttribute('aria-pressed', 'false');

    await talk(l);
    await hostOf(l.win).press('Escape');
    await expect(hostOf(l.win)).toHaveCount(0);
    await expect.poll(() => l.win.evaluate(() => (window as unknown as W).atelier.voice.view().then((v) => v.phase))).toBe('off');
    // The button again ends it too.
    await talk(l);
    await l.win.locator('.sb-voice').click();
    await expect(hostOf(l.win)).toHaveCount(0);
    // Started again on the same session, the voice let the person speak at once: one greeting in three starts.
    expect(l.tts.spoken.filter((t) => t === GREETING)).toHaveLength(1);
  } finally { await stop(l); }
});

test('voice mode follows the session: moved into a split pane and popped out, the view comes with it and the conversation goes on', async () => {
  const l = await launch({
    brain: [
      { match: 'HEARD[\\s\\S]*primo', header: { intent: 'tell', message: 'primo' } },
      { match: 'HEARD[\\s\\S]*secondo', header: { intent: 'tell', message: 'secondo' } }
    ]
  });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    const full = (await hostOf(l.win).boundingBox())!;

    // A split: the session stays in its pane, the view with it, over that pane only.
    await menu(l.app, 'Split Right');
    await expect.poll(async () => (await hostOf(l.win).boundingBox())!.width).toBeLessThan(full.width * 0.7);
    await expect(hostOf(l.win)).toHaveCount(1);
    say(l, 'primo');
    await expect(rowsOf(l.win)).toContainText('You said: primo', { timeout: 20000 });
    await menu(l.app, 'Unsplit');

    // A pop-out window: the view is in it, none in the main window, and it goes on.
    await l.win.locator('.tab', { hasText: 'Alfa' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), l.win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(pop.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    await expect(hostOf(l.win)).toHaveCount(0);
    say(l, 'secondo');
    await expect(pop.locator('.terminal-slot:visible .xterm-rows')).toContainText('You said: secondo', { timeout: 20000 });
    await look(pop, `${SHOTS}/popout.png`);
  } finally { await stop(l); }
});

test('a second session taking the voice: the first stops, with a toast', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await claudeSession(l.win, 'Beta');
    await talk(l);
    await l.win.locator('.session-row', { hasText: 'Alfa' }).click();
    await expect(hostOf(l.win)).toHaveCount(0);
    await l.win.locator('.sb-voice').click();
    await expect(l.win.locator('.toast')).toContainText('Voice mode moved from “Beta” to “Alfa”.', { timeout: 20000 });
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    await l.win.locator('.session-row', { hasText: 'Beta' }).click();
    await expect(hostOf(l.win)).toHaveCount(0);
    await expect(l.win.locator('.sb-voice')).toHaveAttribute('aria-pressed', 'false');
  } finally { await stop(l); }
});

test('mute: the button and M close and open the microphone; holding Space while muted opens it for as long as it is held', async () => {
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*tieni premuto', header: { intent: 'ask' }, speech: 'Ti sento.' }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    const mute = l.win.locator('.voice-host .vv-mute');
    await expect(mute).toContainText('Mute');
    await mute.click();
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'muted');
    await expect(mute).toContainText('Unmute');
    await expect.poll(() => helperCommands(l).filter((t) => t === 'mute').length).toBe(1);
    await rested(l.win);
    // Once the view's own fade-in is over (a CSS animation rested() doesn't wait for).
    await look(l.win, `${SHOTS}/muted.png`, { settle: 300 });

    await hostOf(l.win).press('m');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'listening');
    await expect.poll(() => helperCommands(l).filter((t) => t === 'unmute').length).toBe(1);
    await hostOf(l.win).press('m');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'muted');

    // Muted: nothing is heard. The helper's log says it let the words go by (not that they were merely slow).
    say(l, 'tieni premuto uno');
    await expect.poll(() => lines(l.speechLog).filter((c) => c.t === 'feedDropped' && c.text === 'tieni premuto uno').length).toBe(1);
    expect(heardByBrain(l).join('\n')).not.toContain('tieni premuto uno');
    // Space held: the microphone opens, and closes when released.
    const before = helperCommands(l).length;
    await hostOf(l.win).focus();
    await l.win.keyboard.down('Space');
    await expect.poll(() => helperCommands(l).slice(before)).toContain('unmute');
    say(l, 'tieni premuto due');
    await expect(l.win.locator('.vv-cap.is-you .vv-cap-txt')).toHaveText('tieni premuto due', { timeout: 15000 });
    await expect.poll(() => heardByBrain(l).join('\n')).toContain('tieni premuto due');
    expect(heardByBrain(l).join('\n')).not.toContain('tieni premuto uno');
    await l.win.keyboard.up('Space');
    // The microphone's last command (the reply's audio may still be playing, its commands after it).
    await expect.poll(() => helperCommands(l).slice(before).filter((t) => t === 'mute' || t === 'unmute').at(-1)).toBe('mute');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'muted');
  } finally { await stop(l); }
});

test('the blob stops the voice while it speaks, by a click and by Enter or Space once it has the focus', async () => {
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*parla', header: { intent: 'ask' }, speech: 'Una frase lunga che la voce dice con calma.' }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await greeted(l);
    l.tts.pcmMs = 20000;
    const blob = blobOf(l.win);
    // Not a button while the voice is silent.
    await expect(blob).not.toHaveAttribute('role', 'button');
    const stops = () => helperCommands(l).filter((t) => t === 'stopPlayback').length;
    let first = true;
    for (const how of ['click', 'Enter', 'Space'] as const) {
      say(l, 'parla');
      await expect(blob).toHaveAttribute('data-blob-state', 'speaking', { timeout: 20000 });
      await expect(blob).toHaveAttribute('role', 'button');
      await expect(blob).toHaveAttribute('aria-label', 'Stop the voice talking');
      await expect(blob).toHaveAttribute('tabindex', '0');
      if (first) {
        await rested(l.win);
        await look(l.win, `${SHOTS}/speaking.png`);
        // Under the pointer it answers: a thin ring, a firmer one while pressed; the shape itself never moves.
        const ring = () => blob.evaluate((el) => getComputedStyle(el).boxShadow);
        const still = await ring();
        await blob.hover();
        await expect.poll(ring).not.toBe(still);
        const hovered = await ring();
        await l.win.mouse.down();
        await expect.poll(ring).not.toBe(hovered);
        await expect(blob).toHaveCSS('transform', 'none');
        await rested(l.win);
        await look(l.win, `${SHOTS}/blob-pressed.png`);
        // Let go away from it: no click, the voice goes on for the presses below.
        await l.win.mouse.move(2, 2);
        await l.win.mouse.up();
        await expect(blob).toHaveAttribute('data-blob-state', 'speaking');
        first = false;
      }
      const before = stops();
      if (how === 'click') await blob.click();
      else { await blob.focus(); await blob.press(how); }
      await expect(blob).toHaveAttribute('data-blob-state', 'listening', { timeout: 15000 });
      expect(stops()).toBeGreaterThan(before);
      // The keyboard stays in the view, so M and Esc still work.
      await expect.poll(() => l.win.evaluate(() => document.activeElement?.closest('.voice-host') !== null)).toBe(true);
    }
  } finally { await stop(l); }
});

// A sentence cut while its audio is still coming: the request is abandoned for real (the stand-in sees its connection
// close) and the sentence is deleted from the service's history like any other.
test('a barge-in while the audio is still streaming closes the request and deletes the sentence from the history', async () => {
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*racconta', header: { intent: 'ask' }, speech: 'Una storia lunga che arriva a pezzi.' }] });
  try {
    l.tts.holdFor = 'Una storia lunga';
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    say(l, 'racconta');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'speaking', { timeout: 20000 });
    await expect.poll(() => l.tts.held.length, { timeout: 15000 }).toBe(1);
    const id = l.tts.held[0]!;
    expect(l.tts.closed).toEqual([]);
    await blobOf(l.win).click();
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'listening', { timeout: 15000 });
    await expect.poll(() => l.tts.closed, { timeout: 10000 }).toEqual([id]);
    await expect.poll(() => l.tts.deleted, { timeout: 20000 }).toContain(`/v1/history/${id}`);
  } finally { await stop(l); }
});

// A mute is not a send: the sentence the person is in the middle of is dropped, its caption cleared, and the brain never
// hears it; only the release of Space (hold-to-talk) sends the sentence in progress.
test('a mute in the middle of a sentence drops it; releasing Space sends the sentence in progress', async () => {
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*mentre tengo', header: { intent: 'ask' }, speech: 'Ricevuto.' }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    const caption = l.win.locator('.vv-cap.is-you .vv-cap-txt');
    mumble(l, 'cancella il branch di staging');
    await expect(caption).toHaveText('cancella il branch di staging', { timeout: 15000 });
    await l.win.locator('.voice-host .vv-mute').click();
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'muted');
    await expect(caption).toHaveCount(0);
    await expect.poll(() => lines(l.speechLog).filter((c) => c.t === 'wordsDropped').map((c) => c.text)).toEqual(['cancella il branch di staging']);
    // Held, Space opens the microphone; the words said meanwhile go out as a sentence when it is released.
    await hostOf(l.win).focus();
    await l.win.keyboard.down('Space');
    await expect.poll(() => helperCommands(l).at(-1)).toBe('unmute');
    mumble(l, 'mentre tengo premuto');
    await expect(caption).toHaveText('mentre tengo premuto', { timeout: 15000 });
    await l.win.keyboard.up('Space');
    await expect.poll(() => heardByBrain(l).join('\n'), { timeout: 15000 }).toContain('mentre tengo premuto');
    expect(heardByBrain(l).join('\n')).not.toContain('staging');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', /muted|thinking|speaking/);
  } finally { await stop(l); }
});

// Muted, Space is "talk" wherever the view's keyboard is: on the Mute button just clicked (Space does not press it), and
// in a conversation started muted, nothing clicked first.
test('hold Space to talk with the keyboard on the Mute button just clicked, and in a conversation started muted', async () => {
  for (const startMuted of [false, true]) {
    const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*con il tasto', header: { intent: 'ask' }, speech: 'Ricevuto.' }], prefs: { voiceStartMuted: startMuted } });
    try {
      await claudeSession(l.win, 'Alfa');
      const mute = l.win.locator('.voice-host .vv-mute');
      if (startMuted) {
        await l.win.locator('.sb-voice').click();
        // The first start greets the person; it is over before Space is held.
        await greeted(l);
        await expect.poll(() => helperCommands(l)).toContain('mute');
      } else {
        await talk(l);
        await greeted(l);
        await mute.click();
        await expect.poll(() => helperCommands(l).filter((t) => t === 'mute').length).toBe(1);
        await expect.poll(() => l.win.evaluate(() => document.activeElement?.classList.contains('vv-mute'))).toBe(true);
      }
      await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'muted');
      const before = helperCommands(l).length;
      await l.win.keyboard.down('Space');
      await expect.poll(() => helperCommands(l).slice(before)).toContain('unmute');
      say(l, 'con il tasto premuto');
      await expect.poll(() => heardByBrain(l).join('\n'), { timeout: 15000 }).toContain('con il tasto premuto');
      await rested(l.win);
      await look(l.win, `${SHOTS}/space-held-${startMuted ? 'start-muted' : 'after-click'}.png`, { settle: 300 });
      await l.win.keyboard.up('Space');
      await expect.poll(() => helperCommands(l).slice(before).filter((t) => t === 'mute' || t === 'unmute').at(-1)).toBe('mute');
      // Space did not press the focused button: still muted, and only the hold's own unmute went to the helper.
      await expect(mute).toHaveAttribute('aria-pressed', 'true');
      expect(helperCommands(l).slice(before).filter((t) => t === 'unmute')).toHaveLength(1);
    } finally { await stop(l); }
  }
});

// A device that refuses voice processing: voice mode goes on in half duplex. The view says how to cut in, and the voice
// never says it (it greets the person instead); words said over the voice are not heard; M interrupts it.
test('a microphone without echo cancellation: shown, never said, not heard over the voice, and M interrupts it', async () => {
  const l = await launch({
    brain: [{ match: 'HEARD[\\s\\S]*parla', header: { intent: 'ask' }, speech: 'Una frase lunga che la voce dice con calma.' }],
    extra: { FAKE_SPEECH_SCRIPT: JSON.stringify({ assets: { 'it-IT': 'installed' }, sessions: [[]], noVoiceProcessing: true }) }
  });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    // Said calmly in the view, where the first-run hint goes, for the whole conversation: no error toast over the captions.
    const note = hostOf(l.win).locator('.vv-hint.is-note');
    // What to do first, whole at an ordinary width and at 560 px; why, in its tip.
    await expect(note).toHaveText('Press M or click the voice to cut in', { timeout: 15000 });
    await expect(note).toHaveAttribute('data-tip', 'This microphone can’t hear you while the voice speaks');
    const whole = () => note.evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(await whole()).toBe(true);
    await expect.poll(() => l.tts.spoken.join(' | '), { timeout: 20000 }).toContain(GREETING);
    await expect(l.win.locator('.toast')).toHaveCount(0);
    await rested(l.win);
    await look(l.win, `${SHOTS}/half-duplex.png`);
    await fitsIn(hostOf(l.win), 560, 640);
    expect(await whole()).toBe(true);
    await look(hostOf(l.win), `${SHOTS}/half-duplex-560.png`);
    await hostOf(l.win).evaluate((el) => { el.style.cssText = ''; });
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'listening', { timeout: 15000 });
    l.tts.pcmMs = 20000;
    say(l, 'parla');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'speaking', { timeout: 20000 });
    say(l, 'sopra la voce');
    await expect.poll(() => lines(l.speechLog).filter((c) => c.t === 'feedDropped' && c.text === 'sopra la voce').length).toBe(1);
    expect(heardByBrain(l).join('\n')).not.toContain('sopra la voce');
    const stops = helperCommands(l).filter((t) => t === 'stopPlayback').length;
    await hostOf(l.win).press('m');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'muted', { timeout: 15000 });
    expect(helperCommands(l).filter((t) => t === 'stopPlayback').length).toBeGreaterThan(stops);
    // Never said: the conversation starts with the person, not with the microphone.
    expect(l.tts.spoken.filter((t) => t.includes('l’eco'))).toEqual([]);
  } finally { await stop(l); }
});

test('starting: the blob and its chip say it is getting ready, nothing like the blob that listens, until the microphone is open', async () => {
  // The language's load is held by the test: voice mode stays starting until it is let go.
  const l = await launch({ extra: { FAKE_SPEECH_SCRIPT: JSON.stringify({ assets: { 'it-IT': 'installed' }, sessions: [[]], prepareDelay: 'feed' }) } });
  try {
    await claudeSession(l.win, 'Alfa');
    await l.win.locator('.sb-voice').click();
    const blob = blobOf(l.win);
    await expect(blob).toHaveAttribute('data-blob-state', 'starting', { timeout: 15000 });
    await expect(l.win.locator('.vv-chip')).toHaveText('Getting ready…');
    await expect(l.win.locator('.vv-chip')).toHaveClass(/is-starting/);
    // Nothing invites the person to talk yet.
    await expect(l.win.locator('.vv-hint')).toHaveCount(0);
    await rested(l.win);
    await look(l.win, `${SHOTS}/starting.png`);
    appendFileSync(l.feed, `${JSON.stringify({ t: 'ready' })}\n`);
    await expect(blob).toHaveAttribute('data-blob-state', 'listening', { timeout: 15000 });
    await expect(l.win.locator('.vv-chip')).toHaveText('Claude · idle');
    await expect(l.win.locator('.vv-hint')).toHaveText('Ask where it’s at · Tell it what to do · Say “stop”');
    await rested(l.win);
    // Past the blob's 500 ms blend into its listening look.
    await look(l.win, `${SHOTS}/started.png`, { settle: 800 });
  } finally { await stop(l); }
});

test('the states in between: hearing while the person speaks, thinking until the voice answers', async () => {
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*rifletti', header: { intent: 'ask' }, speech: 'Allora.', delayMs: 4000 }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    mumble(l, 'controlla il bug dei crediti che non si rinnovano per i clienti europei');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'hearing', { timeout: 15000 });
    await expect(l.win.locator('.vv-cap.is-you .vv-cap-txt')).toContainText('controlla il bug dei crediti');
    await rested(l.win);
    await look(l.win, `${SHOTS}/hearing.png`);
    say(l, 'rifletti');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'thinking', { timeout: 15000 });
    await look(l.win, `${SHOTS}/thinking.png`);
  } finally { await stop(l); }
});

test('Reduce motion: the blob is still, and it moves again when motion is allowed (and the window is active)', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    const blob = blobOf(l.win);
    // Frames drawn so far, read after two animation frames of the page: a loop that runs has drawn at least one more by then.
    const frames = () => blob.evaluate((el) => new Promise<number>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(Number((el as HTMLElement).dataset.blobFrames))))));
    // The test window is never focused, so the page marks it inactive: a focused window is what the control needs.
    await l.win.evaluate(() => { document.documentElement.dataset.window = 'active'; });
    await expect(blob).toHaveAttribute('data-blob-still', 'no');
    const moving = await frames();
    expect(await frames()).toBeGreaterThan(moving);

    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ motion: 'reduced' }));
    await expect(blob).toHaveAttribute('data-blob-still', 'reduced');
    const still = await frames();
    expect(await frames()).toBe(still);

    // Inactive window under allowed motion: also still.
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ motion: 'system' }));
    await l.win.evaluate(() => { document.documentElement.dataset.window = 'inactive'; });
    await expect(blob).toHaveAttribute('data-blob-still', 'inactive');
    const idle = await frames();
    expect(await frames()).toBe(idle);

    // Active again: it moves again.
    await l.win.evaluate(() => { document.documentElement.dataset.window = 'active'; });
    await expect(blob).toHaveAttribute('data-blob-still', 'no');
    const again = await frames();
    expect(await frames()).toBeGreaterThan(again);

    // Muted: the blob blends into the muted look over half a second, then stands still (one still shape, no loop);
    // unmuted, it moves again.
    const blendMs = blob.evaluate((el) => new Promise<number>((done) => {
      let at = 0;
      new MutationObserver((_m, o) => {
        const d = (el as HTMLElement).dataset;
        if (!at && d.blobState === 'muted') at = performance.now();
        if (at && d.blobStill === 'muted') { o.disconnect(); done(performance.now() - at); }
      }).observe(el, { attributes: true });
    }));
    await hostOf(l.win).press('m');
    expect(await blendMs).toBeGreaterThanOrEqual(400);
    await expect(blob).toHaveAttribute('data-blob-state', 'muted');
    await expect(blob).toHaveAttribute('data-blob-still', 'muted');
    const muted = await frames();
    expect(await frames()).toBe(muted);
    await hostOf(l.win).press('m');
    await expect(blob).toHaveAttribute('data-blob-still', 'no');
    const unmuted = await frames();
    expect(await frames()).toBeGreaterThan(unmuted);
  } finally { await stop(l); }
});

test('a screen of another pixel density: the blob\'s drawing surface follows it', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    const canvas = hostOf(l.win).locator('.vv-canvas');
    const width = () => canvas.evaluate((el) => (el as HTMLCanvasElement).width);
    const css = await canvas.evaluate((el) => el.getBoundingClientRect().width);
    const dpr = await l.win.evaluate(() => window.devicePixelRatio);
    expect(Math.abs(await width() - css * dpr)).toBeLessThanOrEqual(2);
    // The window moves to a screen of twice the density: the same CSS size, twice the pixels.
    const cdp = await l.win.context().newCDPSession(l.win);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: dpr * 2, mobile: false });
    await expect.poll(width).toBeGreaterThanOrEqual(Math.round(css * dpr * 2) - 2);
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await expect.poll(width).toBeLessThanOrEqual(Math.round(css * dpr) + 2);
  } finally { await stop(l); }
});

test('the blob\'s colours follow the theme: Aurora → Ember, Docsy, Paper and Ink change what it draws with, and back', async () => {
  const l = await launch();
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    const blob = blobOf(l.win);
    const aurora = await blob.getAttribute('data-blob-palette');
    expect(aurora).toMatch(/violet=[0-9a-f]{6}/);
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ theme: 'ember' }));
    await expect.poll(() => blob.getAttribute('data-blob-palette')).not.toBe(aurora);
    const ember = await blob.getAttribute('data-blob-palette');
    await rested(l.win);
    await look(l.win, `${SHOTS}/ember.png`);
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ theme: 'docsy' }));
    await expect.poll(() => blob.getAttribute('data-blob-palette')).not.toBe(ember);
    const docsy = await blob.getAttribute('data-blob-palette');
    // The monochrome pair: Paper (light) and Ink (dark), each a blob of its own; muted on Paper it rests, faded, never
    // a dark smudge on the light ground.
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ theme: 'paper' }));
    await expect.poll(() => blob.getAttribute('data-blob-palette')).not.toBe(docsy);
    const paper = await blob.getAttribute('data-blob-palette');
    await rested(l.win);
    await look(l.win, `${SHOTS}/paper.png`);
    await hostOf(l.win).press('m');
    await expect(blob).toHaveAttribute('data-blob-state', 'muted');
    await rested(l.win);
    await look(l.win, `${SHOTS}/paper-muted.png`);
    await hostOf(l.win).press('m');
    await expect(blob).toHaveAttribute('data-blob-state', 'listening');
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ theme: 'ink' }));
    await expect.poll(() => blob.getAttribute('data-blob-palette')).not.toBe(paper);
    await rested(l.win);
    await look(l.win, `${SHOTS}/ink.png`);
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ theme: 'aurora' }));
    await expect.poll(() => blob.getAttribute('data-blob-palette')).toBe(aurora);
  } finally { await stop(l); }
});

/**
 * Whether the first words of the sentence the voice is saying are inside the caption's box (a sentence too long for it
 * shows from its start).
 */
const sayingShows = (host: Locator) => host.evaluate((el) => {
  const box = el.querySelector('.vv-cap.is-claude .vv-cap-txt');
  const first = box?.querySelector('.vv-now')?.firstChild;
  if (!box || !(first instanceof Text) || !first.length) return false;
  const range = document.createRange();
  range.setStart(first, 0);
  range.setEnd(first, Math.min(4, first.length));
  const r = range.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  return r.height > 0 && r.top >= b.top - 1 && r.bottom <= b.bottom + 1 && r.right <= b.right + 1;
});

const PARTS = ['.vv-blob', '.vv-chip', '.vv-cap', '.vv-need', '.vv-opt', '.vv-mute', '.vv-show', '.vv-hint'];
/** The view laid out in a pane of `width` × `height` (its host given that size): no overlap, wrap or clip. */
async function fitsIn(host: Locator, width: number, height: number) {
  await host.evaluate((el, [w, h]) => { Object.assign(el.style, { inset: 'auto', top: '0', left: '0', width: `${w}px`, height: `${h}px` }); }, [width, height]);
  await expect(host).toHaveCSS('width', `${width}px`);
  expect(await layoutProblems(host, PARTS)).toEqual(NO_PROBLEMS);
}

test('a narrow pane (320 px) and a short one (260 px): the view never overlaps, wraps or clips, in every state', async () => {
  const l = await launch({
    brain: [{ match: 'HEARD[\\s\\S]*racconta', header: { intent: 'ask' }, speech: 'Ho trovato la causa del problema nei crediti: il rinnovo confronta la scadenza nel fuso orario sbagliato per tutti i clienti europei, e sto scrivendo il fix con due test.' }]
  });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await greeted(l);
    l.tts.pcmMs = 20000;
    const host = hostOf(l.win);
    // Listening, with the first-run hint.
    await fitsIn(host, 320, 640);
    await look(host, `${SHOTS}/narrow-listening.png`);
    await fitsIn(host, 640, 260);
    await look(host, `${SHOTS}/short-listening.png`);
    // Hearing a long sentence, then the voice speaking a long one.
    mumble(l, 'controlla il bug dei crediti che non si rinnovano per i clienti europei e poi apri una pull request su main');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'hearing', { timeout: 15000 });
    await fitsIn(host, 320, 640);
    await fitsIn(host, 640, 260);
    say(l, 'racconta');
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'speaking', { timeout: 20000 });
    // The whole reply is in the caption (it is longer than the caption's room), and the sentence being said shows from its start.
    await expect(host.locator('.vv-cap.is-claude .vv-cap-txt')).toContainText('con due test.', { timeout: 20000 });
    // One sentence is one request, its commas included: a piece said alone would end as if the sentence did.
    expect(l.tts.spoken.filter((t) => t.startsWith('Ho trovato'))).toEqual(['Ho trovato la causa del problema nei crediti: il rinnovo confronta la scadenza nel fuso orario sbagliato per tutti i clienti europei, e sto scrivendo il fix con due test.']);
    await fitsIn(host, 320, 640);
    expect(await sayingShows(host)).toBe(true);
    await look(host, `${SHOTS}/narrow-speaking.png`);
    await fitsIn(host, 640, 260);
    expect(await sayingShows(host)).toBe(true);
    await look(host, `${SHOTS}/short-speaking.png`);
    // Muted.
    await host.locator('.vv-mute').click();
    await expect(blobOf(l.win)).toHaveAttribute('data-blob-state', 'muted');
    await fitsIn(host, 320, 640);
    await fitsIn(host, 640, 260);
    await fitsIn(host, 320, 260);
  } finally { await stop(l); }
});

/** Whether all of `el` is inside the voice's caption box (scrolled into view, not clipped by it). */
const inBox = (el: Locator) => el.evaluate((n) => {
  const box = n.closest('.vv-cap-txt')!.getBoundingClientRect();
  const r = n.getBoundingClientRect();
  return r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
});
const scrollTopOf = (el: Locator) => el.evaluate((n) => Math.round(n.scrollTop));

test('a long reply: all of it is in the caption, the sentence being said is marked and kept in view, and the person can scroll back', async () => {
  // A spoken reply is three sentences at most: in a small pane they still need more room than the caption has.
  const REPLY = [
    'Ho guardato il ramo di staging prima del merge di stasera e ci sono due cose da sapere, tutte e due sul rinnovo dei crediti per i clienti europei che hai toccato ieri pomeriggio insieme al resto del team.',
    'La prima è che il test dei crediti fallisce ancora per colpa del fuso orario sbagliato.',
    'La seconda è che la migrazione lascia vuote le righe vecchie della nuova colonna.'
  ];
  const l = await launch({ brain: [{ match: 'HEARD[\\s\\S]*racconta', header: { intent: 'ask' }, speech: REPLY.join(' ') }] });
  try {
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    await greeted(l);
    l.tts.pcmMs = 3000;
    const host = hostOf(l.win);
    await fitsIn(host, 320, 360);
    say(l, 'racconta');
    const box = host.locator('.vv-cap.is-claude .vv-cap-txt');
    const now = box.locator('.vv-now');
    await expect(now).toHaveText(REPLY[0]!, { timeout: 20000 });
    // What the brain wrote is there while the first sentence is said, what is still to come set apart: the caption grows
    // as the brain writes, ahead of the voice.
    await expect(box.locator('.vv-next')).toContainText(REPLY[1]!);
    expect(await inBox(now)).toBe(true);
    await expect(box).toHaveText(REPLY.join(' '));
    // Room for the reply: more lines than three, the blob smaller for it, nothing overlapping.
    expect((await box.boundingBox())!.height).toBeGreaterThan(5 * 1.4 * 15);
    expect(await layoutProblems(host, PARTS)).toEqual(NO_PROBLEMS);
    await look(host, `${SHOTS}/long-reply-start.png`, { settle: 300 });
    // The next sentence is marked, and the caption has scrolled to it.
    await expect(now).toHaveText(REPLY[1]!, { timeout: 20000 });
    await expect.poll(() => inBox(now)).toBe(true);
    expect(await scrollTopOf(box)).toBeGreaterThan(0);
    await expect(box.locator('.vv-said')).toHaveText(REPLY[0]!);
    await look(host, `${SHOTS}/long-reply-later.png`, { settle: 400 });
    // The person scrolls back to its start: it stays there while the voice goes on.
    const b = (await box.boundingBox())!;
    await l.win.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await l.win.mouse.wheel(0, -4000);
    await expect.poll(() => scrollTopOf(box)).toBe(0);
    await expect(now).toHaveText(REPLY[2]!, { timeout: 20000 });
    expect(await scrollTopOf(box)).toBe(0);
    // All of it heard: the reply reads whole, nothing marked.
    await expect(box.locator('.vv-now')).toHaveCount(0, { timeout: 20000 });
    await expect(box).toHaveText(REPLY.join(' '));
    await look(host, `${SHOTS}/long-reply-heard.png`, { settle: 300 });
    // A roomy pane: the same reply fits whole, with the blob at its full size.
    await fitsIn(host, 900, 760);
    expect(await box.evaluate((n) => n.scrollHeight <= n.clientHeight + 1)).toBe(true);
    expect((await host.locator('.vv-blob').boundingBox())!.height).toBeGreaterThan(200);
    await look(host, `${SHOTS}/long-reply-roomy.png`, { settle: 300 });
  } finally { await stop(l); }
});

test('a docked Ask panel keeps its side of the pane: the view covers the terminal\'s area only, with its controls in reach', async () => {
  const l = await launch();
  try {
    // A pane wide enough to dock the panel in (narrower, it opens as a sheet over the dimmed pane).
    await l.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]!.setSize(1700, 900); });
    await claudeSession(l.win, 'Alfa');
    await talk(l);
    const host = hostOf(l.win);
    await expect.poll(async () => (await host.boundingBox())!.width).toBeGreaterThan(900);
    const full = (await host.boundingBox())!;
    await l.win.locator('.session-bar .sb-ask').click();
    const panel = l.win.locator('.ask.is-dock');
    await expect(panel).toBeVisible();
    await rested(l.win);
    const ask = (await panel.boundingBox())!;
    await expect.poll(async () => (await host.boundingBox())!.width).toBeLessThan(full.width - ask.width + 1);
    const view = (await host.boundingBox())!;
    expect(view.x + view.width).toBeLessThanOrEqual(ask.x + 1);
    expect(view.x).toBeCloseTo(full.x, 0);
    // The controls are inside the view, so none is under the panel.
    for (const part of ['.vv-mute', '.vv-show', '.vv-blob']) {
      const b = (await host.locator(part).boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(ask.x + 1);
    }
    expect(await layoutProblems(host, PARTS)).toEqual(NO_PROBLEMS);
    await look(l.win, `${SHOTS}/ask-docked.png`);
  } finally { await stop(l); }
});

test('a narrow pane and a short one with a dialog open: the options stay in the view', async () => {
  const l = await launch({ extra: { ATELIER_FAKE_PERMISSION_KEYS: '1' } });
  try {
    await claudeSession(l.win, 'Alfa', 'Do you want to proceed?');
    await l.win.locator('.sb-voice').click();
    const host = hostOf(l.win);
    await expect(host.locator('.vv-opt')).toHaveCount(3, { timeout: 20000 });
    await fitsIn(host, 320, 640);
    await look(host, `${SHOTS}/narrow-needs.png`);
    await fitsIn(host, 640, 260);
    await look(host, `${SHOTS}/short-needs.png`);
  } finally { await stop(l); }
});
