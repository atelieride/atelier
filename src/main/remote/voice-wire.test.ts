import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { buildVoiceVectors } from '../../../tests/support/voice-vectors';
import { deviceMessageSchema } from './messages';
import { phoneSpeechCommandSchema } from '@shared/speech/protocol';

const FILE = join(__dirname, '../../../tests/fixtures/voice-wire-vectors.json');

test('the voice vectors the iPhone app checks are exactly what this code builds', () => {
  const built = buildVoiceVectors();
  if (process.env.ATELIER_WRITE_VOICE_VECTORS === '1') writeFileSync(FILE, JSON.stringify(built, null, 1) + '\n');
  expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(JSON.parse(JSON.stringify(built)));
});

test('a phone voice message is taken when the vectors accept it and refused when they refuse it', () => {
  const { device } = buildVoiceVectors();
  for (const m of device.accepted) expect(deviceMessageSchema.safeParse(m).success, JSON.stringify(m)).toBe(true);
  for (const m of device.refused) expect(deviceMessageSchema.safeParse(m).success, JSON.stringify(m)).toBe(false);
});

test('what the computer sends a phone for voice: speech commands the phone may act on and ones it must refuse', () => {
  const { host } = buildVoiceVectors();
  expect(host.speech.accepted.length).toBeGreaterThan(10);
  for (const m of host.speech.accepted) {
    expect(m.t, JSON.stringify(m)).toBe('speech');
    expect(phoneSpeechCommandSchema.safeParse(m.c).success, JSON.stringify(m)).toBe(true);
  }
  for (const m of host.speech.refused) expect(phoneSpeechCommandSchema.safeParse((m as { c?: unknown }).c).success, JSON.stringify(m)).toBe(false);
  // Every command a phone acts on has a vector.
  expect(new Set(host.speech.accepted.map((m) => m.c.t))).toEqual(new Set(['prepare', 'start', 'context', 'stop', 'cancel', 'mute', 'unmute', 'play', 'playEnd', 'stopPlayback', 'say', 'voices']));
});

test('voice views as phones get them: the session as id, every optional field in at least one, and off as null', () => {
  const { host } = buildVoiceVectors();
  const views = host.voice.map((m) => m.view);
  expect(views).toContain(null);
  const on = views.filter((v): v is NonNullable<typeof v> => v !== null);
  for (const v of on) {
    expect(v).not.toHaveProperty('terminalId');
    expect(v).toHaveProperty('id');
  }
  const keys = new Set(on.flatMap((v) => Object.keys(v)));
  for (const k of ['saying', 'halfDuplex', 'fellBack', 'device', 'paused']) expect(keys, k).toContain(k);
  const dialogs = on.flatMap((v) => (v.dialog ? [v.dialog] : []));
  expect(dialogs.some((d) => d.question !== undefined && d.spoken !== undefined && d.options.some((o) => o.field))).toBe(true);
  expect(new Set(on.map((v) => v.phase))).toEqual(new Set(['starting', 'listening', 'hearing', 'thinking', 'speaking']));
});
