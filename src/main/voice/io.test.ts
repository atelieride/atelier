import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { speechCommandSchema, PLAY_PCM_MAX } from '../../shared/speech/protocol';
import { SpeechHelper } from '../speech/helper';
import { PLAY_CHUNK_BYTES, helperVoiceIO } from './io';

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

test('start resolves on listening, after the context and the voice start', async () => {
  const { io } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  await io.start({ locale: 'en-US', voiceProcessing: true, words: ['Atelier'] });
  const log = sent().join('\n');
  expect(log).toContain('"t":"context"');
  expect(log).toContain('"mode":"voice"');
  expect(log).toContain('"voiceProcessing":true');
  expect(log).toContain('"eou":{"min":500,"max":800}');
});

test('start rejects when the language is not available', async () => {
  const { io } = make({ assets: { 'en-US': 'unsupported' }, sessions: [[]] });
  await expect(io.start({ locale: 'en-US', voiceProcessing: true })).rejects.toThrow(/locale-unsupported|assets-missing/);
});

test('start rejects when the helper answers the prepare busy', async () => {
  const { io } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  // The helper is already capturing: the second prepare is answered busy.
  await io.start({ locale: 'en-US', voiceProcessing: true });
  await expect(io.start({ locale: 'en-US', voiceProcessing: true })).rejects.toThrow();
});

test('mute and unmute reach the helper without a stop', async () => {
  const { io, h } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  await io.start({ locale: 'en-US', voiceProcessing: true });
  io.mute(true);
  await wait(100);
  expect(sent().join('\n')).toContain('"t":"mute"');
  expect(h.capturing()).toBe(true);
  io.mute(false);
  await wait(100);
  expect(sent().join('\n')).toContain('"t":"unmute"');
});

test('play splits long audio so every base64 piece fits one command and no sample is cut', async () => {
  const { io } = make({ assets: { 'en-US': 'installed' }, sessions: [[]] });
  await io.start({ locale: 'en-US', voiceProcessing: true });
  const pcm = new Uint8Array(PLAY_CHUNK_BYTES * 2 + 1000).map((_, i) => i % 251);
  io.play('r1', pcm, 24000);
  await wait(200);
  const plays = sent().map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return null; } }).filter((c) => c && c.t === 'play') as { id: string; pcm: string }[];
  expect(plays.length).toBe(3);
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
    capturing: () => false
  } as unknown as SpeechHelper;
  return { helper, listeners, sent, emit: (e: unknown) => listeners.forEach((l) => l(e)) };
}

test('start gives up when the helper never says listening, and leaves no listener', async () => {
  const s = stub();
  const io = helperVoiceIO(s.helper, { startTimeoutMs: 40 });
  await expect(io.start({ locale: 'en-US', voiceProcessing: true })).rejects.toThrow(/did not start/);
  expect(s.listeners.size).toBe(0);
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
