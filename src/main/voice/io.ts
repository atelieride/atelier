import { PLAY_PCM_MAX, type SpeechEvent } from '../../shared/speech/protocol';
import type { SpeechHelper } from '../speech/helper';

// The voice mode's door to the audio: the microphone with its sentences, and the speakers. The helper-backed
// implementation is the only one the app uses; tests put a fake in its place.

export interface VoiceIO {
  /**
   * Loads the recognizer, sends the context words and opens the microphone. Resolves once the helper is listening;
   * rejects when the language can't be prepared or the helper reports an error before that.
   */
  start(o: { locale: string; voiceProcessing: boolean; words?: string[] }): Promise<void>;
  stop(): void;
  /** Closes or reopens the microphone for real; capture stays running and playback goes on. */
  mute(muted: boolean): void;
  play(id: string, pcm: Uint8Array, rate: number): void;
  playEnd(id: string): void;
  stopPlayback(): void;
  say(id: string, text: string, voice: string): void;
  context(words: string[]): void;
  on(listener: (e: SpeechEvent) => void): () => void;
}

/** Silence after the last speech that ends a sentence, in ms: short when the words end it, longer otherwise. */
const EOU = { min: 500, max: 800 };
/** The most raw bytes whose base64 form fits one `play`; a multiple of 3 (no padding) and of 2 (whole samples). */
export const PLAY_CHUNK_BYTES = Math.floor(PLAY_PCM_MAX / 4) * 3;

export function helperVoiceIO(helper: SpeechHelper): VoiceIO {
  return {
    async start(o) {
      const ready = await helper.prepare(o.locale, []);
      if (ready !== 'ready') throw new Error(`speech helper not ready: ${ready}`);
      await new Promise<void>((resolve, reject) => {
        const off = helper.on((e) => {
          if (e.t === 'listening') { off(); resolve(); }
          else if (e.t === 'error') { off(); reject(new Error(`speech helper error: ${e.code}`)); }
        });
        if (o.words?.length) helper.send({ t: 'context', words: o.words });
        helper.send({ t: 'start', mode: 'voice', voiceProcessing: o.voiceProcessing, eou: EOU });
      });
    },
    stop: () => helper.send({ t: 'stop' }),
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
    on: (l) => helper.on(l)
  };
}
