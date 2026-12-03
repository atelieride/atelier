import { PLAY_PCM_MAX, type SpeechEvent } from '../../shared/speech/protocol';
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
  /** Closes or reopens the microphone for real; capture stays running and playback goes on. */
  mute(muted: boolean): void;
  play(id: string, pcm: Uint8Array, rate: number): void;
  playEnd(id: string): void;
  stopPlayback(): void;
  say(id: string, text: string, voice: string): void;
  context(words: string[]): void;
  /** The system voices installed on this Mac, as the helper lists them. */
  voices(): Promise<{ id: string; name: string; lang: string }[]>;
  on(listener: (e: SpeechEvent) => void): () => void;
}

/** Silence after the last speech that ends a sentence, in ms: short when the words end it, longer otherwise. */
const EOU = { min: 500, max: 800 };
/** The most raw bytes whose base64 form fits one `play`; a multiple of 3 (no padding) and of 2 (whole samples). */
export const PLAY_CHUNK_BYTES = Math.floor(PLAY_PCM_MAX / 4) * 3;

/** How long the list of system voices waits for the helper. */
const VOICES_TIMEOUT_MS = 4000;

/** How long a start waits for the helper to say it is listening. */
const START_TIMEOUT_MS = 20000;

export function helperVoiceIO(helper: SpeechHelper, opts: { startTimeoutMs?: number } = {}): VoiceIO {
  const timeoutMs = opts.startTimeoutMs ?? START_TIMEOUT_MS;
  return {
    async start(o) {
      const stopped = () => new Error('the conversation stopped while the microphone was opening');
      const ready = await helper.prepare(o.locale, []);
      if (o.signal?.aborted) throw stopped();
      if (ready !== 'ready') throw new Error(`speech helper not ready: ${ready}`);
      await new Promise<void>((resolve, reject) => {
        // Only what happens after this start was sent answers it.
        let sent = false;
        const done = (f: () => void) => { clearTimeout(timer); off(); o.signal?.removeEventListener('abort', onAbort); f(); };
        // The stop that aborted it already told the helper to stop.
        const onAbort = () => done(() => reject(stopped()));
        o.signal?.addEventListener('abort', onAbort, { once: true });
        const off = helper.on((e) => {
          if (!sent) return;
          if (e.t === 'listening') done(resolve);
          // An error that names another language answers some other request.
          else if (e.t === 'error' && (e.locale === undefined || e.locale === o.locale)) {
            done(() => reject(new Error(`speech helper error: ${e.code}`)));
          }
        });
        const timer = setTimeout(() => {
          done(() => { helper.send({ t: 'stop' }); reject(new Error('speech helper did not start listening')); });
        }, timeoutMs);
        if (o.words?.length) helper.send({ t: 'context', words: o.words });
        sent = true;
        helper.send({ t: 'start', mode: 'voice', voiceProcessing: o.voiceProcessing, eou: EOU });
      });
    },
    stop: () => helper.send({ t: 'stop' }),
    running: () => helper.running(),
    mute: (muted) => helper.send({ t: muted ? 'mute' : 'unmute' }),
    play(id, pcm, rate) {
      const r = rate as 16000 | 22050 | 24000 | 44100;
      // Every piece but the last holds a whole number of samples, so none is cut in half.
      for (let at = 0; at < pcm.length; at += PLAY_CHUNK_BYTES) {
        const piece = Buffer.from(pcm.buffer, pcm.byteOffset + at, Math.min(PLAY_CHUNK_BYTES, pcm.length - at));
        helper.send({ t: 'play', id, pcm: piece.toString('base64'), rate: r });
      }
    },
    playEnd: (id) => helper.send({ t: 'playEnd', id }),
    stopPlayback: () => helper.send({ t: 'stopPlayback' }),
    say: (id, text, voice) => helper.send({ t: 'say', id, text, voice }),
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
