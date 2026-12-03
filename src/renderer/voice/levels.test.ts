import { afterEach, expect, test, vi } from 'vitest';
import type { VoiceLevel } from '@shared/api';
import { voiceLevels, watchVoiceLevels } from './levels';

function page() {
  const listeners = new Set<(l: VoiceLevel) => void>();
  const off = vi.fn();
  vi.stubGlobal('window', { atelier: { on: { voiceLevel: (cb: (l: VoiceLevel) => void) => { listeners.add(cb); return () => { off(); listeners.delete(cb); }; } } } });
  return { send: (l: VoiceLevel) => { for (const cb of [...listeners]) cb(l); }, listeners, off };
}
afterEach(() => { vi.unstubAllGlobals(); });

test('the levels are read from a getter the blob reads every frame, and fall silent when the last view stops watching', () => {
  const p = page();
  expect(voiceLevels()).toEqual({ you: 0, voice: 0 });
  const stop = watchVoiceLevels();
  p.send({ you: 0.4, voice: 0.1 });
  expect(voiceLevels()).toEqual({ you: 0.4, voice: 0.1 });
  stop();
  expect(p.off).toHaveBeenCalledTimes(1);
  expect(voiceLevels()).toEqual({ you: 0, voice: 0 });
  p.send({ you: 1, voice: 1 });
  expect(voiceLevels()).toEqual({ you: 0, voice: 0 });
});

test('one subscription serves every view that watches, and a stop twice does not end the others\' watch', () => {
  const p = page();
  const a = watchVoiceLevels();
  const b = watchVoiceLevels();
  expect(p.listeners.size).toBe(1);
  a();
  a();
  expect(p.listeners.size).toBe(1);
  p.send({ you: 0.2, voice: 0.3 });
  expect(voiceLevels()).toEqual({ you: 0.2, voice: 0.3 });
  b();
  expect(p.listeners.size).toBe(0);
});
