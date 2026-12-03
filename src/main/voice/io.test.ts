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
