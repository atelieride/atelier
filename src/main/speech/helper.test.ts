import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SpeechEvent } from '@shared/speech/protocol';
import { signalTree } from '../proc-tree';
import { SpeechHelper } from './helper';

const FAKE = resolve('tests/fixtures/fake-speech.mjs');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let dir: string;
let helpers: SpeechHelper[] = [];
let logs: string[] = [];

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'speech-')); logs = []; process.env.FAKE_SPEECH_LOG = join(dir, 'log'); });
// Every child the tests start: the folder is removed only once they have exited (a helper still appending to its log
// would otherwise make the removal fail).
let children: ChildProcess[] = [];
const track = ((bin: string, args: string[], o: SpawnOptions) => { const c = spawn(bin, args, o); children.push(c); return c; }) as typeof spawn;
const exited = (c: ChildProcess) => (c.exitCode !== null || c.signalCode !== null ? Promise.resolve() : new Promise<void>((r) => c.once('exit', () => r())));

/**
 * Ends every helper the tests started, even one a failed test left under a lease or ignoring quit: each is asked to
 * quit, and one still there a moment later has its whole group (the helper and what it started) killed.
 */
async function endAll(): Promise<void> {
  for (const h of helpers) h.quit();
  helpers = [];
  await Promise.all(children.map(async (c) => {
    await Promise.race([exited(c), wait(1000)]);
    signalTree(c, 'SIGKILL');
    await exited(c);
  }));
  children = [];
}

afterEach(async () => {
  await endAll();
  delete process.env.FAKE_SPEECH_SCRIPT; delete process.env.FAKE_SPEECH_LOG;
  rmSync(dir, { recursive: true, force: true });
});

function make(script: object, idleMs: number | null = null): { h: SpeechHelper; events: SpeechEvent[] } {
  process.env.FAKE_SPEECH_SCRIPT = JSON.stringify(script);
  const h = new SpeechHelper({ bin: FAKE, idleMs: () => idleMs, log: (m) => logs.push(m), spawnFn: track });
  helpers.push(h);
  const events: SpeechEvent[] = [];
  h.on((e) => events.push(e));
  return { h, events };
}
const until = async (f: () => boolean, ms = 4000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error('timeout'); await wait(10); } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('prepare answers ready; a start\'s events arrive in order', async () => {
  const { h, events } = make({ assets: { 'it-IT': 'installed' }, sessions: [[{ after: 100, t: 'volatile', text: 'apri' }, { after: 100, t: 'final', text: 'Apri una pull request.' }]], onStop: [{ t: 'final', text: 'E basta.' }] });
  expect(await h.prepare('it-IT', ['Atelier'])).toBe('ready');
  h.send({ t: 'start', mode: 'dictation' });
  await until(() => events.some((e) => e.t === 'final'));
  expect(h.capturing()).toBe(true);
  h.send({ t: 'stop' });
  await until(() => events.some((e) => e.t === 'stopped'));
  expect(h.capturing()).toBe(false);
  const kinds = events.filter((e) => e.t !== 'level').map((e) => (e.t === 'volatile' || e.t === 'final' ? `${e.t}:${e.text}` : e.t));
  expect(kinds).toEqual(['ready', 'mic', 'listening', 'volatile:apri', 'final:Apri una pull request.', 'final:E basta.', 'stopped']);
});

test('prepare answers the error code when the language is not ready', async () => {
  const { h } = make({ assets: { 'it-IT': 'supported' } });
  expect(await h.prepare('it-IT', [])).toBe('assets-missing');
  expect(await h.prepare('xx-XX', [])).toBe('locale-unsupported');
});

test('assets answers for the locale asked; installAssets reports progress then true', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed', 'en-US': 'supported' } });
  const [a, b, c] = await Promise.all([h.assets('en-US'), h.assets('it-IT'), h.assets('fr-FR')]);
  expect([a, b, c]).toEqual(['supported', 'installed', 'unsupported']);
  const seen: number[] = [];
  expect(await h.installAssets('en-US', (p) => seen.push(p))).toBe(true);
  expect(seen).toEqual([0.5]);
});

test('a line that does not parse is dropped and logged, the next one still arrives', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, junk: true });
  expect(await h.prepare('it-IT', [])).toBe('ready');
  expect(logs.some((l) => l.includes('this is not json'))).toBe(true);
});

test('the helper dying while capturing gives an error internal; the next prepare starts a new one', async () => {
  const { h, events } = make({ assets: { 'it-IT': 'installed' }, sessions: [[]], crash: { session: 0, after: 1 } });
  await h.prepare('it-IT', []);
  h.send({ t: 'start', mode: 'dictation' });
  await until(() => events.some((e) => e.t === 'error'));
  expect(events.find((e) => e.t === 'error')).toMatchObject({ t: 'error', code: 'internal' });
  expect(h.capturing()).toBe(false);
  events.length = 0;
  expect(await h.prepare('it-IT', [])).toBe('ready');
});

test('the helper dying while questions wait answers internal, unsupported and false', async () => {
  const h = new SpeechHelper({
    bin: process.execPath, idleMs: () => null, log: (m) => logs.push(m),
    spawnFn: ((bin: string, _a: string[], o: SpawnOptions) => track(bin, ['-e', "process.stdin.once('data', () => process.exit(1))"], o)) as typeof spawn
  });
  helpers.push(h);
  const asked = Promise.all([h.prepare('it-IT', []), h.assets('it-IT'), h.installAssets('it-IT', () => {})]);
  expect(await asked).toEqual(['internal', 'unsupported', false]);
});

test('idle: it quits after idleMs with no capture, and never while capturing; null keeps it', async () => {
  const idle = make({ assets: { 'it-IT': 'installed' }, sessions: [[]] }, 150);
  await idle.h.prepare('it-IT', []);
  idle.h.send({ t: 'start', mode: 'dictation' });
  await wait(500);
  expect(idle.h.capturing()).toBe(true);
  idle.h.send({ t: 'cancel' });
  await until(() => !idle.h.capturing());
  const logPath = process.env.FAKE_SPEECH_LOG!;
  await until(() => readFileSync(logPath, 'utf8').includes('"quit"'));
  expect(await idle.h.prepare('it-IT', [])).toBe('ready');

  const keptLog = join(dir, 'kept-log');
  process.env.FAKE_SPEECH_LOG = keptLog;
  const kept = make({ assets: { 'it-IT': 'installed' } }, null);
  await kept.h.prepare('it-IT', []);
  await wait(400);
  expect(readFileSync(keptLog, 'utf8')).not.toContain('"quit"');
});

test('a lease keeps the helper: neither quit nor the idle timer ends it, and releasing it brings the idle timer back', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, sessions: [[]] }, 150);
  const logPath = process.env.FAKE_SPEECH_LOG!;
  const quit = () => readFileSync(logPath, 'utf8').includes('"quit"');
  const release = h.lease();
  expect(h.leased()).toBe(true);
  await h.prepare('it-IT', []);
  h.quit();
  await wait(500);
  expect(quit()).toBe(false);
  expect(await h.prepare('it-IT', [])).toBe('ready');
  release();
  release();
  expect(h.leased()).toBe(false);
  await until(quit);
});

test('two leases: the helper is free only once both are released', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' } });
  const a = h.lease();
  const b = h.lease();
  a();
  expect(h.leased()).toBe(true);
  b();
  expect(h.leased()).toBe(false);
});

test('quit ends the process group, even when the helper ignores it', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, child: true, ignoreQuit: true });
  await h.prepare('it-IT', []);
  const childPid = (JSON.parse(readFileSync(process.env.FAKE_SPEECH_LOG!, 'utf8').split('\n').find((l) => l.includes('childPid'))!) as { childPid: number }).childPid;
  expect(alive(childPid)).toBe(true);
  h.quit();
  await until(() => !alive(childPid), 5000);
}, 10000);

test('a helper a failed test leaves behind (under a lease, ignoring quit) is ended with what it started', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, child: true, ignoreQuit: true });
  h.lease();
  expect(await h.prepare('it-IT', [])).toBe('ready');
  const childPid = (JSON.parse(readFileSync(process.env.FAKE_SPEECH_LOG!, 'utf8').split('\n').find((l) => l.includes('childPid'))!) as { childPid: number }).childPid;
  const proc = children.at(-1)!;
  try {
    // What the end of every test does, here for one that failed before releasing its lease.
    expect(await Promise.race([endAll().then(() => 'ended'), wait(5000).then(() => 'stuck')])).toBe('ended');
    expect(alive(proc.pid!)).toBe(false);
    await until(() => !alive(childPid), 2000);
  } finally {
    signalTree(proc, 'SIGKILL');
  }
}, 10000);

test('the fake helper that ignores quit still exits once the process that started it is gone, and so does its child', async () => {
  process.env.FAKE_SPEECH_SCRIPT = JSON.stringify({ child: true, ignoreQuit: true });
  // A parent that starts the fake, says its pid and waits: killed, as an app or a test runner can be.
  const parent = track(process.execPath, ['-e', `
    const c = require('node:child_process').spawn(process.execPath, [${JSON.stringify(FAKE)}], { stdio: ['pipe', 'ignore', 'ignore'] });
    process.stdout.write(String(c.pid) + '\\n');
    setInterval(() => {}, 1000);
  `], { stdio: ['ignore', 'pipe', 'ignore'] });
  const pids: number[] = [];
  try {
    const fakePid = await new Promise<number>((res) => { parent.stdout!.once('data', (d: Buffer) => res(Number(String(d).trim()))); });
    pids.push(fakePid);
    const log = process.env.FAKE_SPEECH_LOG!;
    await until(() => existsSync(log) && readFileSync(log, 'utf8').includes('childPid'));
    const childPid = (JSON.parse(readFileSync(log, 'utf8').split('\n').find((l) => l.includes('childPid'))!) as { childPid: number }).childPid;
    pids.push(childPid);
    parent.kill('SIGKILL');
    await until(() => !alive(fakePid), 5000);
    await until(() => !alive(childPid), 5000);
  } finally {
    parent.kill('SIGKILL');
    for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  }
}, 15000);

test('a busy or mic-lost error while a prepare is pending leaves it to resolve from its own ready', async () => {
  const { h, events, say, done } = await captureWithFeed({ prepareDelay: 200 });
  try {
    const second = h.prepare('en-US', []);
    h.send({ t: 'start', mode: 'dictation' }); // refused with busy while the prepare waits
    await until(() => events.some((e) => e.t === 'error' && e.code === 'busy'));
    expect(h.capturing()).toBe(true); // a refused start does not end the capture
    expect(await second).toBe('ready');
    const third = h.prepare('en-US', []);
    say({ t: 'error', code: 'mic-lost', text: 'lost' });
    await until(() => !h.capturing()); // the microphone lost ends the capture while the prepare still waits
    expect(await third).toBe('ready');
  } finally { done(); }
});

test('a microphone lost is logged with the helper\'s own reason', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, sessions: [[{ after: 20, t: 'error', code: 'mic-lost', text: 'the microphone did not start: -10875' }]] });
  expect(await h.prepare('it-IT', [])).toBe('ready');
  h.send({ t: 'start', mode: 'dictation' });
  await until(() => logs.some((l) => l.includes('mic-lost')));
  expect(logs).toContain('speech helper: mic-lost: the microphone did not start: -10875');
});

// While a capture runs, the helper names the language in every answer to a prepare (refused as busy) or an install: an
// error that names none is the capture's. It ends the capture, and what waits is left to its own answer.
for (const waiting of ['a prepare and an install', 'an install'] as const) {
  test(`an error naming no language while a capture runs ends it, with ${waiting} waiting, and answers neither`, async () => {
    const { h, events } = make({
      assets: { 'it-IT': 'installed', 'en-US': 'supported' },
      prepareDelay: 400,
      installDelay: 400,
      sessions: [[{ after: 100, t: 'error', code: 'internal', text: 'the recognizer stopped hearing' }]]
    });
    expect(await h.prepare('it-IT', [])).toBe('ready');
    let progress = 0;
    const said: string[] = [];
    const install = h.installAssets('en-US', () => { progress++; }, (m) => said.push(m));
    await until(() => progress > 0);
    // Both answer 400 ms after they were asked: the capture's error, 100 ms into it, comes while they wait.
    h.send({ t: 'start', mode: 'dictation' });
    const prepare = waiting === 'a prepare and an install' ? h.prepare('it-IT', []) : null;
    await until(() => events.some((e) => e.t === 'error'));
    expect(events.some((e) => e.t === 'listening')).toBe(true);
    expect(h.capturing()).toBe(false);
    if (prepare) expect(await prepare).toBe('ready');
    expect(await install).toBe(true);
    expect(said).toEqual([]);
  });
}

test('an assets question answered while an install runs does not end the install', async () => {
  const { h, events } = make({ assets: { 'it-IT': 'installed', 'en-US': 'supported' }, installDelay: 300 });
  let progress = 0;
  // What ended it: the last the helper had said of the language by then.
  const install = h.installAssets('en-US', () => { progress++; }).then((v) => [v, events.findLast((e) => e.t === 'assets')]);
  await until(() => progress > 0);
  expect(await h.assets('en-US')).toBe('supported');
  expect(await install).toEqual([true, { t: 'assets', locale: 'en-US', state: 'installed' }]);
});

test('installAssets for an installed model resolves true on a lone installed', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' } });
  expect(await h.installAssets('it-IT', () => {})).toBe(true);
});

test('two installAssets for the same locale both resolve on one installed', async () => {
  const { h, events } = make({ assets: { 'en-US': 'supported' }, installDelay: 200 });
  let progress = 0;
  const first = h.installAssets('en-US', () => { progress++; });
  await until(() => progress > 0);
  const second = h.installAssets('en-US', () => {});
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(events.filter((e) => e.t === 'assets' && e.state === 'installed')).toHaveLength(1);
});

test('an install\'s error with its locale fails the install, not a pending prepare of another locale', async () => {
  const { h } = make({ assets: { 'en-US': 'installed' }, prepareDelay: 200 });
  const prepare = h.prepare('en-US', []);
  expect(await h.installAssets('xx-XX', () => {})).toBe(false);
  expect(await prepare).toBe('ready');
});

test('a failed install says why: the helper\'s message reaches onError before the install resolves false', async () => {
  const { h } = make({ assets: {} });
  const said: string[] = [];
  expect(await h.installAssets('xx-XX', () => {}, (m) => said.push(m))).toBe(false);
  expect(said).toEqual(['no model']);
});

// A helper told to quit may still be finishing what it was doing (a microphone that opened late, a stop's last words)
// before it reads the quit: none of it is heard, and none of it is mistaken for the next helper's.
const LATE = `require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const c = JSON.parse(l);
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
  if (c.t === 'prepare') out({ t: 'ready', locale: c.locale });
  if (c.t === 'start') out({ t: 'listening' });
  if (c.t === 'quit') setTimeout(() => {
    out({ t: 'listening' }); out({ t: 'final', text: 'late' }); out({ t: 'stopped', cancelled: false });
    out({ t: 'error', code: 'internal', text: 'late' });
    setTimeout(() => process.exit(0), 50);
  }, 50);
});`;

test('a helper told to quit is no longer heard: what it still says is no event and no capture, and a quit is no error', async () => {
  for (const capturing of [false, true]) {
    const h = new SpeechHelper({
      bin: process.execPath, idleMs: () => null, log: (m) => logs.push(m),
      spawnFn: ((bin: string, _a: string[], o: SpawnOptions) => track(bin, ['-e', LATE], o)) as typeof spawn
    });
    helpers.push(h);
    const events: SpeechEvent[] = [];
    h.on((e) => events.push(e));
    expect(await h.prepare('it-IT', [])).toBe('ready');
    if (capturing) {
      h.send({ t: 'start', mode: 'dictation' });
      await until(() => h.capturing());
    }
    const before = events.length;
    h.quit();
    expect(h.capturing()).toBe(false);
    await exited(children.at(-1)!);
    expect(events.slice(before)).toEqual([]);
    expect(h.capturing()).toBe(false);
  }
});

test('a command that only ends, quiets or adjusts what a running helper does starts none just to hear it', async () => {
  let spawned = 0;
  const h = new SpeechHelper({ bin: FAKE, idleMs: () => null, log: () => {}, spawnFn: ((...a: Parameters<typeof spawn>) => { spawned++; return track(...a); }) as typeof spawn });
  helpers.push(h);
  h.send({ t: 'cancel' });
  h.send({ t: 'stop' });
  h.send({ t: 'stopPlayback' });
  h.send({ t: 'playEnd', id: 'cue-stop' });
  h.send({ t: 'mute' });
  h.send({ t: 'unmute' });
  h.send({ t: 'context', words: ['Atelier'] });
  expect(spawned).toBe(0);
  expect(h.running()).toBe(false);
  // Any other command still starts it.
  process.env.FAKE_SPEECH_SCRIPT = JSON.stringify({ assets: { 'it-IT': 'installed' } });
  expect(await h.assets('it-IT')).toBe('installed');
  expect(spawned).toBe(1);
  expect(h.running()).toBe(true);
});

test('quitIfUnused quits a helper nothing holds or asks, and leaves one that is leased or answering', async () => {
  const { h } = make({ assets: { 'it-IT': 'supported' }, installDelay: 300 });
  const logPath = process.env.FAKE_SPEECH_LOG!;
  const quit = () => readFileSync(logPath, 'utf8').includes('"quit"');
  await h.prepare('it-IT', []);
  const release = h.lease();
  h.quitIfUnused();
  release();
  const install = h.installAssets('it-IT', () => {});
  h.quitIfUnused();
  await wait(100);
  expect(quit()).toBe(false);
  expect(await install).toBe(true);
  h.quitIfUnused();
  await until(quit);
  expect(h.running()).toBe(false);
});

test('a stop does not cancel an install in progress: it still finishes', async () => {
  const { h } = make({ assets: { 'it-IT': 'supported' }, installDelay: 200 });
  const install = h.installAssets('it-IT', () => {});
  h.send({ t: 'stop' });
  expect(await Promise.race([install, wait(3000).then(() => 'never finished')])).toBe(true);
});

// Voice mode, played by the fake helper.
const pcmOf = (seconds: number, rate = 24000) => Buffer.alloc(Math.round(seconds * rate) * 2).toString('base64');

test('a voice session plays its script: speechStart, volatile, utterance; mute and unmute are logged and answered', async () => {
  const { h, events } = make({
    assets: { 'en-US': 'installed' },
    sessions: [[{ after: 50, t: 'speechStart' }, { after: 50, t: 'volatile', text: 'hello there' }, { after: 50, t: 'utterance', text: 'Hello there.', speechEnd: 1000, finalizeMs: 40 }]]
  });
  expect(await h.prepare('en-US', [])).toBe('ready');
  h.send({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800 } });
  await until(() => events.some((e) => e.t === 'utterance'));
  h.send({ t: 'mute' });
  await until(() => events.some((e) => e.t === 'muted'));
  // A mute is no stop: the helper still counts as capturing.
  expect(h.capturing()).toBe(true);
  h.send({ t: 'unmute' });
  await until(() => events.filter((e) => e.t === 'muted').length === 2);
  expect(events.filter((e) => e.t !== 'level').map((e) => e.t)).toEqual(['ready', 'mic', 'listening', 'speechStart', 'volatile', 'utterance', 'muted', 'muted']);
  expect(events.filter((e) => e.t === 'muted')).toEqual([{ t: 'muted', muted: true, by: 'app' }, { t: 'muted', muted: false, by: 'app' }]);
  const sent = readFileSync(process.env.FAKE_SPEECH_LOG as string, 'utf8').trim().split('\n').map((l) => JSON.parse(l).t);
  expect(sent).toEqual(['prepare', 'start', 'mute', 'unmute']);
});

test('play answers playing, then played once the PCM has run its length and playEnd came', async () => {
  const { h, events } = make({});
  h.send({ t: 'play', id: 'a', pcm: pcmOf(0.2), rate: 24000 });
  await until(() => events.some((e) => e.t === 'playing'));
  h.send({ t: 'play', id: 'a', pcm: pcmOf(0.2), rate: 24000 });
  h.send({ t: 'playEnd', id: 'a' });
  const t0 = Date.now();
  await until(() => events.some((e) => e.t === 'played'));
  // Two chunks of 0.2 s: played no sooner than 0.4 s after the first.
  expect(Date.now() - t0).toBeGreaterThan(150);
  expect(events.map((e) => e.t)).toEqual(['playing', 'played']);
  expect(events).toEqual([{ t: 'playing', id: 'a' }, { t: 'played', id: 'a' }]);
});

test('stopPlayback ends what plays at once: played for the stream, nothing after', async () => {
  const { h, events } = make({});
  h.send({ t: 'play', id: 'a', pcm: pcmOf(5), rate: 16000 });
  await until(() => events.some((e) => e.t === 'playing'));
  h.send({ t: 'stopPlayback' });
  await until(() => events.some((e) => e.t === 'played'));
  await wait(100);
  expect(events).toEqual([{ t: 'playing', id: 'a' }, { t: 'played', id: 'a' }]);
});

test('say plays the system voice, and voices lists them', async () => {
  const { h, events } = make({ voices: [{ id: 'v1', name: 'Samantha', lang: 'en-US' }] });
  h.send({ t: 'say', id: 's', text: 'Hi', voice: '' });
  await until(() => events.some((e) => e.t === 'played'));
  h.send({ t: 'voices' });
  await until(() => events.some((e) => e.t === 'voices'));
  expect(events).toEqual([{ t: 'playing', id: 's' }, { t: 'played', id: 's' }, { t: 'voices', list: [{ id: 'v1', name: 'Samantha', lang: 'en-US' }] }]);
});

const DIES_ON_START = `require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const c = JSON.parse(l);
  if (c.t === 'prepare') process.stdout.write(JSON.stringify({ t: 'ready', locale: c.locale }) + '\\n');
  if (c.t === 'start') process.exit(1);
});`;

test('a helper that dies under a lease before it listens still tells its listeners; with no lease it stays quiet', async () => {
  for (const leased of [true, false]) {
    const h = new SpeechHelper({
      bin: process.execPath, idleMs: () => null, log: (m) => logs.push(m),
      spawnFn: ((bin: string, _a: string[], o: SpawnOptions) => track(bin, ['-e', DIES_ON_START], o)) as typeof spawn
    });
    helpers.push(h);
    const events: SpeechEvent[] = [];
    h.on((e) => events.push(e));
    const release = leased ? h.lease() : null;
    expect(await h.prepare('it-IT', [])).toBe('ready');
    h.send({ t: 'start', mode: 'voice', voiceProcessing: true });
    await exited(children.at(-1)!);
    await wait(50);
    expect(events.filter((e) => e.t === 'error').length).toBe(leased ? 1 : 0);
    release?.();
  }
});

test('a listener that throws is logged and skipped: the others still hear every event, its death included', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, sessions: [[]] });
  const heard: string[] = [];
  h.on(() => { throw new Error('a broken listener'); });
  h.on((e) => heard.push(e.t));
  const release = h.lease();
  expect(await h.prepare('it-IT', [])).toBe('ready');
  expect(heard).toContain('ready');
  expect(logs.join('\n')).toMatch(/a listener failed.*a broken listener/);
  // Its death under a lease reaches the listener after the broken one too.
  h.kill();
  await wait(50);
  expect(heard.at(-1)).toBe('error');
  release();
});

test('kill ends a helper that stopped answering even under a lease: its whole group goes, the lease holder hears an error, and the next command starts a new one', async () => {
  const { h, events } = make({ assets: { 'it-IT': 'installed' }, child: true, ignoreQuit: true });
  const release = h.lease();
  expect(await h.prepare('it-IT', [])).toBe('ready');
  const childPid = (JSON.parse(readFileSync(process.env.FAKE_SPEECH_LOG!, 'utf8').split('\n').find((l) => l.includes('childPid'))!) as { childPid: number }).childPid;
  const proc = children.at(-1)!;
  h.kill();
  expect(h.running()).toBe(false);
  expect(events.at(-1)).toMatchObject({ t: 'error', code: 'internal' });
  await exited(proc);
  await until(() => !alive(childPid), 5000);
  expect(await h.prepare('it-IT', [])).toBe('ready');
  expect(children).toHaveLength(2);
  release();
}, 10000);

// The fake follows the helper's voice protocol: what a mute does to the words in progress, the cues' own lane, and a
// microphone that refuses voice processing.
async function captureWithFeed(script: object) {
  const feed = join(dir, 'feed.jsonl');
  writeFileSync(feed, '');
  process.env.FAKE_SPEECH_FEED = feed;
  const m = make({ assets: { 'en-US': 'installed' }, sessions: [[]], ...script });
  expect(await m.h.prepare('en-US', [])).toBe('ready');
  m.h.send({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800 } });
  await until(() => m.events.some((e) => e.t === 'listening'));
  const say = (...es: object[]) => appendFileSync(feed, es.map((e) => `${JSON.stringify(e)}\n`).join(''));
  return { ...m, say, done: () => { delete process.env.FAKE_SPEECH_FEED; } };
}

// The helper outlives many captures (it stays loaded between them), so its diagnostics are capped per capture, not per
// process: a flood within one capture is cut at 8 KB, and the next start has its own 8 KB.
test('the helper\'s stderr is logged up to 8 KB per capture, and each start logs again', async () => {
  const line = `atelier-speech: ${'x'.repeat(4979)}\n`;
  const { h, events } = make({ assets: { 'it-IT': 'installed' }, sessions: [[], [], []], stderrOnStart: line.repeat(2) });
  expect(await h.prepare('it-IT', [])).toBe('ready');
  const logged = () => logs.filter((m) => m.startsWith('speech helper stderr: ')).join('').replace(/speech helper stderr: /g, '').length;
  for (let i = 1; i <= 3; i++) {
    h.send({ t: 'start', mode: 'dictation' });
    await until(() => events.filter((e) => e.t === 'listening').length === i);
    await until(() => logged() >= i * 8 * 1024 - 64);
    h.send({ t: 'stop' });
    await until(() => events.filter((e) => e.t === 'stopped').length === i);
  }
  await wait(100);
  // 10 KB written at each start: 8 KB of it logged each time (line ends trimmed), never more.
  expect(logged()).toBeLessThanOrEqual(3 * 8 * 1024);
});

test('fake: a mute drops the words in progress; a mute that sends them (hold-to-talk released) ends the sentence first', async () => {
  const v = await captureWithFeed({});
  try {
    v.say({ t: 'speechStart' }, { t: 'volatile', text: 'cancella il branch' });
    await until(() => v.events.some((e) => e.t === 'volatile'));
    v.h.send({ t: 'mute' });
    await until(() => v.events.some((e) => e.t === 'muted'));
    v.h.send({ t: 'unmute' });
    v.say({ t: 'speechStart' }, { t: 'volatile', text: 'tieni premuto' });
    await until(() => v.events.filter((e) => e.t === 'volatile').length === 2);
    v.h.send({ t: 'mute', send: true });
    await until(() => v.events.filter((e) => e.t === 'muted').length === 3);
    const utterances = v.events.flatMap((e) => (e.t === 'utterance' ? [e.text] : []));
    expect(utterances).toEqual(['tieni premuto']);
    // The utterance comes before the microphone closes.
    expect(v.events.map((e) => e.t).lastIndexOf('utterance')).toBeLessThan(v.events.map((e) => e.t).lastIndexOf('muted'));
  } finally { v.done(); }
});

test('fake: a cue plays at once over the voice and outlives a stopPlayback; the voice\'s replies play one after the other', async () => {
  const { h, events } = make({});
  h.send({ t: 'play', id: 'mouth-1', pcm: pcmOf(1), rate: 24000 });
  h.send({ t: 'playEnd', id: 'mouth-1' });
  h.send({ t: 'say', id: 'mouth-2', text: 'Hi', voice: '' });
  h.send({ t: 'play', id: 'cue-mute', pcm: pcmOf(0.1), rate: 24000, cue: true });
  h.send({ t: 'playEnd', id: 'cue-mute' });
  await until(() => events.some((e) => e.t === 'played' && e.id === 'cue-mute'));
  // The cue was heard while the first reply still plays.
  expect(events.some((e) => e.t === 'played' && e.id === 'mouth-1')).toBe(false);
  h.send({ t: 'play', id: 'cue-unmute', pcm: pcmOf(0.3), rate: 24000, cue: true });
  h.send({ t: 'playEnd', id: 'cue-unmute' });
  h.send({ t: 'stopPlayback' });
  await until(() => events.some((e) => e.t === 'played' && e.id === 'cue-unmute'));
  expect(events.filter((e) => e.t === 'played').map((e) => e.t === 'played' && e.id)).toEqual(['cue-mute', 'mouth-1', 'mouth-2', 'cue-unmute']);
});

test('fake: a microphone that refuses voice processing says so, and hears nothing while a reply plays', async () => {
  const v = await captureWithFeed({ noVoiceProcessing: true });
  try {
    expect(v.events.find((e) => e.t === 'mic')).toMatchObject({ t: 'mic', voiceProcessing: false });
    v.h.send({ t: 'play', id: 'mouth-1', pcm: pcmOf(0.6), rate: 24000 });
    v.h.send({ t: 'playEnd', id: 'mouth-1' });
    await until(() => v.events.some((e) => e.t === 'playing'));
    v.say({ t: 'utterance', text: 'the voice itself', speechEnd: 0, finalizeMs: 0 });
    await until(() => v.events.some((e) => e.t === 'played'));
    v.say({ t: 'utterance', text: 'the person', speechEnd: 0, finalizeMs: 0 });
    await until(() => v.events.some((e) => e.t === 'utterance'));
    expect(v.events.flatMap((e) => (e.t === 'utterance' ? [e.text] : []))).toEqual(['the person']);
  } finally { v.done(); }
});

test('fake: an echo canceller lost mid-capture says so again, and a reply already playing is not heard from then on', async () => {
  const v = await captureWithFeed({});
  try {
    v.h.send({ t: 'play', id: 'mouth-1', pcm: pcmOf(0.8), rate: 24000 });
    v.h.send({ t: 'playEnd', id: 'mouth-1' });
    await until(() => v.events.some((e) => e.t === 'playing'));
    // The device changes while the reply plays, and the person keeps talking.
    v.say({ t: 'mic', device: 'USB Audio', rate: 48000, voiceProcessing: false }, { t: 'utterance', text: 'the voice itself', speechEnd: 0, finalizeMs: 0 });
    await until(() => v.events.some((e) => e.t === 'played'));
    v.say({ t: 'utterance', text: 'the person', speechEnd: 0, finalizeMs: 0 });
    await until(() => v.events.some((e) => e.t === 'utterance'));
    expect(v.events.filter((e) => e.t === 'mic').map((e) => e.t === 'mic' && e.voiceProcessing)).toEqual([true, false]);
    expect(v.events.flatMap((e) => (e.t === 'utterance' ? [e.text] : []))).toEqual(['the person']);
  } finally { v.done(); }
});

test('fake: with voice processing the mic says it is on, and the voice can be talked over', async () => {
  const v = await captureWithFeed({});
  try {
    expect(v.events.find((e) => e.t === 'mic')).toMatchObject({ t: 'mic', voiceProcessing: true });
    v.h.send({ t: 'play', id: 'mouth-1', pcm: pcmOf(0.6), rate: 24000 });
    v.h.send({ t: 'playEnd', id: 'mouth-1' });
    await until(() => v.events.some((e) => e.t === 'playing'));
    v.say({ t: 'utterance', text: 'over the voice', speechEnd: 0, finalizeMs: 0 });
    await until(() => v.events.some((e) => e.t === 'utterance'));
  } finally { v.done(); }
});
