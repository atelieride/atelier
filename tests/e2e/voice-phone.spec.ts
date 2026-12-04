import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { e2eEnv } from './env';
import { pairPhone, settingsSet, stopDaemon } from './iphone-fixture';
import { rested } from './layout';
import { look } from './shots';
import { startTestRelay } from '../support/test-relay';
import { FakePhone, type Msg } from '../support/fake-phone';

// Voice mode with a paired phone as its ears and mouth, end to end: a fake phone (tests/support/fake-phone.ts) over the
// test relay takes the voice from the Mac's own voice view, hears and speaks for it, drops and comes back, and ends it.
// The phone answers the speech commands as the iPhone app does; the Mac's side has the fake speech helper (so this Mac
// counts as able), the fake brain and the system voice, so nothing goes to a text-to-speech service.

const SHOTS = 'test-results/voice-phone';
type Api = { voice: { view(): Promise<{ phase: string; claude: string; device?: { name: string }; paused?: true }> } };
type W = { atelier: Api };

/**
 * The phone's ears and mouth, as the app answers the computer's speech commands: the language is ready, the microphone
 * listens, everything played is heard at once. `heard` keeps the sentences it was asked to say.
 */
function answerSpeech(phone: FakePhone): { heard: string[]; off: () => void } {
  const heard: string[] = [];
  const reply = (e: object) => phone.send({ t: 'speech', e });
  const off = phone.onMessage((m: Msg) => {
    if (m.t !== 'speech') return;
    const c = m.c as { t: string; locale?: string; id?: string; text?: string };
    if (c.t === 'prepare') reply({ t: 'ready', locale: c.locale });
    else if (c.t === 'start') reply({ t: 'listening' });
    else if (c.t === 'say') { heard.push(c.text ?? ''); reply({ t: 'playing', id: c.id }); reply({ t: 'played', id: c.id }); }
    else if (c.t === 'playEnd') reply({ t: 'played', id: c.id });
    else if (c.t === 'mute') reply({ t: 'muted', muted: true, by: 'app' });
    else if (c.t === 'unmute') reply({ t: 'muted', muted: false, by: 'app' });
  });
  return { heard, off };
}

const viewOf = (win: Page) => win.evaluate(() => (window as unknown as W).atelier.voice.view());
const phoneChip = (win: Page) => win.locator('.voice-host .vv-device');

test('a paired phone takes the voice from the Mac, hears and speaks for it, comes back after a drop, and ends it', async () => {
  const relay = await startTestRelay();
  const tmp = mkdtempSync(join(tmpdir(), 'atl-voice-phone-'));
  const project = join(tmp, 'acme-billing');
  mkdirSync(project, { recursive: true });
  const feed = join(tmp, 'speech-feed.jsonl');
  writeFileSync(feed, '');
  const { env, home } = e2eEnv({
    ATELIER_TEST_RELAY_URL: relay.url,
    ATELIER_CLAUDE_BIN: resolve('tests/e2e/fake-claude.pl'),
    ATELIER_FAKE_CONVERSATION: '1',
    ATELIER_FAKE_UUID_SESSIONS: '1',
    ATELIER_TEST_FAKE_MIC: resolve('tests/fixtures/dictation-it.wav'),
    ATELIER_TEST_SPEECH_BIN: resolve('tests/fixtures/fake-speech.mjs'),
    ATELIER_TEST_SYSTEM_LOCALE: 'it-IT',
    FAKE_SPEECH_SCRIPT: JSON.stringify({ assets: { 'it-IT': 'installed' }, sessions: [[]] }),
    FAKE_SPEECH_FEED: feed,
    ATELIER_TEST_VOICE_BRAIN_BIN: resolve('tests/fixtures/fake-voice-brain.mjs'),
    FAKE_BRAIN_SCRIPT: JSON.stringify([{ match: 'HEARD[\\s\\S]*come va', header: { intent: 'ask' }, speech: 'Tutto bene, sto aspettando.' }]),
    ATELIER_TEST_VOICE_FAKE_SHORTCUT: '1'
  });
  writeFileSync(join(home, 'preferences.json'), JSON.stringify({ dictationEnabled: false, voiceEnabled: true, voiceLanguage: 'it', voiceSounds: false, voiceProvider: 'system' }));
  const app = await electron.launch({ args: ['out/main/index.js', `--project=${project}`], env });
  const phone = new FakePhone({ relay: relay.url });
  try {
    const win = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800));
    await win.locator('.btn-new').click();
    await win.getByRole('menuitem', { name: 'Claude Session' }).click();
    await win.getByPlaceholder('Session name (optional)').fill('Alfa');
    await win.keyboard.press('Enter');
    const row = win.locator('.session-row', { hasText: 'Alfa' });
    await expect(row).toHaveClass(/is-selected/, { timeout: 20000 });
    await expect(win.locator('.xterm-rows:visible')).toContainText('Try "fix the tests"', { timeout: 20000 });
    const id = (await win.locator('[data-term-row].is-selected').getAttribute('data-term-row'))!;

    await pairPhone(app, win, phone);
    // This Mac can do voice and it is on: the phone may offer it.
    await phone.state((s) => (s.features as { voice?: boolean }).voice === true);
    const speech = answerSpeech(phone);

    // Voice on the Mac first, from the session bar.
    await win.locator('.sb-voice').click();
    await expect(win.locator('.voice-host .vv-blob')).toHaveAttribute('data-blob-state', 'listening', { timeout: 20000 });
    await expect(phoneChip(win)).toHaveCount(0);

    // The phone takes it: the Mac's view stays on the session and says where the voice is now.
    expect(await phone.request({ t: 'voiceStart', id }, 20000)).toMatchObject({ t: 'ok' });
    await expect(phoneChip(win)).toHaveText('On Test iPhone', { timeout: 15000 });
    await expect(win.locator('.sb-voice')).toHaveAttribute('aria-label', 'Talk here');
    await expect(win.locator('.sb-voice')).toHaveAttribute('aria-pressed', 'false');
    const moved = await phone.waitFor((m) => m.t === 'voice' && (m.view as { device?: { name: string } }).device?.name === 'Test iPhone');
    expect((moved.view as { id: string }).id).toBe(id);

    // What the phone hears goes to the brain; the reply is said on the phone, in the system voice.
    phone.send({ t: 'speech', e: { t: 'speechStart' } });
    phone.send({ t: 'speech', e: { t: 'utterance', text: 'come va', speechEnd: 0, finalizeMs: 0 } });
    await expect.poll(() => speech.heard.join(' '), { timeout: 20000 }).toContain('Tutto bene, sto aspettando.');
    await expect(win.locator('.voice-host .vv-cap.is-you .vv-cap-txt')).toHaveText('come va');
    await expect.poll(async () => (await viewOf(win)).phase, { timeout: 15000 }).toBe('listening');
    await rested(win);
    await look(win, `${SHOTS}/on-phone.png`, { settle: 300 });

    // The phone's connection drops: the voice waits for it, and the Mac says so.
    phone.drop();
    await expect(phoneChip(win)).toHaveText('Reconnecting to Test iPhone…', { timeout: 15000 });
    await expect(phoneChip(win)).toHaveClass(/is-paused/);
    await look(win, `${SHOTS}/reconnecting.png`, { settle: 300 });
    // Back within its time, on a new channel, the same conversation goes on.
    expect((await phone.connect()).t).toBe('welcome');
    expect(await phone.request({ t: 'voiceStart', id, resume: true }, 20000)).toMatchObject({ t: 'ok' });
    await expect(phoneChip(win)).toHaveText('On Test iPhone', { timeout: 15000 });
    await expect(phoneChip(win)).not.toHaveClass(/is-paused/);

    // The phone ends it: the Mac's view goes, the terminal is back.
    phone.send({ t: 'voiceStop' });
    await expect(win.locator('.voice-host')).toHaveCount(0, { timeout: 15000 });

    // Voice turned off on the Mac: the phone stops offering it.
    await settingsSet(win, { voiceEnabled: false });
    await phone.state((s) => (s.features as { voice?: boolean }).voice === false);
    speech.off();
  } finally {
    phone.drop();
    await app.close();
    stopDaemon(home);
    await relay.close();
  }
});
