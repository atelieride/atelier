import { expect, test, vi } from 'vitest';
import type { SpeechEvent } from '@shared/speech/protocol';
import type { VoiceIO } from './io';
import { SwitchIO } from './switch-io';

/** An io that records what it was asked and lets the test push its events. */
function recorder() {
  const calls: string[] = [];
  const listeners = new Set<(e: SpeechEvent) => void>();
  const io: VoiceIO = {
    start: async () => { calls.push('start'); },
    stop: () => calls.push('stop'),
    running: () => true,
    mute: (m) => calls.push(m ? 'mute' : 'unmute'),
    play: (id) => calls.push(`play:${id}`),
    playEnd: (id) => calls.push(`playEnd:${id}`),
    cue: (id) => calls.push(`cue:${id}`),
    stopPlayback: () => calls.push('stopPlayback'),
    say: (id) => calls.push(`say:${id}`),
    context: () => calls.push('context'),
    voices: async () => [{ id: 'v', name: 'V', lang: 'it-IT' }],
    on: (l) => { listeners.add(l); return () => listeners.delete(l); }
  };
  return { io, calls, emit: (e: SpeechEvent) => { for (const l of [...listeners]) l(e); }, listeners: () => listeners.size };
}

test('it passes everything to the io it holds, and its listeners stay across a swap', async () => {
  const a = recorder();
  const b = recorder();
  const s = new SwitchIO(a.io);
  const heard = vi.fn();
  s.on(heard);
  await s.start({ locale: 'it-IT', voiceProcessing: true });
  s.play('r1', new Uint8Array(2), 24000);
  s.playEnd('r1');
  a.emit({ t: 'listening' });
  expect(a.calls).toEqual(['start', 'play:r1', 'playEnd:r1']);
  expect(heard).toHaveBeenCalledWith({ t: 'listening' });
  s.attach(b.io);
  a.emit({ t: 'volatile', text: 'old' });
  b.emit({ t: 'volatile', text: 'new' });
  s.mute(true);
  expect(heard).not.toHaveBeenCalledWith({ t: 'volatile', text: 'old' });
  expect(heard).toHaveBeenCalledWith({ t: 'volatile', text: 'new' });
  expect(b.calls).toEqual(['mute']);
  expect(a.listeners()).toBe(0);
  await expect(s.voices()).resolves.toHaveLength(1);
});

test('holding nothing, it says nothing, hears nothing and is not running', async () => {
  const a = recorder();
  const s = new SwitchIO(a.io);
  const heard = vi.fn();
  s.on(heard);
  s.attach(null);
  s.play('r1', new Uint8Array(2), 24000);
  s.playEnd('r1');
  s.cue('cue-mute', new Uint8Array(2), 24000);
  s.say('r2', 'x', '');
  s.mute(false);
  s.stopPlayback();
  s.stop();
  a.emit({ t: 'listening' });
  expect(a.calls).toEqual([]);
  expect(heard).not.toHaveBeenCalled();
  expect(s.running()).toBe(false);
  await expect(s.voices()).resolves.toEqual([]);
  await expect(s.start({ locale: 'it-IT', voiceProcessing: true })).rejects.toThrow(/no microphone/);
});
