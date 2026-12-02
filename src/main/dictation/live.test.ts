import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { LiveDictationEvent } from '@shared/dictation';
import type { SpeechCommand, SpeechErrorCode, SpeechEvent } from '@shared/speech/protocol';
import type { SpeechHelper } from '../speech/helper';
import { LiveDictation, levelOf } from './live';

/** The speech helper as a live dictation sees it: the commands it was sent, and events played by the test. */
class FakeHelper implements Pick<SpeechHelper, 'on' | 'send' | 'prepare' | 'capturing' | 'quit'> {
  sent: SpeechCommand[] = [];
  prepared: string[] = [];
  quits = 0;
  /** What a prepare answers; with `hold`, it waits for the test to call `loaded`. */
  answer: 'ready' | SpeechErrorCode = 'ready';
  hold = false;
  loaded: ((r: 'ready' | SpeechErrorCode) => void) | null = null;
  private listeners = new Set<(e: SpeechEvent) => void>();
  private isCapturing = false;
  on(l: (e: SpeechEvent) => void): () => void { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  send(c: SpeechCommand): void { this.sent.push(c); }
  prepare(locale: string): Promise<'ready' | SpeechErrorCode> {
    this.prepared.push(locale);
    if (!this.hold) return Promise.resolve(this.answer);
    return new Promise((r) => { this.loaded = r; });
  }
  capturing(): boolean { return this.isCapturing; }
  quit(): void { this.quits++; this.isCapturing = false; }
  emit(...events: SpeechEvent[]): void {
    for (const e of events) {
      if (e.t === 'listening') this.isCapturing = true;
      if (e.t === 'stopped' || (e.t === 'error' && (e.code === 'mic-lost' || e.code === 'internal'))) this.isCapturing = false;
      for (const l of [...this.listeners]) l(e);
    }
  }
  listening(): number { return this.listeners.size; }
}

const LIMIT = 5000;
let h: FakeHelper;
let live: LiveDictation;
let got: LiveDictationEvent[];
const send = (e: LiveDictationEvent) => { got.push(e); };
const ended = () => got.filter((e) => e.kind === 'ended');

beforeEach(() => {
  vi.useFakeTimers();
  h = new FakeHelper();
  live = new LiveDictation(h as unknown as SpeechHelper, LIMIT);
  got = [];
});
afterEach(() => { vi.useRealTimers(); });

test('level: -60 dB and below is silence, -10 dB and above is full, linear between', () => {
  expect(levelOf(-160)).toBe(0);
  expect(levelOf(-60)).toBe(0);
  expect(levelOf(-35)).toBeCloseTo(0.5);
  expect(levelOf(-10)).toBe(1);
  expect(levelOf(0)).toBe(1);
});

test('start loads the language, then sends the words as context, then start; the helper\'s events reach the window as level, pending, firm and ended', async () => {
  expect(await live.start(send, 'it-IT', ['Atelier', 'CLAUDE.md', 'Claude'])).toEqual({ ok: true });
  expect(h.prepared).toEqual(['it-IT']);
  expect(h.sent).toEqual([{ t: 'context', words: ['Atelier', 'CLAUDE.md', 'Claude'] }, { t: 'start', mode: 'dictation' }]);
  expect(live.active()).toBe(true);
  h.emit(
    { t: 'mic', device: 'Mic', rate: 48000 }, { t: 'listening' }, { t: 'level', db: -35 },
    { t: 'volatile', text: 'apri una' }, { t: 'final', text: 'Apri una pull request.' }, { t: 'micRestarted' }
  );
  live.stop();
  expect(h.sent.at(-1)).toEqual({ t: 'stop' });
  expect(live.active()).toBe(true);
  h.emit({ t: 'final', text: 'E basta.' }, { t: 'stopped', cancelled: false });
  expect(got).toEqual([
    { kind: 'level', level: 0.5 }, { kind: 'pending', text: 'apri una' }, { kind: 'firm', text: 'Apri una pull request.' },
    { kind: 'firm', text: 'E basta.' }, { kind: 'ended', cancelled: false }
  ]);
  expect(live.active()).toBe(false);
  expect(h.listening()).toBe(0);
});

test('one live dictation at a time: a second start is busy and sends nothing', async () => {
  await live.start(send, 'it-IT', []);
  const before = h.sent.length;
  expect(await live.start(() => {}, 'it-IT', [])).toEqual({ ok: false, reason: 'busy' });
  expect(h.sent).toHaveLength(before);
  expect(h.prepared).toEqual(['it-IT']);
});

test('Esc and a quick restart: the helper still capturing for the cancelled dictation is no reason for busy', async () => {
  await live.start(send, 'it-IT', []);
  h.emit({ t: 'listening' });
  live.cancel();
  // The helper has not said stopped yet: it answers commands in order, so the new start simply follows the cancel.
  expect(await live.start(() => {}, 'it-IT', [])).toEqual({ ok: true });
  expect(h.sent.map((c) => c.t)).toEqual(['context', 'start', 'cancel', 'context', 'start']);
});

test('the length limit stops it as a stop does: the rest arrives, then ended, once', async () => {
  await live.start(send, 'it-IT', []);
  h.emit({ t: 'listening' });
  vi.advanceTimersByTime(LIMIT - 1);
  expect(h.sent.some((c) => c.t === 'stop')).toBe(false);
  vi.advanceTimersByTime(1);
  expect(h.sent.at(-1)).toEqual({ t: 'stop' });
  live.stop();
  expect(h.sent.filter((c) => c.t === 'stop')).toHaveLength(1);
  h.emit({ t: 'final', text: 'Fine.' }, { t: 'stopped', cancelled: false });
  expect(got).toEqual([{ kind: 'firm', text: 'Fine.' }, { kind: 'ended', cancelled: false }]);
});

test('cancel ends it at once with cancelled; what the helper still says afterwards is not this window\'s', async () => {
  await live.start(send, 'it-IT', []);
  h.emit({ t: 'listening' }, { t: 'final', text: 'Tenuto.' });
  live.cancel();
  expect(h.sent.at(-1)).toEqual({ t: 'cancel' });
  expect(got).toEqual([{ kind: 'firm', text: 'Tenuto.' }, { kind: 'ended', cancelled: true }]);
  expect(live.active()).toBe(false);
  h.emit({ t: 'volatile', text: 'dopo' }, { t: 'stopped', cancelled: true });
  live.cancel();
  live.stop();
  expect(ended()).toHaveLength(1);
  expect(got).toHaveLength(2);
});

test('an error from the helper ends it: error, then ended, once; the helper is told to cancel so a queued start never opens the mic for nobody', async () => {
  for (const code of ['mic-denied', 'mic-lost', 'internal'] as const) {
    got = [];
    h.sent = [];
    await live.start(send, 'it-IT', []);
    h.emit({ t: 'error', code, text: 'x' });
    expect(got).toEqual([{ kind: 'error', code }, { kind: 'ended', cancelled: false }]);
    expect(h.sent.at(-1)).toEqual({ t: 'cancel' });
    expect(live.active()).toBe(false);
    h.emit({ t: 'stopped', cancelled: true });
    expect(ended()).toHaveLength(1);
  }
});

test('busy: the start was refused, the capture running is someone else\'s and is left alone', async () => {
  await live.start(send, 'it-IT', []);
  h.emit({ t: 'error', code: 'busy', text: 'already capturing' });
  expect(got).toEqual([{ kind: 'error', code: 'busy' }, { kind: 'ended', cancelled: false }]);
  expect(h.sent.some((c) => c.t === 'cancel')).toBe(false);
});

test('an error naming a language answers a prepare or an install: the dictation goes on', async () => {
  await live.start(send, 'it-IT', []);
  h.emit({ t: 'listening' }, { t: 'error', code: 'locale-unsupported', text: 'x', locale: 'xx-XX' }, { t: 'final', text: 'Ancora qui.' });
  expect(got).toEqual([{ kind: 'firm', text: 'Ancora qui.' }]);
  expect(live.active()).toBe(true);
});

test('the helper dying mid-dictation (its error internal) ends it once; the next start works', async () => {
  await live.start(send, 'it-IT', []);
  h.emit({ t: 'listening' }, { t: 'final', text: 'Prima.' }, { t: 'error', code: 'internal', text: 'The speech helper stopped.' });
  expect(got).toEqual([{ kind: 'firm', text: 'Prima.' }, { kind: 'error', code: 'internal' }, { kind: 'ended', cancelled: false }]);
  expect(await live.start(send, 'it-IT', [])).toEqual({ ok: true });
});

test('a helper that never answers a start, or a stop, ends it after 10 s with an error and is replaced', async () => {
  live = new LiveDictation(h as unknown as SpeechHelper, 600_000);
  await live.start(send, 'it-IT', []);
  vi.advanceTimersByTime(9_999);
  expect(got).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(got).toEqual([{ kind: 'error', code: 'internal' }, { kind: 'ended', cancelled: false }]);
  expect(h.quits).toBe(1);
  expect(live.active()).toBe(false);

  got = [];
  await live.start(send, 'it-IT', []);
  h.emit({ t: 'listening' });
  vi.advanceTimersByTime(60_000);
  expect(got).toEqual([]);
  live.stop();
  vi.advanceTimersByTime(10_000);
  expect(got).toEqual([{ kind: 'error', code: 'internal' }, { kind: 'ended', cancelled: false }]);
  expect(h.quits).toBe(2);
  h.emit({ t: 'stopped', cancelled: false });
  expect(ended()).toHaveLength(1);
});

// The language can take seconds to load (a helper that quit while idle starts again and loads its model): the dictation
// exists, and can be stopped or cancelled, from the first moment.
test('cancel while the language loads: the mic never opens, one ended', async () => {
  h.hold = true;
  const started = live.start(send, 'it-IT', ['Atelier']);
  expect(live.active()).toBe(true);
  live.cancel();
  expect(await started).toEqual({ ok: true });
  expect(got).toEqual([{ kind: 'ended', cancelled: true }]);
  expect(live.active()).toBe(false);
  h.loaded!('ready');
  await Promise.resolve();
  h.emit({ t: 'listening' }, { t: 'stopped', cancelled: false });
  expect(h.sent).toEqual([]);
  expect(ended()).toHaveLength(1);
  // The next dictation can start at once.
  h.hold = false;
  expect(await live.start(send, 'it-IT', [])).toEqual({ ok: true });
});

test('stop while the language loads: the start goes once it is loaded, then the stop; the rest arrives, then ended', async () => {
  h.hold = true;
  const started = live.start(send, 'it-IT', ['Atelier']);
  live.stop();
  expect(h.sent).toEqual([]);
  h.loaded!('ready');
  expect(await started).toEqual({ ok: true });
  expect(h.sent).toEqual([{ t: 'context', words: ['Atelier'] }, { t: 'start', mode: 'dictation' }, { t: 'stop' }]);
  h.emit({ t: 'listening' }, { t: 'final', text: 'Breve.' }, { t: 'stopped', cancelled: false });
  expect(got).toEqual([{ kind: 'firm', text: 'Breve.' }, { kind: 'ended', cancelled: false }]);
  vi.advanceTimersByTime(LIMIT * 2);
  expect(h.sent.filter((c) => c.t === 'stop')).toHaveLength(1);
});

test('a prepare that never answers ends after 10 s: error, ended, the helper replaced, nothing sent', async () => {
  h.hold = true;
  const started = live.start(send, 'it-IT', []);
  vi.advanceTimersByTime(9_999);
  expect(got).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(await started).toEqual({ ok: true });
  expect(got).toEqual([{ kind: 'error', code: 'internal' }, { kind: 'ended', cancelled: false }]);
  expect(h.quits).toBe(1);
  expect(h.sent).toEqual([]);
  h.loaded!('internal');
  await Promise.resolve();
  expect(ended()).toHaveLength(1);
});

test('a language that doesn\'t load: not-ready with its code (busy for busy), nothing sent, no ended, no deadline left', async () => {
  h.answer = 'assets-missing';
  expect(await live.start(send, 'it-IT', [])).toEqual({ ok: false, reason: 'not-ready', code: 'assets-missing' });
  h.answer = 'busy';
  expect(await live.start(send, 'it-IT', [])).toEqual({ ok: false, reason: 'busy' });
  expect(live.active()).toBe(false);
  vi.advanceTimersByTime(60_000);
  expect([h.sent, got, h.quits]).toEqual([[], [], 0]);
});

test('what the helper says before the language is loaded belongs to earlier commands, not to this dictation', async () => {
  h.hold = true;
  const started = live.start(send, 'it-IT', []);
  h.emit({ t: 'final', text: 'Vecchio.' }, { t: 'stopped', cancelled: true }, { t: 'error', code: 'internal', text: 'x' });
  h.loaded!('ready');
  await started;
  expect(got).toEqual([]);
  expect(live.active()).toBe(true);
  h.emit({ t: 'listening' }, { t: 'final', text: 'Nuovo.' });
  expect(got).toEqual([{ kind: 'firm', text: 'Nuovo.' }]);
});
