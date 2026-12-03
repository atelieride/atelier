import { expect, test } from 'vitest';
import { CUE_RATE, cue, type CueKind } from './cues';

const KINDS: CueKind[] = ['start', 'stop', 'mute', 'unmute'];
const samples = (b: Uint8Array) => new Int16Array(b.buffer, b.byteOffset, b.length / 2);

test('every cue is whole 16-bit samples, short, audible and not clipped', () => {
  for (const k of KINDS) {
    const b = cue(k);
    expect(b.length % 2).toBe(0);
    const s = samples(b);
    expect(s.length / CUE_RATE).toBeGreaterThan(0.05);
    expect(s.length / CUE_RATE).toBeLessThan(0.5);
    const peak = Math.max(...Array.from(s, Math.abs));
    expect(peak).toBeGreaterThan(2000);
    expect(peak).toBeLessThan(20000);
  }
});

test('a cue starts and ends at silence, so it does not click', () => {
  for (const k of KINDS) {
    const s = samples(cue(k));
    expect(Math.abs(s[0]!)).toBeLessThan(50);
    expect(Math.abs(s[s.length - 1]!)).toBeLessThan(50);
  }
});

test('the four cues differ from one another', () => {
  const seen = new Set(KINDS.map((k) => Buffer.from(cue(k)).toString('base64')));
  expect(seen.size).toBe(4);
});
