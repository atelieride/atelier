import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { SpeechCommand, SpeechEvent } from '@shared/speech/protocol';
import { phoneVoiceIO, type PhoneSpeechLink } from './voice-io';

/** A phone's channel as the voice sees it: what was sent, and events and the end pushed by the test. */
function fakeLink() {
  const sent: SpeechCommand[] = [];
  const listeners = new Set<(e: SpeechEvent) => void>();
  const closers = new Set<() => void>();
  let open = true;
  const link: PhoneSpeechLink = {
    send: (c) => { if (open) sent.push(c); },
    on: (l) => { listeners.add(l); return () => listeners.delete(l); },
    open: () => open,
    onClose: (l) => { closers.add(l); return () => closers.delete(l); }
  };
  return {
    link, sent,
    emit: (e: SpeechEvent) => { for (const l of [...listeners]) l(e); },
    close: () => { open = false; for (const l of [...closers]) l(); },
    types: () => sent.map((c) => c.t)
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('a start prepares the language, then sends the context and a voice start, and resolves once the phone listens', async () => {
  const f = fakeLink();
  const io = phoneVoiceIO(f.link);
  let done = false;
  const started = io.start({ locale: 'it-IT', voiceProcessing: true, words: ['Atelier'] }).then(() => { done = true; });
  expect(f.sent).toEqual([{ t: 'prepare', locale: 'it-IT', words: [] }]);
  f.emit({ t: 'ready', locale: 'it-IT' });
  expect(f.types()).toEqual(['prepare', 'context', 'start']);
  const start = f.sent[2] as Extract<SpeechCommand, { t: 'start' }>;
  expect(start).toMatchObject({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800, hang: 2500 } });
  expect(start.eou?.trailing).toContain('che');
  await Promise.resolve();
  expect(done).toBe(false);
  f.emit({ t: 'listening' });
  await started;
  expect(io.running()).toBe(true);
});

test('a start fails on the phone\'s error, on a stop while it opens, and when the phone stays silent', async () => {
  const a = fakeLink();
  const failed = phoneVoiceIO(a.link).start({ locale: 'it-IT', voiceProcessing: true });
  a.emit({ t: 'ready', locale: 'it-IT' });
  a.emit({ t: 'error', code: 'mic-denied', text: 'no' });
  await expect(failed).rejects.toThrow(/mic-denied/);

  const b = fakeLink();
  const stop = new AbortController();
  const aborted = phoneVoiceIO(b.link).start({ locale: 'it-IT', voiceProcessing: true, signal: stop.signal });
  stop.abort();
  await expect(aborted).rejects.toThrow(/stopped/);

  const c = fakeLink();
  const silent = phoneVoiceIO(c.link).start({ locale: 'it-IT', voiceProcessing: true });
  const result = expect(silent).rejects.toThrow(/did not start listening/);
  await vi.advanceTimersByTimeAsync(15_000);
  await result;
});

test('a phone installing the speech model keeps the start alive, within three minutes', async () => {
  const f = fakeLink();
  const io = phoneVoiceIO(f.link);
  let outcome: string | null = null;
  void io.start({ locale: 'it-IT', voiceProcessing: true }).then(() => { outcome = 'listening'; }, (e: Error) => { outcome = e.message; });
  for (let i = 1; i <= 10; i++) {
    await vi.advanceTimersByTimeAsync(10_000);
    f.emit({ t: 'assets', locale: 'it-IT', state: 'installing', progress: i / 20 });
  }
  expect(outcome).toBeNull();
  f.emit({ t: 'ready', locale: 'it-IT' });
  f.emit({ t: 'listening' });
  await vi.advanceTimersByTimeAsync(0);
  expect(outcome).toBe('listening');

  const g = fakeLink();
  let late: string | null = null;
  void phoneVoiceIO(g.link).start({ locale: 'it-IT', voiceProcessing: true }).catch((e: Error) => { late = e.message; });
  for (let i = 0; i < 40 && late === null; i++) {
    await vi.advanceTimersByTimeAsync(10_000);
    g.emit({ t: 'assets', locale: 'it-IT', state: 'installing', progress: 0.5 });
  }
  expect(late).toMatch(/did not start listening/);
});

test('the audio, the mute and the words go to the phone as the helper\'s commands', async () => {
  const f = fakeLink();
  const io = phoneVoiceIO(f.link);
  io.play('r1', new Uint8Array(100_000), 24000);
  io.playEnd('r1');
  io.cue('cue-unmute', new Uint8Array(10), 24000);
  io.mute(true, { send: true });
  io.mute(false);
  io.say('r2', 'Ciao', '');
  io.stopPlayback();
  io.context(['Atelier']);
  const plays = f.sent.filter((c): c is Extract<SpeechCommand, { t: 'play' }> => c.t === 'play');
  expect(plays.filter((p) => p.id === 'r1').map((p) => Buffer.from(p.pcm, 'base64').length).reduce((a, b) => a + b, 0)).toBe(100_000);
  expect(plays.every((p) => p.pcm.length <= 64 * 1024)).toBe(true);
  expect(plays.find((p) => p.id === 'cue-unmute')).toMatchObject({ cue: true, rate: 24000 });
  expect(f.sent.filter((c) => c.t !== 'play')).toEqual([
    { t: 'playEnd', id: 'r1' }, { t: 'playEnd', id: 'cue-unmute' }, { t: 'mute', send: true }, { t: 'unmute' },
    { t: 'say', id: 'r2', text: 'Ciao', voice: '' }, { t: 'stopPlayback' }, { t: 'context', words: ['Atelier'] }
  ]);
});

test('the phone\'s voices, or none when it doesn\'t answer', async () => {
  const f = fakeLink();
  const io = phoneVoiceIO(f.link);
  const listed = io.voices();
  f.emit({ t: 'voices', list: [{ id: 'v', name: 'Federica', lang: 'it-IT' }] });
  await expect(listed).resolves.toEqual([{ id: 'v', name: 'Federica', lang: 'it-IT' }]);
  const none = io.voices();
  await vi.advanceTimersByTimeAsync(4000);
  await expect(none).resolves.toEqual([]);
});

test('the phone is lost when its channel ends, or when a reply it owes never ends', async () => {
  const f = fakeLink();
  const io = phoneVoiceIO(f.link);
  const lost = vi.fn();
  io.onLost(lost);
  f.close();
  expect(lost).toHaveBeenCalledTimes(1);
  expect(io.running()).toBe(false);
  f.close();
  expect(lost).toHaveBeenCalledTimes(1);

  const g = fakeLink();
  const quiet = phoneVoiceIO(g.link);
  const hung = vi.fn();
  quiet.onLost(hung);
  const started = quiet.start({ locale: 'it-IT', voiceProcessing: true });
  g.emit({ t: 'ready', locale: 'it-IT' });
  g.emit({ t: 'listening' });
  await started;
  quiet.play('r1', new Uint8Array(48_000), 24000);
  quiet.playEnd('r1');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(hung).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(hung).toHaveBeenCalledTimes(1);
  expect(quiet.running()).toBe(false);
});

test('a reply the phone finished playing late, while saying other things, is not a lost phone', async () => {
  const g = fakeLink();
  const io = phoneVoiceIO(g.link);
  const lost = vi.fn();
  io.onLost(lost);
  const started = io.start({ locale: 'it-IT', voiceProcessing: true });
  g.emit({ t: 'ready', locale: 'it-IT' });
  g.emit({ t: 'listening' });
  await started;
  io.play('r1', new Uint8Array(48_000), 24000);
  io.playEnd('r1');
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(5_000);
    g.emit({ t: 'volatile', text: `parola ${i}` });
  }
  g.emit({ t: 'played', id: 'r1' });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(lost).not.toHaveBeenCalled();
});
