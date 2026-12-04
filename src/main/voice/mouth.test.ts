import { describe, expect, test } from 'vitest';
import type { SpeechEvent } from '../../shared/speech/protocol';
import type { VoiceIO } from './io';
import { Mouth, type MouthProvider } from './mouth';
import { TtsFailure } from './tts-eleven';

type Call = { m: string; id?: string; text?: string; voice?: string; bytes?: number };

function fakeIO() {
  const calls: Call[] = [];
  const listeners = new Set<(e: SpeechEvent) => void>();
  const io: VoiceIO = {
    start: async () => {}, stop: () => {}, running: () => true, mute: () => {}, context: () => {}, voices: async () => [], cue: () => {},
    play: (id, pcm) => { calls.push({ m: 'play', id, bytes: pcm.length }); },
    playEnd: (id) => { calls.push({ m: 'playEnd', id }); },
    stopPlayback: () => { calls.push({ m: 'stopPlayback' }); },
    say: (id, text, voice) => { calls.push({ m: 'say', id, text, voice }); },
    on: (l) => { listeners.add(l); return () => { listeners.delete(l); }; }
  };
  return { io, calls, emit: (e: SpeechEvent) => listeners.forEach((l) => l(e)) };
}

const tick = () => new Promise((r) => setTimeout(r, 5));
const until = async (f: () => boolean) => { for (let i = 0; i < 400 && !f(); i++) await tick(); if (!f()) throw new Error('timeout'); };

type Speak = (text: string, o: { voice: string; previous?: string; next?: string }, signal: AbortSignal) => AsyncIterable<Uint8Array>;
const eleven = (speak: Speak, voice = 'v1'): MouthProvider => ({ kind: 'eleven', tts: { speak: speak as never }, voice, model: 'eleven_flash_v2_5' });
const audio = (n = 4) => new Uint8Array(n);
async function* one(n = 4) { yield audio(n); }

describe('Mouth', () => {
  test('a name written with underscores is said as words, to the service and to the Mac\'s voice alike', async () => {
    const f = fakeIO();
    const asked: { text: string; previous?: string; next?: string }[] = [];
    const m = new Mouth({ io: f.io, lang: 'en', log: () => {}, onFallback: () => {}, provider: () => eleven((t, o) => { asked.push({ text: t, previous: o.previous, next: o.next }); return one(); }) });
    m.speak('I need add_extra_credits on acme__admin.');
    m.speak('Then snake_case_name again.');
    await until(() => asked.length === 2);
    expect(asked.map((a) => a.text)).toEqual(['I need add extra credits on acme admin.', 'Then snake case name again.']);
    expect(asked[0]!.next).toBe('Then snake case name again.');
    const s = fakeIO();
    const mac = new Mouth({ io: s.io, lang: 'en', log: () => {}, onFallback: () => {}, provider: () => ({ kind: 'system', voice: '' }) });
    mac.speak('Using add_extra_credits.');
    await until(() => s.calls.some((c) => c.m === 'say'));
    expect(s.calls.find((c) => c.m === 'say')!.text).toBe('Using add extra credits.');
  });

  test('clauses are requested in order, the second while the first plays', async () => {
    const f = fakeIO();
    const asked: string[] = [];
    const m = new Mouth({ io: f.io, lang: 'en', log: () => {}, onFallback: () => {}, provider: () => eleven((t) => { asked.push(t); return one(); }) });
    m.speak('First clause.');
    m.speak('Second clause.');
    // No `played` ever arrives: the first is still playing when the second is asked for.
    await until(() => asked.length === 2);
    expect(asked).toEqual(['First clause.', 'Second clause.']);
    expect(f.calls.filter((c) => c.m === 'play').map((c) => c.id)).toEqual(['mouth-1', 'mouth-2']);
    expect(m.speaking()).toBe(true);
    f.emit({ t: 'played', id: 'mouth-1' });
    f.emit({ t: 'played', id: 'mouth-2' });
    await until(() => !m.speaking());
  });

  test('a clause is asked for with the one heard just before it and the one waiting after it; a pause or a hush starts afresh', async () => {
    const f = fakeIO();
    let t = 0;
    const asked: { text: string; previous?: string; next?: string }[] = [];
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {}, now: () => t,
      provider: () => eleven((text, o) => { const c = o as { previous?: string; next?: string }; asked.push({ text, previous: c.previous, next: c.next }); return one(); })
    });
    m.speak('One.'); m.speak('Two.'); m.speak('Three.');
    await until(() => asked.length === 3);
    expect(asked).toEqual([
      { text: 'One.', previous: undefined, next: 'Two.' },
      { text: 'Two.', previous: 'One.', next: 'Three.' },
      { text: 'Three.', previous: 'Two.', next: undefined }
    ]);
    // Heard a moment ago: the next sentence carries on from it.
    for (const id of ['mouth-1', 'mouth-2', 'mouth-3']) f.emit({ t: 'played', id });
    t += 800;
    m.speak('Four.');
    await until(() => asked.length === 4);
    expect(asked[3]).toEqual({ text: 'Four.', previous: 'Three.', next: undefined });
    // A pause: what comes after it starts afresh.
    f.emit({ t: 'played', id: 'mouth-4' });
    t += 1500;
    m.speak('Five.');
    await until(() => asked.length === 5);
    expect(asked[4]).toEqual({ text: 'Five.', previous: undefined, next: undefined });
    // A hush, even right after a sentence ended: what follows a barge-in starts afresh.
    f.emit({ t: 'played', id: 'mouth-5' });
    t += 200;
    m.hush();
    m.speak('Six.');
    await until(() => asked.length === 6);
    expect(asked[5]).toEqual({ text: 'Six.', previous: undefined, next: undefined });
  });

  test('a clause that brought no audio is not carried on from: it was never heard', async () => {
    const f = fakeIO();
    const asked: { text: string; previous?: string }[] = [];
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {},
      provider: () => eleven((text, o) => { asked.push({ text, previous: o.previous }); return text === 'Silent.' ? (async function* () { /* no audio */ })() : one(); })
    });
    m.speak('Silent.');
    await until(() => asked.length === 1 && !m.speaking());
    m.speak('Heard.');
    await until(() => asked.length === 2);
    expect(asked[1]).toEqual({ text: 'Heard.', previous: undefined });
  });

  test('onPlaying runs once the clause\'s own audio starts playing, never for a clause hushed first; the system voice too', async () => {
    const f = fakeIO();
    const started: string[] = [];
    let fail = false;
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {},
      provider: () => eleven(() => (fail ? (async function* () { throw new TtsFailure('network'); })() : one()))
    });
    m.speak('First.', { onPlaying: () => started.push('first') });
    m.speak('Second.', { onPlaying: () => started.push('second') });
    await until(() => f.calls.filter((c) => c.m === 'play').length === 2);
    expect(started).toEqual([]);
    f.emit({ t: 'playing', id: 'mouth-1' });
    f.emit({ t: 'playing', id: 'mouth-1' });
    expect(started).toEqual(['first']);
    m.hush();
    f.emit({ t: 'playing', id: 'mouth-2' });
    expect(started).toEqual(['first']);
    // The service fails: the clause goes to the system voice, which carries its callback.
    fail = true;
    m.speak('Third.', { onPlaying: () => started.push('third') });
    await until(() => f.calls.some((c) => c.m === 'say'));
    f.emit({ t: 'playing', id: f.calls.find((c) => c.m === 'say')!.id! });
    expect(started).toEqual(['first', 'third']);
  });

  test('onPlayed runs once the clause has all been heard, never for one hushed while it plays; the system voice too', async () => {
    const f = fakeIO();
    const heard: string[] = [];
    let fail = false;
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {},
      provider: () => eleven(() => (fail ? (async function* () { throw new TtsFailure('network'); })() : one()))
    });
    m.speak('First.', { onPlayed: () => heard.push('first') });
    await until(() => f.calls.some((c) => c.m === 'playEnd'));
    f.emit({ t: 'playing', id: 'mouth-1' });
    expect(heard).toEqual([]);
    f.emit({ t: 'played', id: 'mouth-1' });
    f.emit({ t: 'played', id: 'mouth-1' });
    expect(heard).toEqual(['first']);
    // Cut while it plays: the helper still answers `played` for it, and that is no hearing.
    m.speak('Second.', { onPlayed: () => heard.push('second') });
    await until(() => f.calls.filter((c) => c.m === 'play').length === 2);
    f.emit({ t: 'playing', id: 'mouth-2' });
    m.hush();
    f.emit({ t: 'played', id: 'mouth-2' });
    expect(heard).toEqual(['first']);
    fail = true;
    m.speak('Third.', { onPlayed: () => heard.push('third') });
    await until(() => f.calls.some((c) => c.m === 'say'));
    f.emit({ t: 'played', id: f.calls.find((c) => c.m === 'say')!.id! });
    expect(heard).toEqual(['first', 'third']);
  });

  test('hush stops playback and the rest of the queue is never requested', async () => {
    const f = fakeIO();
    const asked: string[] = [];
    let signal: AbortSignal | null = null;
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {},
      provider: () => eleven((t, _o, s) => {
        asked.push(t); signal = s;
        return (async function* () { yield audio(); await new Promise<void>((r) => s.addEventListener('abort', () => r())); })();
      })
    });
    m.speak('One.'); m.speak('Two.'); m.speak('Three.');
    await until(() => f.calls.some((c) => c.m === 'play'));
    m.hush();
    expect(f.calls.at(-1)).toEqual({ m: 'stopPlayback' });
    expect(signal!.aborted).toBe(true);
    await tick(); await tick();
    expect(asked).toEqual(['One.']);
    expect(m.speaking()).toBe(false);
    m.speak('Four.');
    await until(() => asked.length === 2);
    expect(asked[1]).toBe('Four.');
  });

  test('a 401 mid-sentence: the rest is said by the system voice, onFallback once', async () => {
    const f = fakeIO();
    const asked: string[] = [];
    const codes: string[] = [];
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: (c) => codes.push(c),
      provider: () => eleven((t) => { asked.push(t); return (async function* () { yield* []; throw new TtsFailure('key-rejected'); })(); })
    });
    m.speak('One.'); m.speak('Two.'); m.speak('Three.');
    await until(() => f.calls.filter((c) => c.m === 'say').length === 3);
    expect(f.calls.filter((c) => c.m === 'say').map((c) => c.text)).toEqual(['One.', 'Two.', 'Three.']);
    expect(f.calls.filter((c) => c.m === 'say').every((c) => c.voice === 'en-US')).toBe(true);
    expect(asked).toEqual(['One.']);
    expect(codes).toEqual(['key-rejected']);
  });

  test('the notice of a fallback is heard first: before the clause that failed and the rest of the reply', async () => {
    const f = fakeIO();
    let m!: Mouth;
    m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => { m.speak('Switching voices.', { urgent: true, first: true }); },
      provider: () => eleven(() => (async function* () { yield* []; throw new TtsFailure('network'); })())
    });
    const heard: string[] = [];
    m.speak('One.', { onPlayed: () => heard.push('one') }); m.speak('Two.'); m.speak('Three.');
    await until(() => f.calls.filter((c) => c.m === 'say').length === 4);
    expect(f.calls.filter((c) => c.m === 'say').map((c) => c.text)).toEqual(['Switching voices.', 'One.', 'Two.', 'Three.']);
    // The clause said again keeps what it reports: heard once its own audio has played.
    f.emit({ t: 'played', id: f.calls.filter((c) => c.m === 'say')[1]!.id! });
    expect(heard).toEqual(['one']);
  });

  test('a clause asked to go first is said before what waits, not after it', async () => {
    const f = fakeIO();
    const m = new Mouth({ io: f.io, lang: 'en', log: () => {}, onFallback: () => {}, provider: () => ({ kind: 'system', voice: '' }) });
    // The first clause is already on its way when the other two are queued.
    m.speak('One.');
    await until(() => f.calls.some((c) => c.m === 'say'));
    m.speak('Two.'); m.speak('Now.', { first: true });
    await until(() => f.calls.filter((c) => c.m === 'say').length === 3);
    expect(f.calls.filter((c) => c.m === 'say').map((c) => c.text)).toEqual(['One.', 'Now.', 'Two.']);
  });

  test('a rate limit or a network failure falls back too', async () => {
    for (const code of ['rate-limited', 'network'] as const) {
      const f = fakeIO();
      const codes: string[] = [];
      const m = new Mouth({
        io: f.io, lang: 'en', log: () => {}, onFallback: (c) => codes.push(c),
        provider: () => eleven(() => (async function* () { yield* []; throw new TtsFailure(code); })())
      });
      m.speak('One.');
      await until(() => f.calls.some((c) => c.m === 'say'));
      expect(codes).toEqual([code]);
    }
  });

  test('a sentence asked for again after a rate limit keeps the sentence before it as its context', async () => {
    const f = fakeIO();
    const asked: { text: string; previous?: string }[] = [];
    let release: (() => void) | null = null;
    let limited = false;
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {},
      provider: () => eleven((text, o, signal) => {
        asked.push({ text, previous: o.previous });
        if (text === 'Cut.') return (async function* () { await new Promise<void>((r) => { release = r; }); if (!signal.aborted) yield audio(); })();
        if (text === 'Two.' && !limited) { limited = true; return (async function* () { yield* []; throw new TtsFailure('rate-limited'); })(); }
        return one();
      })
    });
    m.speak('Cut.');
    await until(() => asked.length === 1);
    m.hush();
    m.speak('One.'); m.speak('Two.');
    await until(() => asked.length === 3);
    release!();
    await until(() => asked.length === 4);
    expect(asked.slice(1)).toEqual([{ text: 'One.', previous: undefined }, { text: 'Two.', previous: 'One.' }, { text: 'Two.', previous: 'One.' }]);
  });

  test('a rate limit while a hushed request still waits for its headers: the sentence waits for it to close and is asked once more', async () => {
    for (const limits of [1, 2]) {
      const f = fakeIO();
      const codes: string[] = [];
      const asked: string[] = [];
      let release: (() => void) | null = null;
      let left = limits;
      const m = new Mouth({
        io: f.io, lang: 'en', log: () => {}, onFallback: (c) => codes.push(c),
        provider: () => eleven((t, _o, signal) => {
          asked.push(t);
          // The request cut by the hush: its headers come only later (they carry what it is deleted by), so it stays open.
          if (t === 'Cut.') return (async function* () { await new Promise<void>((r) => { release = r; }); if (!signal.aborted) yield audio(); })();
          if (left-- > 0) return (async function* () { yield* []; throw new TtsFailure('rate-limited'); })();
          return one();
        })
      });
      m.speak('Cut.');
      await until(() => asked.length === 1);
      m.hush();
      m.speak('Next.');
      await until(() => asked.length === 2);
      await tick(); await tick();
      // Over the service's limit because of our own held request: nothing falls back, nothing is asked again yet.
      expect(codes, `limits ${limits}`).toEqual([]);
      expect(f.calls.some((c) => c.m === 'say')).toBe(false);
      expect(asked).toEqual(['Cut.', 'Next.']);
      release!();
      if (limits === 1) {
        // Once it closed, the sentence is asked for again, and plays.
        await until(() => f.calls.some((c) => c.m === 'play'));
        expect(asked).toEqual(['Cut.', 'Next.', 'Next.']);
        expect(codes).toEqual([]);
      } else {
        // Limited again: the Mac's voice takes over, once.
        await until(() => f.calls.some((c) => c.m === 'say'));
        expect(asked).toEqual(['Cut.', 'Next.', 'Next.']);
        expect(codes).toEqual(['rate-limited']);
        expect(f.calls.filter((c) => c.m === 'say').map((c) => c.text)).toEqual(['Next.']);
      }
    }
  });

  test('a mid-stream failure silences what played and says every unfinished clause again, in order, once', async () => {
    const f = fakeIO();
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {},
      provider: () => eleven((t) => (async function* () { yield audio(); if (t === 'Two.') throw new TtsFailure('network'); })())
    });
    m.speak('One.'); m.speak('Two.'); m.speak('Three.');
    await until(() => f.calls.filter((c) => c.m === 'say').length === 3);
    const names = f.calls.map((c) => c.m);
    expect(names.indexOf('stopPlayback')).toBeGreaterThan(names.lastIndexOf('play'));
    expect(names.indexOf('stopPlayback')).toBeLessThan(names.indexOf('say'));
    expect(f.calls.filter((c) => c.m === 'say').map((c) => c.text)).toEqual(['One.', 'Two.', 'Three.']);
  });

  test('after a fallback the system voice is the session language, or the configured system voice', async () => {
    const f = fakeIO();
    const m = new Mouth({ io: f.io, lang: 'it', log: () => {}, onFallback: () => {}, provider: () => eleven(() => (async function* () { yield* []; throw new TtsFailure('key-rejected'); })()) });
    m.speak('Uno.');
    await until(() => f.calls.some((c) => c.m === 'say'));
    expect(f.calls.find((c) => c.m === 'say')!.voice).toBe('it-IT');
    const g = fakeIO();
    const s = new Mouth({ io: g.io, lang: 'it', log: () => {}, onFallback: () => {}, provider: () => ({ kind: 'system', voice: '' }) });
    s.speak('Uno.');
    await until(() => g.calls.some((c) => c.m === 'say'));
    expect(g.calls[0]!.voice).toBe('it-IT');
  });

  test('a stream that stalls is a network failure', async () => {
    const f = fakeIO();
    const codes: string[] = [];
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: (c) => codes.push(c), stallMs: 30,
      provider: () => eleven(() => (async function* () { await new Promise(() => {}); yield audio(); })())
    });
    m.speak('One.');
    await until(() => f.calls.some((c) => c.m === 'say'));
    expect(codes).toEqual(['network']);
  });

  test('a chunk yielded after hush never reaches play', async () => {
    const f = fakeIO();
    let release: () => void = () => {};
    const m = new Mouth({
      io: f.io, lang: 'en', log: () => {}, onFallback: () => {},
      provider: () => eleven(() => (async function* () { yield audio(); await new Promise<void>((r) => { release = r; }); yield audio(); })())
    });
    m.speak('One.');
    await until(() => f.calls.some((c) => c.m === 'play'));
    m.hush();
    release();
    await tick(); await tick();
    expect(f.calls.filter((c) => c.m === 'play').length).toBe(1);
  });

  test('a routine sentence 25 s old is dropped; an urgent one is said', async () => {
    const f = fakeIO();
    const asked: string[] = [];
    const m = new Mouth({ io: f.io, lang: 'en', log: () => {}, onFallback: () => {}, now: () => 100_000, provider: () => eleven((t) => { asked.push(t); return one(); }) });
    m.speak('Routine.', { at: 75_000 });
    m.speak('Urgent.', { urgent: true, at: 75_000 });
    m.speak('Fresh.', { at: 95_000 });
    await until(() => asked.length === 2);
    await tick();
    expect(asked).toEqual(['Urgent.', 'Fresh.']);
  });

  test('a chunk ending inside a sample keeps its odd byte for the next one', async () => {
    const f = fakeIO();
    const m = new Mouth({ io: f.io, lang: 'en', log: () => {}, onFallback: () => {}, provider: () => eleven(() => (async function* () { yield audio(5); yield audio(4); })()) });
    m.speak('One.');
    await until(() => f.calls.some((c) => c.m === 'playEnd'));
    expect(f.calls.filter((c) => c.m === 'play').map((c) => c.bytes)).toEqual([4, 4]);
  });
});
