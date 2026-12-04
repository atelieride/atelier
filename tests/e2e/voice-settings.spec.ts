import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { layoutProblems, NO_PROBLEMS, rested } from './layout';
import { look } from './shots';

// Voice mode's places outside the view, end to end: Settings › Voice (the write-only ElevenLabs key, the setup steps, the
// Mac's own voice, what leaves the Mac), the footer pill in a window that isn't showing the voice. The fakes are
// voice.spec.ts's: the fake speech helper, the fake brain, and a text-to-speech stand-in on a free loopback port that also
// lists two voices. Nothing reaches the microphone, ElevenLabs, the network or a real shortcut.

const SHOTS = 'test-results/voice-settings';
const KEY = 'sk_test_key_for_the_e2e_0123456789';
type Api = {
  settings: { set(p: object): Promise<unknown> };
  voice: { setKey(k: string): Promise<boolean>; status(): Promise<Record<string, unknown>>; view(): Promise<{ phase: string; muted: boolean }> };
};
type W = { atelier: Api };

interface Tts { url: string; spoken: string[]; rejected: boolean; voicesFail: boolean; voicesDelayMs: number; close(): Promise<void> }

/** The text-to-speech stand-in: voices of two languages, silence for speech, and a 401 on demand. */
async function ttsServer(): Promise<Tts> {
  const spoken: string[] = [];
  const tts: Tts = { url: '', spoken, rejected: false, voicesFail: false, voicesDelayMs: 0, close: () => new Promise((r) => { server.close(() => r()); server.closeAllConnections(); }) };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      if (tts.rejected) { res.writeHead(401, { 'content-type': 'application/json' }); res.end('{}'); return; }
      if (req.method === 'POST' && req.url?.includes('/text-to-speech/')) {
        spoken.push((JSON.parse(Buffer.concat(chunks).toString('utf8')) as { text: string }).text);
        res.writeHead(200, { 'content-type': 'audio/pcm', 'history-item-id': 'h1' });
        res.end(Buffer.alloc(14400));
      } else if (req.method === 'GET' && req.url === '/v1/voices' && tts.voicesFail) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end('{}');
      } else if (req.method === 'GET' && req.url === '/v1/voices') {
        // A slow account: the answer waits once for voicesDelayMs.
        const ms = tts.voicesDelayMs;
        tts.voicesDelayMs = 0;
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ voices: [
            { voice_id: 'v-adam', name: 'Adam', labels: { language: 'en' } },
            { voice_id: 'v-carla', name: 'Carla', labels: { language: 'it' } },
            { voice_id: 'v-violetta', name: 'Violetta', labels: { language: 'it' } },
            { voice_id: 'v-rossana', name: 'Rossana - Warm Italian Conversational', labels: { language: 'it' } }
          ] }));
        }, ms);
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

interface Launched { app: ElectronApplication; win: Page; home: string; tts: Tts; speechLog: string; urlLog: string; dialog: Locator }

/**
 * `speech: false`: no speech helper at all, as on a Mac that can't run voice mode. `statusFails`: the first read of the
 * setup that asks about the speech model fails.
 */
async function launch(o: { prefs?: Record<string, unknown>; key?: boolean; assets?: 'installed' | 'supported'; voices?: object[]; recent?: string[]; installDelayMs?: number; speech?: false; statusFails?: true } = {}): Promise<Launched> {
  const tmp = mkdtempSync(join(tmpdir(), 'atl-voice-set-'));
  const project = join(tmp, 'acme-billing');
  mkdirSync(project, { recursive: true });
  const speechLog = join(tmp, 'speech.log');
  const urlLog = join(tmp, 'urls.log');
  for (const f of [speechLog, urlLog, join(tmp, 'speech-feed.jsonl')]) writeFileSync(f, '');
  const tts = await ttsServer();
  const { env, home } = e2eEnv({
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_FAKE_CONVERSATION: '1',
    ATELIER_FAKE_UUID_SESSIONS: '1',
    ATELIER_FAKE_LINGER: '300',
    ATELIER_TEST_FAKE_MIC: resolve('tests/fixtures/dictation-it.wav'),
    ...(o.speech === false ? {} : { ATELIER_TEST_SPEECH_BIN: resolve('tests/fixtures/fake-speech.mjs') }),
    ATELIER_TEST_SYSTEM_LOCALE: 'it-IT',
    FAKE_SPEECH_SCRIPT: JSON.stringify({
      assets: { 'it-IT': o.assets ?? 'installed' }, sessions: [[]], installDelay: o.installDelayMs ?? 1500,
      voices: o.voices ?? [{ id: 'it.luca', name: 'Luca', lang: 'it-IT' }, { id: 'en.sam', name: 'Sam', lang: 'en-US' }, { id: 'it.alice', name: 'Alice', lang: 'it-IT' }]
    }),
    FAKE_SPEECH_FEED: join(tmp, 'speech-feed.jsonl'),
    FAKE_SPEECH_LOG: speechLog,
    FAKE_SPEECH_INSTALLED: join(tmp, 'speech-installed.txt'),
    ATELIER_TEST_VOICE_BRAIN_BIN: resolve('tests/fixtures/fake-voice-brain.mjs'),
    FAKE_BRAIN_SCRIPT: '[]',
    ATELIER_TEST_VOICE_TTS_URL: tts.url,
    ATELIER_TEST_VOICE_FAKE_SHORTCUT: '1',
    ATELIER_TEST_URL_LOG: urlLog,
    ...(o.statusFails ? { ATELIER_TEST_VOICE_STATUS_FAILS: '1' } : {})
  });
  writeFileSync(join(home, 'preferences.json'), JSON.stringify({ dictationEnabled: false, voiceEnabled: true, voiceLanguage: 'it', voiceSounds: false, ...o.prefs }));
  if (o.recent) writeFileSync(join(home, 'ui-state.json'), JSON.stringify({ openProjects: [], recent: o.recent, quitInfoShown: true }));
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const win = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 900));
  if (o.key) await win.evaluate((k) => (window as unknown as W).atelier.voice.setKey(k), KEY);
  return { app, win, home, tts, speechLog, urlLog, dialog: win.getByRole('dialog', { name: 'Settings' }) };
}

async function stop(l: Launched) {
  await l.app.close();
  await l.tts.close();
  try { process.kill((JSON.parse(readFileSync(join(l.home, 'atelierd.json'), 'utf8')) as { pid: number }).pid, 'SIGTERM'); } catch { /* already stopped */ }
}

async function openVoice(l: Launched) {
  await l.win.getByRole('button', { name: 'Settings' }).click();
  await l.dialog.getByRole('button', { name: 'Voice' }).click();
  await expect(l.dialog.locator('.set-head h2')).toHaveText('Voice');
}

/** An app menu item clicked for the front window (the native menu: a synthetic key press doesn't go through NSMenu). */
async function menu(app: ElectronApplication, label: string) {
  await app.evaluate(({ Menu, BrowserWindow }, l) => {
    const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const it of items) { if (it.label === l) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
      return undefined;
    };
    walk(Menu.getApplicationMenu()!.items)!.click(undefined, BrowserWindow.getAllWindows().find((b) => b.isFocusable())!);
  }, label);
}
/** A menu item's state as the native menu has it now. */
const menuItem = (app: ElectronApplication, label: string) => app.evaluate(({ Menu }, l) => {
  const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
    for (const it of items) { if (it.label === l) return it; const sub = it.submenu ? walk(it.submenu.items) : undefined; if (sub) return sub; }
    return undefined;
  };
  const it = walk(Menu.getApplicationMenu()!.items)!;
  return { visible: it.visible, enabled: it.enabled, checked: it.checked };
}, label);
const helperCommands = (l: Launched) => lines(l.speechLog).map((c) => c.t as string);

const step = (l: Launched, name: string) => l.dialog.locator('.dict-step', { hasText: name });
const lines = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x) as Record<string, unknown>);
const status = (win: Page) => win.evaluate(() => (window as unknown as W).atelier.voice.status());

async function claudeSession(win: Page, name: string) {
  await win.locator('.btn-new').click();
  await win.getByRole('menuitem', { name: 'Claude Session' }).click();
  await win.getByPlaceholder('Session name (optional)').fill(name);
  await win.keyboard.press('Enter');
  await expect(win.locator('.session-row', { hasText: name })).toHaveClass(/is-selected/, { timeout: 20000 });
  await expect(win.locator('.xterm-rows:visible')).toContainText('Try "fix the tests"', { timeout: 20000 });
}

test('the key is write-only: saved, never shown again, Remove; voice:status gives only a boolean', async () => {
  const l = await launch();
  try {
    await openVoice(l);
    // No key yet: the field is there, the note says what happens meanwhile, the step says it too.
    const field = l.dialog.getByLabel('API key');
    await expect(field).toHaveAttribute('type', 'password');
    await expect(l.dialog.getByRole('note').filter({ hasText: 'No key is saved' })).toContainText('This Mac’s voice is used until you save one');
    await expect(step(l, 'Voice')).toContainText('No key · This Mac’s voice is used');
    await expect(l.dialog.getByRole('button', { name: 'Save' })).toBeDisabled();

    await field.fill(KEY);
    await l.dialog.getByRole('button', { name: 'Save' }).click();
    // Saved: no field at all, never the key, and the field empties (a new one is empty too).
    await expect(l.dialog.getByText('Saved in your keychain')).toBeVisible();
    await expect(field).toHaveCount(0);
    await expect(step(l, 'Voice')).toContainText('ElevenLabs key saved');
    const page = await l.win.evaluate(() => document.body.innerText + [...document.querySelectorAll('input')].map((i) => i.value).join(' '));
    expect(page).not.toContain(KEY);
    const st = await status(l.win);
    expect(st.key).toBe(true);
    expect(JSON.stringify(st)).not.toContain(KEY);
    expect(JSON.stringify(st)).not.toContain('sk_');
    expect(readFileSync(join(l.home, 'preferences.json'), 'utf8')).not.toContain('sk_');

    // The account's voices come in: Rossana is the default, and the choice is saved.
    const picker = l.dialog.getByRole('combobox', { name: 'Voice' });
    await expect(picker).toHaveValue('v-rossana');
    await expect.poll(() => JSON.parse(readFileSync(join(l.home, 'preferences.json'), 'utf8')).voiceElevenVoice).toBe('v-rossana');
    // The language's own voices first, then the others.
    expect(await picker.evaluate((el) => [...(el as HTMLSelectElement).querySelectorAll('option')].map((o) => o.textContent))).toEqual(['Carla', 'Rossana - Warm Italian Conversational', 'Violetta', 'Adam']);

    // Replace opens an empty field; Cancel puts the saved line back.
    await l.dialog.getByRole('button', { name: 'Replace' }).click();
    await expect(l.dialog.getByLabel('API key')).toHaveValue('');
    await expect(l.dialog.getByLabel('API key')).toBeFocused();
    await l.dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(l.dialog.getByText('Saved in your keychain')).toBeVisible();

    await l.dialog.getByRole('button', { name: 'Remove' }).click();
    await expect(l.dialog.getByLabel('API key')).toBeVisible();
    await expect(step(l, 'Voice')).toContainText('No key');
    expect((await status(l.win)).key).toBe(false);
  } finally { await stop(l); }
});

test('a key ElevenLabs refuses is flagged, and a new key clears the flag; neither shows the voices as failed', async () => {
  const l = await launch({ key: true });
  try {
    // Whether "Couldn't list the voices." was ever drawn, however briefly.
    await l.win.evaluate(() => {
      const w = window as unknown as { voicesFailedSeen?: boolean };
      w.voicesFailedSeen = false;
      new MutationObserver(() => { if (document.body.textContent?.includes('Couldn’t list the voices.')) w.voicesFailedSeen = true; })
        .observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const failedSeen = () => l.win.evaluate(() => (window as unknown as { voicesFailedSeen?: boolean }).voicesFailedSeen);
    l.tts.rejected = true;
    await openVoice(l);
    await expect(step(l, 'Voice')).toContainText('ElevenLabs refused the key', { timeout: 15000 });
    await expect(l.dialog.getByRole('note').filter({ hasText: 'refused this key' })).toBeVisible();
    expect((await status(l.win)).keyRejected).toBe(true);
    l.tts.rejected = false;
    await l.dialog.getByRole('button', { name: 'Replace' }).click();
    await l.dialog.getByLabel('API key').fill('sk_another_key_for_the_e2e_9876543210');
    expect(await failedSeen()).toBe(false);
    // The new key's voices take a moment: meanwhile they load, nothing failed.
    l.tts.voicesDelayMs = 1500;
    await l.dialog.getByRole('button', { name: 'Save' }).click();
    await expect(step(l, 'Voice')).toContainText('ElevenLabs key saved');
    expect((await status(l.win)).keyRejected).toBe(false);
    await expect(l.dialog.locator('.voice-pick').getByRole('status').filter({ hasText: 'Loading voices…' })).toBeVisible();
    await expect(l.dialog.getByRole('combobox', { name: 'Voice' })).toHaveValue('v-rossana', { timeout: 15000 });
    expect(await failedSeen()).toBe(false);
  } finally { await stop(l); }
});

test('the setup steps lead to a Talk button: the speech model installs, the key is saved, the button talks', async () => {
  const l = await launch({ assets: 'supported' });
  try {
    await claudeSession(l.win, 'Alfa');
    // Model missing: the button opens Settings › Voice, where the missing step is, instead of failing silently.
    await l.win.locator('.sb-voice').click();
    await expect(l.dialog.locator('.set-head h2')).toHaveText('Voice');
    await expect(step(l, 'Speech model')).toContainText('Not installed');
    await expect(l.win.locator('.voice-host')).toHaveCount(0);
    await expect(l.win.locator('.toast')).toHaveCount(0);

    await expect(step(l, 'macOS 26')).toContainText('This Mac can use Apple’s live recognizer');
    await expect(step(l, 'Microphone')).toContainText('Granted');
    await expect(step(l, 'Speech model')).toContainText('Not installed');
    await step(l, 'Speech model').getByRole('button', { name: 'Install' }).click();
    await expect(step(l, 'Speech model')).toContainText('Installing… 50%');
    await expect(step(l, 'Speech model')).toContainText('Italian · on this Mac', { timeout: 10000 });
    await expect(step(l, 'Speech model').getByRole('button')).toHaveCount(0);

    await l.dialog.getByLabel('API key').fill(KEY);
    await l.dialog.getByRole('button', { name: 'Save' }).click();
    await expect(step(l, 'Voice')).toContainText('ElevenLabs key saved');
    await look(l.win, `${SHOTS}/steps-done.png`);
    await l.dialog.getByRole('button', { name: 'Close' }).click();
    await expect(l.dialog).toHaveCount(0);

    await l.win.locator('.sb-voice').click();
    await expect(l.win.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    await expect(l.win.locator('.sb-voice')).toHaveAttribute('aria-pressed', 'true');
  } finally { await stop(l); }
});

test('This Mac\'s voice works without a key: its own voices of the language, a sample through the Mac, never ElevenLabs', async () => {
  const l = await launch({ prefs: { voiceProvider: 'system', voiceSystemVoice: 'it.gone' } });
  try {
    await openVoice(l);
    // No key field with This Mac chosen; its picker lists the Mac's voices of the language only.
    await expect(l.dialog.getByLabel('API key')).toHaveCount(0);
    await expect(step(l, 'Voice')).toContainText('This Mac’s voice');
    const picker = l.dialog.getByRole('combobox', { name: 'Voice' });
    // A saved voice that is no longer installed stays shown, disabled, until another is chosen.
    await expect(picker.locator('option')).toHaveText(['The language’s default', 'Saved voice (not installed)', 'Alice', 'Luca']);
    await expect(picker).toHaveValue('it.gone');
    await expect(picker.locator('option[value="it.gone"]')).toBeDisabled();
    // A click opens its list: the sheet cancels a mouse-down only off its controls, and a select is one.
    const opens = await picker.evaluate((el) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 })));
    expect(opens).toBe(true);
    await picker.selectOption('it.alice');
    await expect(picker.locator('option')).toHaveText(['The language’s default', 'Alice', 'Luca']);
    await expect.poll(() => JSON.parse(readFileSync(join(l.home, 'preferences.json'), 'utf8')).voiceSystemVoice).toBe('it.alice');
    await l.dialog.getByRole('button', { name: 'Test' }).click();
    await expect.poll(() => lines(l.speechLog).filter((c) => c.t === 'say').map((c) => c.voice)).toEqual(['it.alice']);

    // ElevenLabs chosen with no key: the same sample, the Mac's voice (the language's default), still no request.
    await l.dialog.getByRole('radio', { name: 'ElevenLabs' }).click();
    await expect(l.dialog.getByRole('note').filter({ hasText: 'No key is saved' })).toBeVisible();
    await l.dialog.getByRole('button', { name: 'Test' }).click();
    await expect.poll(() => lines(l.speechLog).filter((c) => c.t === 'say').map((c) => c.voice)).toEqual(['it.alice', 'it.alice']);
    expect(l.tts.spoken).toEqual([]);
  } finally { await stop(l); }
});

test('the privacy text is always there, with a link that opens in the browser', async () => {
  // Voice off: the section still says what leaves the Mac.
  const l = await launch({ prefs: { voiceEnabled: false } });
  try {
    await openVoice(l);
    await expect(l.dialog.getByRole('switch', { name: 'Voice mode' })).toHaveAttribute('aria-checked', 'false');
    const leaves = l.dialog.getByRole('note', { name: 'What leaves your Mac' });
    await expect(leaves).toContainText('Your voice never does');
    await expect(leaves).toContainText('Only the sentences the voice says go to ElevenLabs, and Atelier deletes each from your ElevenLabs history right after');
    await expect(leaves).toContainText('Improve the models for everyone');
    await expect(l.dialog.locator('.dict-step')).toHaveCount(0);
    // On: still there, with the steps above it.
    await l.dialog.getByRole('switch', { name: 'Voice mode' }).click();
    await expect(step(l, 'Microphone')).toBeVisible();
    await expect(leaves).toBeVisible();
    await leaves.getByRole('button', { name: 'Open ElevenLabs settings' }).click();
    await expect.poll(() => readFileSync(l.urlLog, 'utf8')).toContain('https://elevenlabs.io/app/settings');
  } finally { await stop(l); }
});

test('the footer pill in another window: Show focuses the session\'s window, mute and Stop work, and the window with the view has none', async () => {
  const otherProject = mkdtempSync(join(tmpdir(), 'atl-prj-other-'));
  const l = await launch({ key: true, recent: [otherProject] });
  try {
    await claudeSession(l.win, 'Alfa');
    await claudeSession(l.win, 'Beta');
    await l.win.locator('.session-row', { hasText: 'Alfa' }).click();
    await expect(l.win.locator('.session-row', { hasText: 'Alfa' })).toHaveClass(/is-selected/);
    await l.win.locator('.sb-voice').click();
    await expect(l.win.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    // This window shows the voice view: no pill in its footer, also in a split with the view in a visible pane.
    await expect(l.win.locator('.foot-voice')).toHaveCount(0);
    await menu(l.app, 'Split Right');
    await expect(l.win.locator('.voice-host')).toHaveCount(1);
    await rested(l.win);
    await expect(l.win.locator('.foot-voice')).toHaveCount(0);
    await menu(l.app, 'Unsplit');
    await expect(l.win.locator('.voice-host')).toHaveCount(1);
    await expect(l.win.locator('.foot-voice')).toHaveCount(0);

    // A window of another project: the pill says who it talks to.
    const [welcome] = await Promise.all([l.app.waitForEvent('window'), l.app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.getMenuItemById('new-window')!.click())]);
    const [other] = await Promise.all([l.app.waitForEvent('window'), welcome.getByRole('button', { name: new RegExp(basename(otherProject)) }).click()]);
    const pill = other.locator('.foot-voice');
    await expect(pill).toBeVisible({ timeout: 15000 });
    await expect(pill).toContainText('Talking · Alfa');
    await look(other, `${SHOTS}/pill.png`);
    // The mute toggle's hit area reaches 24 px around its small glyph.
    const mute = pill.getByRole('button', { name: 'Mute' });
    const box = (await mute.boundingBox())!;
    expect(await mute.evaluate((el, b) => [b.x - 3, b.x + b.width + 3].every((x) => document.elementFromPoint(x, b.y + b.height / 2) === el), box)).toBe(true);

    // Mute from the pill: the microphone closes everywhere, and the pill says so.
    await pill.getByRole('button', { name: 'Mute' }).click();
    await expect(pill).toContainText('Muted · Alfa');
    // One mic-off glyph: the toggle's, not the pill's own.
    await expect(pill.locator('svg')).toHaveCount(2);
    await expect(pill.getByRole('button', { name: 'Unmute' }).locator('svg')).toHaveCount(1);
    await expect.poll(async () => (await l.win.evaluate(() => (window as unknown as W).atelier.voice.view())).muted).toBe(true);
    await look(other, `${SHOTS}/pill-muted.png`);
    await pill.getByRole('button', { name: 'Unmute' }).click();
    await expect(pill).toContainText('Talking · Alfa');

    // Show: the session's own window brings it to the front (another session was in front there).
    await l.win.locator('.session-row', { hasText: 'Beta' }).click();
    await expect(l.win.locator('.session-row', { hasText: 'Beta' })).toHaveClass(/is-selected/);
    await expect(l.win.locator('.foot-voice')).toHaveCount(1);
    await pill.getByRole('button', { name: 'Show' }).click();
    await expect(l.win.locator('.session-row', { hasText: 'Alfa' })).toHaveClass(/is-selected/, { timeout: 10000 });
    await expect(l.win.locator('.foot-voice')).toHaveCount(0);

    // Stop: voice ends, the view and the pill go.
    await pill.getByRole('button', { name: 'Stop' }).click();
    await expect(pill).toHaveCount(0);
    await expect(l.win.locator('.voice-host')).toHaveCount(0);
    expect((await l.win.evaluate(() => (window as unknown as W).atelier.voice.view())).phase).toBe('off');
  } finally { await stop(l); }
});

test('Talk to Session starts voice in the focused Claude session; Mute Microphone and Stop Talking follow it, the menu checkbox too', async () => {
  const l = await launch({ key: true });
  try {
    await claudeSession(l.win, 'Alfa');
    // Voice on and able: the three items are in View, Stop and Mute wait for a conversation.
    expect(await menuItem(l.app, 'Talk to Session')).toMatchObject({ visible: true, enabled: true });
    expect(await menuItem(l.app, 'Stop Talking')).toMatchObject({ visible: true, enabled: false });
    expect(await menuItem(l.app, 'Mute Microphone')).toMatchObject({ visible: true, enabled: false, checked: false });

    await menu(l.app, 'Talk to Session');
    await expect(l.win.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    await expect.poll(() => menuItem(l.app, 'Stop Talking').then((i) => i.enabled)).toBe(true);

    await menu(l.app, 'Mute Microphone');
    await expect.poll(() => helperCommands(l)).toContain('mute');
    await expect.poll(() => menuItem(l.app, 'Mute Microphone').then((i) => i.checked)).toBe(true);
    await expect(l.win.locator('.voice-host .vv-mute')).toHaveAttribute('aria-pressed', 'true');
    await menu(l.app, 'Mute Microphone');
    await expect.poll(() => helperCommands(l)).toContain('unmute');
    await expect.poll(() => menuItem(l.app, 'Mute Microphone').then((i) => i.checked)).toBe(false);

    await menu(l.app, 'Stop Talking');
    await expect(l.win.locator('.voice-host')).toHaveCount(0);
    expect((await l.win.evaluate(() => (window as unknown as W).atelier.voice.view())).phase).toBe('off');
    await expect.poll(() => menuItem(l.app, 'Stop Talking').then((i) => i.enabled)).toBe(false);
    // Talk to Session again while it is on this session ends it (the same toggle as the session bar's button).
    await menu(l.app, 'Talk to Session');
    await expect(l.win.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    await menu(l.app, 'Talk to Session');
    await expect(l.win.locator('.voice-host')).toHaveCount(0);
  } finally { await stop(l); }
});

test('the palette: Talk to this session starts voice; while live it offers Stop talking and Mute microphone', async () => {
  const l = await launch({ key: true });
  try {
    await claudeSession(l.win, 'Alfa');
    const entry = (name: string) => l.win.locator('.palette .palette-item', { hasText: name });
    const openPalette = async (query: string) => {
      await l.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send('ev:command', 'open-palette'));
      await l.win.locator('.palette-input').fill(query);
    };
    await openPalette('talk');
    await expect(entry('Talk to this session').locator('.palette-hint')).toContainText('Alfa');
    await expect(entry('Stop talking')).toHaveCount(0);
    await l.win.keyboard.press('Enter');
    await expect(l.win.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    // Live on this session: Stop is offered, and no Talk that would stop it.
    await openPalette('talk');
    await expect(entry('Stop talking')).toHaveCount(1);
    await expect(entry('Talk to this session')).toHaveCount(0);
    await l.win.keyboard.press('Escape');

    await openPalette('microphone');
    await expect(entry('Mute microphone')).toHaveCount(1);
    await l.win.keyboard.press('Enter');
    await expect.poll(() => helperCommands(l)).toContain('mute');
    await openPalette('microphone');
    await expect(entry('Unmute microphone')).toHaveCount(1);
    await l.win.keyboard.press('Escape');
    await openPalette('stop talking');
    await entry('Stop talking').click();
    await expect(l.win.locator('.voice-host')).toHaveCount(0);
  } finally { await stop(l); }
});

const PARTS = ['.dict-step', '.dict-step-title', '.dict-step-status', '.set-row', '.set-hint', '.set-label', '.set-text', '.set-control', '.sb-btn', '.dict-progress', '.set-seg', '.set-seg-opt', '.switch',
  '.voice-key', '.voice-key-saved', '.voice-pick', '.voice-select', '.voice-note', '.voice-pick-note', '.voice-leaves', '.voice-link', '.set-text-input'];

test('Settings › Voice at 560 px: no overlap, wrap or clip, mid-install, with a key, without one, and with This Mac', async () => {
  // The model installs for a long while: the installing state is on screen.
  const l = await launch({ key: true, assets: 'supported', installDelayMs: 600000 });
  try {
    await l.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]!; w.setMinimumSize(400, 600); w.setSize(608, 900); });
    await openVoice(l);
    await expect.poll(() => l.dialog.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(560);
    const body = l.dialog.locator('.set-body');
    await step(l, 'Speech model').getByRole('button', { name: 'Install' }).click();
    await expect(step(l, 'Speech model')).toContainText('Installing… 50%');
    await expect(step(l, 'Speech model').locator('.dict-progress')).toBeVisible();
    await rested(l.win);
    expect(await layoutProblems(body, PARTS)).toEqual(NO_PROBLEMS);
    await look(l.win, `${SHOTS}/narrow-installing.png`);
    await expect(l.dialog.getByRole('combobox', { name: 'Voice' })).toHaveValue('v-rossana');
    const settle = async () => { await rested(l.win); await body.evaluate((el) => el.querySelectorAll('*').forEach((c) => { c.scrollTop = 0; })); };
    await settle();
    expect(await layoutProblems(body, PARTS)).toEqual(NO_PROBLEMS);
    // Three models side by side, Multilingual by default: Flash's speech was found hurried, and Multilingual costs only
    // about 50 ms more before the first word.
    const models = l.dialog.getByRole('radiogroup', { name: 'Model' });
    await expect(models.getByRole('radio')).toHaveText(['Flash', 'Multilingual', 'v4']);
    await expect(models.getByRole('radio', { name: 'Multilingual' })).toHaveAttribute('aria-checked', 'true');
    // What they cost, as the service bills them: Multilingual and v4 alike, twice Flash.
    await expect(l.dialog.getByText(/^Multilingual and v4 sound more natural than Flash/)).toHaveText('Multilingual and v4 sound more natural than Flash and use twice its credits. v4 is the most expressive, about 0.5 s slower to start.');
    await look(l.win, `${SHOTS}/narrow-key.png`);
    await models.scrollIntoViewIfNeeded();
    expect(await layoutProblems(body, PARTS)).toEqual(NO_PROBLEMS);
    await look(l.win, `${SHOTS}/narrow-model.png`);

    // The rest of the page, scrolled into view.
    await l.dialog.getByRole('note', { name: 'What leaves your Mac' }).scrollIntoViewIfNeeded();
    expect(await layoutProblems(body, PARTS)).toEqual(NO_PROBLEMS);
    await look(l.win, `${SHOTS}/narrow-leaves.png`);

    // No key: the field and the note.
    await l.dialog.getByRole('button', { name: 'Remove' }).click();
    await expect(l.dialog.getByLabel('API key')).toBeVisible();
    await l.dialog.getByLabel('API key').scrollIntoViewIfNeeded();
    await rested(l.win);
    expect(await layoutProblems(body, PARTS)).toEqual(NO_PROBLEMS);
    await look(l.win, `${SHOTS}/narrow-nokey.png`);

    // This Mac.
    await l.dialog.getByRole('radio', { name: 'This Mac' }).click();
    await expect(l.dialog.getByRole('combobox', { name: 'Voice' }).locator('option')).toHaveCount(3);
    await rested(l.win);
    expect(await layoutProblems(body, PARTS)).toEqual(NO_PROBLEMS);
    await look(l.win, `${SHOTS}/narrow-mac.png`);

  } finally { await stop(l); }
});

test('a Mac that can\'t run voice mode: no Talk button, no menu item, and Settings › Voice says why in one line', async () => {
  const l = await launch({ speech: false });
  try {
    await claudeSession(l.win, 'Alfa');
    await expect(l.win.locator('.session-bar .sb-model')).toBeVisible();
    await expect(l.win.locator('.sb-voice')).toHaveCount(0);
    expect(await menuItem(l.app, 'Talk to Session')).toMatchObject({ visible: false });
    await openVoice(l);
    const why = l.dialog.locator('.set-body').getByRole('note');
    await expect(why).toHaveText(/needs macOS 26 or later|speech helper is missing/);
    await expect(l.dialog.getByRole('switch', { name: 'Voice mode' })).toHaveCount(0);
    await expect(l.dialog.locator('.dict-step')).toHaveCount(0);
    await rested(l.win);
    await look(l.win, `${SHOTS}/unsupported.png`);
  } finally { await stop(l); }
});

test('a setup that can\'t be read says so with Retry, and Retry reads it; Talk was there all along', async () => {
  const l = await launch({ statusFails: true });
  try {
    await claudeSession(l.win, 'Alfa');
    // What this Mac can do at all is read without the speech model: a read that fails there can't hide Talk.
    await expect(l.win.locator('.sb-voice')).toBeVisible();
    await openVoice(l);
    const note = l.dialog.locator('.set-body').getByRole('note').filter({ hasText: 'Couldn’t read voice mode’s setup.' });
    await expect(note).toBeVisible({ timeout: 15000 });
    await expect(l.dialog.locator('.dict-step')).toHaveCount(0);
    await rested(l.win);
    await look(l.win, `${SHOTS}/setup-failed.png`);
    await note.getByRole('button', { name: 'Retry' }).click();
    await expect(step(l, 'Speech model')).toContainText('on this Mac', { timeout: 15000 });
    await expect(note).toHaveCount(0);
  } finally { await stop(l); }
});

test('switching the provider to ElevenLabs keeps the ElevenLabs voice chosen before', async () => {
  const l = await launch({ key: true, prefs: { voiceProvider: 'system', voiceElevenVoice: 'v-carla' } });
  try {
    await openVoice(l);
    const picker = l.dialog.getByRole('combobox', { name: 'Voice' });
    await expect(picker.locator('option')).toHaveText(['The language’s default', 'Alice', 'Luca']);
    await l.dialog.getByRole('radio', { name: 'ElevenLabs' }).click();
    await expect(picker.locator('option')).toHaveText(['Carla', 'Rossana - Warm Italian Conversational', 'Violetta', 'Adam']);
    await expect(picker).toHaveValue('v-carla');
    // Nothing else was saved on the way (a Mac voice, then the default).
    await l.dialog.getByRole('radio', { name: 'This Mac' }).click();
    await l.dialog.getByRole('radio', { name: 'ElevenLabs' }).click();
    await expect(picker).toHaveValue('v-carla');
    expect(JSON.parse(readFileSync(join(l.home, 'preferences.json'), 'utf8')).voiceElevenVoice).toBe('v-carla');
  } finally { await stop(l); }
});

test('the voices: loading, a list that fails says so with Retry, and Test waits for the conversation to end', async () => {
  const l = await launch({ key: true });
  try {
    l.tts.voicesFail = true;
    await openVoice(l);
    const pick = l.dialog.locator('.voice-pick');
    await expect(pick.getByRole('status').filter({ hasText: 'Couldn’t list the voices.' })).toBeVisible({ timeout: 15000 });
    await expect(l.dialog.getByRole('combobox', { name: 'Voice' })).toHaveCount(0);
    await pick.scrollIntoViewIfNeeded();
    await rested(l.win);
    await look(l.win, `${SHOTS}/voices-failed.png`);
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ theme: 'paper' }));
    await expect(l.win.locator('html')).toHaveAttribute('data-theme', 'paper');
    await look(l.win, `${SHOTS}/voices-failed-paper.png`, { settle: 300 });
    await l.win.evaluate(() => (window as unknown as W).atelier.settings.set({ theme: 'aurora' }));
    l.tts.voicesFail = false;
    l.tts.voicesDelayMs = 1500;
    await pick.getByRole('button', { name: 'Retry' }).click();
    await expect(pick.getByRole('status').filter({ hasText: 'Loading voices…' })).toBeVisible();
    await expect(l.dialog.getByRole('combobox', { name: 'Voice' })).toHaveValue('v-rossana');
    await expect(pick.getByText('Couldn’t list the voices.')).toHaveCount(0);
    await l.dialog.getByRole('button', { name: 'Close' }).click();

    // A conversation on: Test is off, and says why.
    await claudeSession(l.win, 'Alfa');
    await l.win.locator('.sb-voice').click();
    await expect(l.win.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    await openVoice(l);
    await expect(l.dialog.getByRole('button', { name: 'Test' })).toBeDisabled();
    await expect(pick).toContainText('Stop the conversation to test the voice.');
    await expect(pick).not.toContainText('Could not play the sample.');
    await pick.scrollIntoViewIfNeeded();
    await rested(l.win);
    await look(l.win, `${SHOTS}/test-while-live.png`);
  } finally { await stop(l); }
});

test('the mute shortcut can be off: Settings › Keyboard says so, and the view names only its own M', async () => {
  const l = await launch({ key: true });
  try {
    await openVoice(l);
    await l.dialog.getByRole('radio', { name: 'Off' }).click();
    const offHint = l.dialog.getByText('No shortcut in other apps: M still mutes in the voice view.');
    await expect(offHint).toBeVisible();
    await offHint.scrollIntoViewIfNeeded();
    await rested(l.win);
    await look(l.win, `${SHOTS}/mute-off.png`);
    await l.dialog.getByRole('button', { name: 'Keyboard' }).click();
    const row = l.dialog.locator('.kb-row', { hasText: 'Mute or unmute the microphone while talking' });
    await expect(row.locator('kbd')).toHaveText('Off');
    await expect(row).toContainText('no shortcut in other apps');
    await row.scrollIntoViewIfNeeded();
    await look(l.win, `${SHOTS}/keyboard-mute-off.png`);
    await l.dialog.getByRole('button', { name: 'Close' }).click();

    await claudeSession(l.win, 'Alfa');
    await l.win.locator('.sb-voice').click();
    const mute = l.win.locator('.voice-host .vv-mute');
    await expect(mute.locator('kbd')).toHaveText('M', { timeout: 20000 });
    await expect(mute).toHaveAttribute('data-tip', /M here$/);
  } finally { await stop(l); }
});
