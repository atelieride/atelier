import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { speechCommandSchema, PLAY_PCM_MAX, type SpeechEvent } from '../../shared/speech/protocol';
import { posixTest } from '../../../tests/support/platform';
import { SpeechHelper } from '../speech/helper';
import { PLAY_CHUNK_BYTES, helperVoiceIO } from './io';

// The tests that start the fake helper run on macOS and Linux only: it is a #! script, which Windows can't spawn
// (EFTYPE). The helper itself is macOS-only.
const FAKE = resolve('tests/fixtures/fake-speech.mjs');
let dir: string;
let helpers: SpeechHelper[] = [];
let children: ChildProcess[] = [];
const track = ((bin: string, args: string[], o: SpawnOptions) => { const c = spawn(bin, args, o); children.push(c); return c; }) as typeof spawn;
const exited = (c: ChildProcess) => (c.exitCode !== null || c.signalCode !== null ? Promise.resolve() : new Promise<void>((r) => c.once('exit', () => r())));

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'voice-io-')); process.env.FAKE_SPEECH_LOG = join(dir, 'log'); });
afterEach(async () => {
  for (const h of helpers) h.quit();
  helpers = [];
  await Promise.all(children.map(exited));
  children = [];
  delete process.env.FAKE_SPEECH_SCRIPT; delete process.env.FAKE_SPEECH_LOG;
  rmSync(dir, { recursive: true, force: true });
});

function make(script: object) {
  process.env.FAKE_SPEECH_SCRIPT = JSON.stringify(script);
  const h = new SpeechHelper({ bin: FAKE, idleMs: () => null, log: () => {}, spawnFn: track });
  helpers.push(h);
  return { h, io: helperVoiceIO(h) };
}
const sent = () => readFileSync(join(dir, 'log'), 'utf8').split('\n').filter(Boolean);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

posixTest('start resolves on listening, after the context and the voice start', async () => {
  const { io } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  await io.start({ locale: 'en-US', voiceProcessing: true, words: ['Atelier'] });
  const log = sent().join('\n');
  expect(log).toContain('"t":"context"');
  expect(log).toContain('"mode":"voice"');
  expect(log).toContain('"voiceProcessing":true');
  expect(log).toContain('"eou":{"min":500,"max":800,"hang":2500,"trailing":["and",');
});

posixTest('a voice start in Italian waits longer after the Italian words that leave a sentence hanging', async () => {
  const { io } = make({ assets: { 'it-IT': 'installed' }, sessions: [[]] });
  await io.start({ locale: 'it-IT', voiceProcessing: true });
  const start = sent().map((l) => JSON.parse(l) as { t: string; eou?: { hang: number; trailing: string[] } }).find((c) => c.t === 'start')!;
  expect(start.eou!.hang).toBe(2500);
  expect(start.eou!.trailing).toEqual(expect.arrayContaining(['che', 'e', 'ma', 'di', 'quindi', 'il', 'una']));
  expect(start.eou!.trailing).not.toContain('and');
});

posixTest('start rejects when the language is not available', async () => {
  const { io } = make({ assets: { 'en-US': 'unsupported' }, sessions: [[]] });
  await expect(io.start({ locale: 'en-US', voiceProcessing: true })).rejects.toThrow(/locale-unsupported|assets-missing/);
});

posixTest('start rejects when the helper answers the prepare busy', async () => {
  const { io } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  // The helper is already capturing: the second prepare is answered busy.
  await io.start({ locale: 'en-US', voiceProcessing: true });
  await expect(io.start({ locale: 'en-US', voiceProcessing: true })).rejects.toThrow();
});

posixTest('mute and unmute reach the helper without a stop', async () => {
  const { io, h } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  await io.start({ locale: 'en-US', voiceProcessing: true });
  io.mute(true);
  await vi.waitFor(() => expect(sent().join('\n')).toContain('"t":"mute"'));
  expect(h.capturing()).toBe(true);
  io.mute(false);
  await vi.waitFor(() => expect(sent().join('\n')).toContain('"t":"unmute"'));
});

posixTest('play splits long audio so every base64 piece fits one command and no sample is cut', async () => {
  const { io } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  await io.start({ locale: 'en-US', voiceProcessing: true });
  const pcm = new Uint8Array(PLAY_CHUNK_BYTES * 2 + 1000).map((_, i) => i % 251);
  io.play('r1', pcm, 24000);
  const playsSent = () => sent().map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return null; } }).filter((c) => c && c.t === 'play') as { id: string; pcm: string }[];
  await vi.waitFor(() => expect(playsSent().length).toBe(3));
  const plays = playsSent();
  for (const p of plays) expect(speechCommandSchema.safeParse({ ...p, t: 'play', rate: 24000 }).success).toBe(true);
  const sizes = plays.map((p) => Buffer.from(p.pcm, 'base64').length);
  expect(sizes.every((n) => n * 4 / 3 <= PLAY_PCM_MAX + 3)).toBe(true);
  for (const n of sizes.slice(0, -1)) expect(n % 2).toBe(0);
  expect(Buffer.concat(plays.map((p) => Buffer.from(p.pcm, 'base64'))).equals(Buffer.from(pcm))).toBe(true);
});

// A helper stand-in that never answers a start, to look at what `start` does while it waits.
function stub() {
  const listeners = new Set<(e: unknown) => void>();
  const sent: unknown[] = [];
  const helper = {
    prepare: async () => 'ready',
    on: (l: (e: unknown) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    send: (c: unknown) => { sent.push(c); },
    capturing: () => false,
    kill: () => { kills.n++; }
  } as unknown as SpeechHelper;
  const kills = { n: 0 };
  return { helper, listeners, sent, kills, emit: (e: unknown) => listeners.forEach((l) => l(e)) };
}

test('start gives up when the helper never says listening, kills it (a lease would keep it), and leaves no listener', async () => {
  const s = stub();
  const io = helperVoiceIO(s.helper, { startTimeoutMs: 40 });
  await expect(io.start({ locale: 'en-US', voiceProcessing: true })).rejects.toThrow(/did not start/);
  expect(s.listeners.size).toBe(0);
  expect(s.kills.n).toBe(1);
});

test('the start\'s deadline counts from the call: a helper that never answers the language load is killed and the start gives up', async () => {
  const s = stub();
  (s.helper as unknown as { prepare: () => Promise<string> }).prepare = () => new Promise(() => {});
  const io = helperVoiceIO(s.helper, { startTimeoutMs: 40 });
  const r = await Promise.race([io.start({ locale: 'en-US', voiceProcessing: true }).then(() => 'listening', (e: Error) => e.message), wait(1000).then(() => 'still waiting')]);
  expect(r).toMatch(/did not start/);
  expect(s.kills.n).toBe(1);
  expect(s.sent).toEqual([]);
});

test('start ignores an error about another language and still resolves on listening', async () => {
  const s = stub();
  const io = helperVoiceIO(s.helper, { startTimeoutMs: 2000 });
  const p = io.start({ locale: 'en-US', voiceProcessing: true });
  await wait(20);
  s.emit({ t: 'error', code: 'assets-missing', text: 'x', locale: 'it-IT' });
  s.emit({ t: 'listening' });
  await p;
  expect(s.listeners.size).toBe(0);
});

test('start rejects on an error for its own start and removes its listener', async () => {
  const s = stub();
  const io = helperVoiceIO(s.helper, { startTimeoutMs: 2000 });
  const p = io.start({ locale: 'en-US', voiceProcessing: true });
  await wait(20);
  s.emit({ t: 'error', code: 'mic-denied', text: 'no' });
  await expect(p).rejects.toThrow(/mic-denied/);
  expect(s.listeners.size).toBe(0);
});

test('a start given up while the language loads sends nothing to the helper: no microphone opens for a conversation already gone', async () => {
  let loaded!: (r: 'ready') => void;
  const sentCommands: string[] = [];
  const helper = {
    prepare: () => new Promise<'ready'>((r) => { loaded = r; }),
    send: (c: { t: string }) => { sentCommands.push(c.t); },
    on: () => () => {}
  } as unknown as SpeechHelper;
  const ac = new AbortController();
  const started = helperVoiceIO(helper, { startTimeoutMs: 500 }).start({ locale: 'en-US', voiceProcessing: true, words: ['Atelier'], signal: ac.signal });
  const answer = started.then(() => 'listening', (e: Error) => e.message);
  ac.abort();
  loaded('ready');
  await wait(20);
  expect(sentCommands).toEqual([]);
  expect(await answer).toMatch(/stopped/);
});

test('a start given up while it waits for the helper to listen answers at once', async () => {
  const helper = {
    prepare: async () => 'ready' as const,
    send: () => {},
    on: () => () => {}
  } as unknown as SpeechHelper;
  const ac = new AbortController();
  const started = helperVoiceIO(helper, { startTimeoutMs: 60_000 }).start({ locale: 'en-US', voiceProcessing: true, signal: ac.signal });
  await wait(20);
  ac.abort();
  const r = await Promise.race([started.then(() => 'listening', (e: Error) => e.message), wait(1000).then(() => 'still waiting')]);
  expect(r).toMatch(/stopped/);
});

test('running says whether the helper process is up', () => {
  const up = { running: () => true } as unknown as SpeechHelper;
  const down = { running: () => false } as unknown as SpeechHelper;
  expect(helperVoiceIO(up).running()).toBe(true);
  expect(helperVoiceIO(down).running()).toBe(false);
});

// What a conversation's voice queues is watched: a `played` that never comes from a helper that has gone silent means it
// hangs, and a hung helper is killed (its death ends the conversation with a notice).
async function watched() {
  const s = stub();
  (s.helper as unknown as { running: () => boolean }).running = () => true;
  const io = helperVoiceIO(s.helper);
  const started = io.start({ locale: 'en-US', voiceProcessing: true });
  await vi.advanceTimersByTimeAsync(0);
  s.emit({ t: 'listening' });
  await started;
  return { s, io };
}
const secondOf = new Uint8Array(24000 * 2);

test('a voice whose played is overdue by its length and 5 s kills the helper; one that is heard in time does not', async () => {
  vi.useFakeTimers();
  try {
    const { s, io } = await watched();
    io.play('mouth-1', secondOf, 24000);
    io.playEnd('mouth-1');
    vi.advanceTimersByTime(5900);
    expect(s.kills.n).toBe(0);
    vi.advanceTimersByTime(200);
    expect(s.kills.n).toBe(1);

    const t = await watched();
    t.io.play('mouth-1', secondOf, 24000);
    t.io.playEnd('mouth-1');
    // The second reply plays after the first: its time counts from the end of the first one.
    t.io.play('mouth-2', secondOf, 24000);
    t.io.playEnd('mouth-2');
    vi.advanceTimersByTime(1000);
    t.s.emit({ t: 'played', id: 'mouth-1' });
    vi.advanceTimersByTime(5900);
    expect(t.s.kills.n).toBe(0);
    t.s.emit({ t: 'played', id: 'mouth-2' });
    vi.advanceTimersByTime(60_000);
    expect(t.s.kills.n).toBe(0);
  } finally { vi.useRealTimers(); }
});

test('a system voice\'s sentence gets a generous length from its text; a stopPlayback must be answered within 5 s', async () => {
  vi.useFakeTimers();
  try {
    const { s, io } = await watched();
    io.say('mouth-1', 'x'.repeat(50), '');
    vi.advanceTimersByTime(50 * 120 + 4900);
    expect(s.kills.n).toBe(0);
    vi.advanceTimersByTime(200);
    expect(s.kills.n).toBe(1);

    const t = await watched();
    t.io.play('mouth-1', new Uint8Array(24000 * 2 * 30), 24000);
    t.io.playEnd('mouth-1');
    vi.advanceTimersByTime(2000);
    t.io.stopPlayback();
    vi.advanceTimersByTime(5100);
    expect(t.s.kills.n).toBe(1);
  } finally { vi.useRealTimers(); }
});

test('a cue goes on its own lane, ended at once, and is not queued behind the voice; stop forgets what was watched', async () => {
  vi.useFakeTimers();
  try {
    const { s, io } = await watched();
    io.play('mouth-1', new Uint8Array(24000 * 2 * 30), 24000);
    io.playEnd('mouth-1');
    io.cue('cue-mute', new Uint8Array(4800), 24000);
    expect(s.sent.slice(-2)).toEqual([
      { t: 'play', id: 'cue-mute', pcm: Buffer.alloc(4800).toString('base64'), rate: 24000, cue: true },
      { t: 'playEnd', id: 'cue-mute' }
    ]);
    for (const c of s.sent) expect(speechCommandSchema.safeParse(c).success).toBe(true);
    // The cue is due after its own 0.1 s, not after the voice's 30 s.
    vi.advanceTimersByTime(5200);
    expect(s.kills.n).toBe(1);

    const t = await watched();
    t.io.play('mouth-1', secondOf, 24000);
    t.io.playEnd('mouth-1');
    t.io.stop();
    vi.advanceTimersByTime(60_000);
    expect(t.s.kills.n).toBe(0);
  } finally { vi.useRealTimers(); }
});

test('a plain mute drops the sentence in progress; the release of hold-to-talk asks for it to be sent', () => {
  const s = stub();
  const io = helperVoiceIO(s.helper);
  io.mute(true);
  io.mute(false);
  io.mute(true, { send: true });
  expect(s.sent).toEqual([{ t: 'mute' }, { t: 'unmute' }, { t: 'mute', send: true }]);
  for (const c of s.sent) expect(speechCommandSchema.safeParse(c).success).toBe(true);
});

test('a reply whose played comes late is not killed while the helper keeps talking: levels, a mute, a restarted microphone', async () => {
  vi.useFakeTimers();
  try {
    const { s, io } = await watched();
    io.play('mouth-1', secondOf, 24000);
    io.playEnd('mouth-1');
    // A mute and an unmute on a headset rebuild the engine twice and play the unheard part again: `played` comes many
    // seconds past the reply's length, while the helper goes on sending what it hears and plays.
    const talk: SpeechEvent[] = [{ t: 'playbackLevel', db: -20 }, { t: 'muted', muted: true, by: 'app' }, { t: 'micRestarted' }, { t: 'level', db: -50 }];
    for (let i = 0; i < 40; i++) {
      vi.advanceTimersByTime(500);
      s.emit(talk[i % talk.length]!);
    }
    expect(s.kills.n).toBe(0);
    s.emit({ t: 'played', id: 'mouth-1' });
    vi.advanceTimersByTime(60_000);
    expect(s.kills.n).toBe(0);

    // One that talks for a while and then goes silent with the reply still owed is killed once the whole window has
    // passed without a word from it.
    const t = await watched();
    t.io.play('mouth-1', secondOf, 24000);
    t.io.playEnd('mouth-1');
    for (let i = 0; i < 20; i++) { vi.advanceTimersByTime(500); t.s.emit({ t: 'playbackLevel', db: -20 }); }
    vi.advanceTimersByTime(4900);
    expect(t.s.kills.n).toBe(0);
    vi.advanceTimersByTime(200);
    expect(t.s.kills.n).toBe(1);
  } finally { vi.useRealTimers(); }
});

test('only a conversation is watched: a sample played outside one (Settings › Voice › Test) never kills the helper', async () => {
  vi.useFakeTimers();
  try {
    const s = stub();
    (s.helper as unknown as { running: () => boolean }).running = () => true;
    const io = helperVoiceIO(s.helper);
    // Queued behind something the helper does first (a dictation's language load), its `played` comes late or never.
    io.say('voice-test-1', 'Hello, this is the voice.', '');
    io.play('voice-test-2', secondOf, 24000);
    io.playEnd('voice-test-2');
    vi.advanceTimersByTime(120_000);
    expect(s.kills.n).toBe(0);

    // A conversation that ended forgets the watch: what plays after its stop is not watched either.
    const t = await watched();
    t.io.stop();
    t.io.say('voice-test-3', 'Hello, this is the voice.', '');
    vi.advanceTimersByTime(120_000);
    expect(t.s.kills.n).toBe(0);
  } finally { vi.useRealTimers(); }
});
