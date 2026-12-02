import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SpeechEvent } from '@shared/speech/protocol';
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

afterEach(async () => {
  for (const h of helpers) h.quit();
  helpers = [];
  await Promise.all(children.map(exited));
  children = [];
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

test('quit ends the process group, even when the helper ignores it', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, child: true, ignoreQuit: true });
  await h.prepare('it-IT', []);
  const childPid = (JSON.parse(readFileSync(process.env.FAKE_SPEECH_LOG!, 'utf8').split('\n').find((l) => l.includes('childPid'))!) as { childPid: number }).childPid;
  expect(alive(childPid)).toBe(true);
  h.quit();
  await until(() => !alive(childPid), 5000);
}, 10000);

test('a busy or mic-lost error while a prepare is pending leaves it to resolve from its own ready', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed' }, prepareDelay: 200, sessions: [[{ after: 50, t: 'error', code: 'mic-lost', text: 'lost' }]] });
  expect(await h.prepare('it-IT', [])).toBe('ready');
  h.send({ t: 'start', mode: 'dictation' });
  await until(() => h.capturing());
  const second = h.prepare('it-IT', []);
  h.send({ t: 'start', mode: 'dictation' }); // refused with busy while the prepare waits
  await wait(20);
  expect(h.capturing()).toBe(true); // a refused start does not end the capture
  expect(await second).toBe('ready');
  const third = h.prepare('it-IT', []);
  await until(() => !h.capturing()); // the session's mic-lost ended the capture while the prepare still waits
  expect(await third).toBe('ready');
});

test('an assets question answered while an install runs does not end the install', async () => {
  const { h } = make({ assets: { 'it-IT': 'installed', 'en-US': 'supported' }, installDelay: 300 });
  let progress = 0;
  let done: boolean | null = null;
  const install = h.installAssets('en-US', () => { progress++; }).then((v) => { done = v; return v; });
  await until(() => progress > 0);
  expect(await h.assets('en-US')).toBe('supported');
  await wait(50);
  expect(done).toBeNull();
  expect(await install).toBe(true);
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

test('a cancel or a stop with no helper running starts none just to hear it', async () => {
  let spawned = 0;
  const h = new SpeechHelper({ bin: FAKE, idleMs: () => null, log: () => {}, spawnFn: ((...a: Parameters<typeof spawn>) => { spawned++; return track(...a); }) as typeof spawn });
  helpers.push(h);
  h.send({ t: 'cancel' });
  h.send({ t: 'stop' });
  expect(spawned).toBe(0);
  // Any other command still starts it.
  process.env.FAKE_SPEECH_SCRIPT = JSON.stringify({ assets: { 'it-IT': 'installed' } });
  expect(await h.assets('it-IT')).toBe('installed');
  expect(spawned).toBe(1);
});

test('a stop does not cancel an install in progress: it still finishes', async () => {
  const { h } = make({ assets: { 'it-IT': 'supported' }, installDelay: 200 });
  const install = h.installAssets('it-IT', () => {});
  h.send({ t: 'stop' });
  expect(await Promise.race([install, wait(3000).then(() => 'never finished')])).toBe(true);
});
