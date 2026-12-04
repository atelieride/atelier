import { PLAY_PCM_MAX, type SpeechCommand, type SpeechEvent } from '../../shared/speech/protocol';
import { HANGING_WORDS } from '../../shared/voice/languages';
import type { SpeechHelper } from '../speech/helper';

// The voice mode's door to the audio: the microphone with its sentences, and the speakers. The helper-backed
// implementation is the only one the app uses; tests put a fake in its place.

export interface VoiceIO {
  /**
   * Loads the recognizer, sends the context words and opens the microphone. Resolves once the helper is listening;
   * rejects when the language can't be prepared or the helper reports an error before that. Once `signal` is aborted
   * (the conversation ended while it was starting) nothing more is sent and it rejects at once: a microphone opened
   * after that would belong to nobody.
   */
  start(o: { locale: string; voiceProcessing: boolean; words?: string[]; signal?: AbortSignal }): Promise<void>;
  stop(): void;
  /** Whether the helper's process is up: with none, there is nothing to play a sound on. */
  running(): boolean;
  /**
   * Closes or reopens the microphone for real; capture stays running and playback goes on. A mute drops the words the
   * person is in the middle of; with `send` (the release of hold-to-talk) it ends their sentence and sends it first.
   */
  mute(muted: boolean, o?: { send?: boolean }): void;
  play(id: string, pcm: Uint8Array, rate: number): void;
  playEnd(id: string): void;
  /** A short sound (a mute, the start), played at once over whatever the voice is saying, with its own `playing`/`played`. */
  cue(id: string, pcm: Uint8Array, rate: number): void;
  stopPlayback(): void;
  say(id: string, text: string, voice: string): void;
  context(words: string[]): void;
  /** The system voices installed on this Mac, as the helper lists them. */
  voices(): Promise<{ id: string; name: string; lang: string }[]>;
  on(listener: (e: SpeechEvent) => void): () => void;
}

/**
 * Silence after the last speech that ends a sentence, in ms: short when the words end it, longer otherwise, and longest
 * when they stop on a word a sentence doesn't end on (the person is thinking how to go on).
 */
const EOU = { min: 500, max: 800, hang: 2500 };
/** The voice's language from a recognizer locale. */
const langOf = (locale: string) => (/^it/i.test(locale) ? 'it' : 'en');
/** The `start` of a voice capture in `locale`: the end-of-utterance timings and the language's hanging words. */
export function voiceStartCommand(locale: string, voiceProcessing: boolean): Extract<SpeechCommand, { t: 'start' }> {
  return { t: 'start', mode: 'voice', voiceProcessing, eou: { ...EOU, trailing: [...HANGING_WORDS[langOf(locale)]] } };
}
/** The most raw bytes whose base64 form fits one `play`; a multiple of 3 (no padding) and of 2 (whole samples). */
export const PLAY_CHUNK_BYTES = Math.floor(PLAY_PCM_MAX / 4) * 3;

/** How long the list of system voices waits for the helper. */
const VOICES_TIMEOUT_MS = 4000;

/** How long a start waits for the helper to say it is listening, the language's load included. */
const START_TIMEOUT_MS = 20000;
/**
 * How long past the end of what was queued a voice may go without its `played`, and how long the helper must then have
 * been silent, before it counts as hung.
 */
const PLAYED_GRACE_MS = 5000;
/**
 * A system voice's sentence is given this long per character: its length is known only once it has been rendered, and
 * speech runs at about 15 characters a second, so this is generous.
 */
const SAY_MS_PER_CHAR = 120;

type Rate = 16000 | 22050 | 24000 | 44100;

/**
 * Whether a conversation's helper still lives while it owes a `played`. The helper plays the voice's streams one after
 * another and the cues on a lane of their own, so each lane's audio is due where the audio queued before it ends, plus
 * its own length, plus `PLAYED_GRACE_MS`. Past that it is only late, not hung, as long as it still says anything (levels
 * as it hears and plays, a mute, a restarted microphone): a mute on a headset rebuilds the engine, which plays the
 * unheard part again and may switch the device's profile, and the reply ends seconds later than its length. Only a
 * helper that has been silent for the whole `PLAYED_GRACE_MS` with a `played` overdue is hung: `hung` runs once.
 *
 * Only a conversation's audio is watched, from its start to its stop: a sample played outside one (Settings › Voice ›
 * Test) may wait behind what the helper does for dictation, and is nobody's reason to kill it.
 */
export class PlayWatch {
  private readonly tails = { voice: 0, cue: 0 };
  private readonly open = new Map<string, { lane: 'voice' | 'cue'; timer: ReturnType<typeof setTimeout> | null }>();
  private off: (() => void) | null = null;
  private watching = false;
  /** When the helper last said anything at all. */
  private heardAt = 0;

  constructor(
    private readonly listen: (l: (e: SpeechEvent) => void) => () => void,
    private readonly hung: () => void,
    private readonly graceMs = PLAYED_GRACE_MS
  ) {}

  /** A conversation starts: what it queues from now on is watched. */
  begin(): void {
    this.watching = true;
  }

  /** `ms` more audio for `id`, queued behind what its lane already holds. */
  queued(id: string, ms: number, lane: 'voice' | 'cue'): void {
    if (!this.watching) return;
    this.follow();
    const now = Date.now();
    this.tails[lane] = Math.max(now, this.tails[lane]) + ms;
    if (!this.open.has(id)) this.open.set(id, { lane, timer: null });
  }

  /** Nothing more comes for `id`: its `played` is due once its lane's queue has played. */
  ended(id: string): void {
    const o = this.open.get(id);
    if (!o) return;
    this.arm(id, Math.max(0, this.tails[o.lane] - Date.now()) + this.graceMs);
  }

  /** The voice was silenced: the helper answers `played` for each of its ids at once (a cue plays on). */
  silenced(): void {
    this.tails.voice = 0;
    for (const [id, o] of this.open) if (o.lane === 'voice') this.arm(id, this.graceMs);
  }

  /** The conversation is over: nothing is watched any more, until the next one begins. */
  clear(): void {
    this.watching = false;
    for (const o of this.open.values()) if (o.timer) clearTimeout(o.timer);
    this.open.clear();
    this.tails.voice = 0;
    this.tails.cue = 0;
    this.off?.();
    this.off = null;
  }

  private arm(id: string, ms: number): void {
    const o = this.open.get(id);
    if (!o) return;
    if (o.timer) clearTimeout(o.timer);
    o.timer = setTimeout(() => {
      if (!this.open.has(id)) return;
      const quiet = Date.now() - this.heardAt;
      if (quiet < this.graceMs) { this.arm(id, this.graceMs - quiet); return; }
      this.clear();
      this.hung();
    }, ms);
  }

  private follow(): void {
    if (this.off) return;
    this.heardAt = Date.now();
    this.off = this.listen((e) => {
      this.heardAt = Date.now();
      if (e.t !== 'played') return;
      const o = this.open.get(e.id);
      if (o?.timer) clearTimeout(o.timer);
      this.open.delete(e.id);
    });
  }
}

export function helperVoiceIO(helper: SpeechHelper, opts: { startTimeoutMs?: number } = {}): VoiceIO {
  const timeoutMs = opts.startTimeoutMs ?? START_TIMEOUT_MS;
  // A helper that stops playing in the middle of a conversation is killed: its death ends the conversation, with a notice.
  const watch = new PlayWatch((l) => helper.on(l), () => helper.kill());
  const send = (id: string, pcm: Uint8Array, rate: number, cue: boolean) => {
    // Every piece but the last holds a whole number of samples, so none is cut in half.
    for (let at = 0; at < pcm.length; at += PLAY_CHUNK_BYTES) {
      const piece = Buffer.from(pcm.buffer, pcm.byteOffset + at, Math.min(PLAY_CHUNK_BYTES, pcm.length - at));
      helper.send({ t: 'play', id, pcm: piece.toString('base64'), rate: rate as Rate, ...(cue ? { cue: true } : {}) });
    }
    watch.queued(id, (pcm.length / 2 / rate) * 1000, cue ? 'cue' : 'voice');
  };
  return {
    start(o) {
      watch.begin();
      const stopped = () => new Error('the conversation stopped while the microphone was opening');
      if (o.signal?.aborted) return Promise.reject(stopped());
      return new Promise<void>((resolve, reject) => {
        // Only what happens after this start was sent answers it.
        let sent = false;
        let over = false;
        let off: (() => void) | null = null;
        const done = (f: () => void) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          off?.();
          o.signal?.removeEventListener('abort', onAbort);
          f();
        };
        // The stop that aborted it already told the helper to stop.
        const onAbort = () => done(() => reject(stopped()));
        o.signal?.addEventListener('abort', onAbort, { once: true });
        // One deadline for the whole start, the language's load included: a helper that hangs anywhere in it is killed
        // (a lease would keep it otherwise), so nothing is left waiting on it.
        const timer = setTimeout(() => done(() => { helper.kill(); reject(new Error('speech helper did not start listening')); }), timeoutMs);
        helper.prepare(o.locale, []).then((ready) => {
          if (over) return;
          if (ready !== 'ready') { done(() => reject(new Error(`speech helper not ready: ${ready}`))); return; }
          off = helper.on((e) => {
            if (!sent) return;
            if (e.t === 'listening') done(resolve);
            // An error that names another language answers some other request.
            else if (e.t === 'error' && (e.locale === undefined || e.locale === o.locale)) {
              done(() => reject(new Error(`speech helper error: ${e.code}`)));
            }
          });
          if (o.words?.length) helper.send({ t: 'context', words: o.words });
          sent = true;
          helper.send(voiceStartCommand(o.locale, o.voiceProcessing));
        }, (e: unknown) => done(() => reject(e instanceof Error ? e : new Error(String(e)))));
      });
    },
    stop: () => { watch.clear(); helper.send({ t: 'stop' }); },
    running: () => helper.running(),
    mute: (muted, m) => helper.send(muted ? { t: 'mute', ...(m?.send ? { send: true } : {}) } : { t: 'unmute' }),
    play: (id, pcm, rate) => send(id, pcm, rate, false),
    playEnd: (id) => { helper.send({ t: 'playEnd', id }); watch.ended(id); },
    cue(id, pcm, rate) {
      send(id, pcm, rate, true);
      helper.send({ t: 'playEnd', id });
      watch.ended(id);
    },
    stopPlayback: () => { helper.send({ t: 'stopPlayback' }); watch.silenced(); },
    say: (id, text, voice) => {
      helper.send({ t: 'say', id, text, voice });
      watch.queued(id, text.length * SAY_MS_PER_CHAR, 'voice');
      watch.ended(id);
    },
    context: (words) => helper.send({ t: 'context', words }),
    voices: () => new Promise((resolve) => {
      // No answer in time is an empty list: the picker then offers only the language's default.
      const done = (list: { id: string; name: string; lang: string }[]) => { clearTimeout(timer); off(); resolve(list); };
      const off = helper.on((e) => { if (e.t === 'voices') done(e.list); });
      const timer = setTimeout(() => done([]), VOICES_TIMEOUT_MS);
      helper.send({ t: 'voices' });
    }),
    on: (l) => helper.on(l)
  };
}
