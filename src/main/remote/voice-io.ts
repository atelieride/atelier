// Voice mode's ears and mouth on a paired iPhone: the same `VoiceIO` as the speech helper's, carried over the phone's
// channel. The phone captures, recognizes and ends sentences on the device, and plays what this computer sends; the
// commands and events are the helper's own, so the voice behaves the same wherever it runs.
import type { SpeechCommand, SpeechEvent } from '@shared/speech/protocol';
import { PLAY_CHUNK_BYTES, PlayWatch, voiceStartCommand, type VoiceIO } from '../voice/io';

/** One phone's channel, as voice mode uses it. */
export interface PhoneSpeechLink {
  /** A command for the phone; dropped once the channel is gone. */
  send(c: SpeechCommand): void;
  on(listener: (e: SpeechEvent) => void): () => void;
  open(): boolean;
  /** Runs once, when the channel ends. */
  onClose(listener: () => void): () => void;
}

export interface PhoneVoiceIO extends VoiceIO {
  /**
   * Runs once when the phone is gone: its channel ended, or a reply it owes never ended while it said nothing at all.
   * Nothing it sends is heard after that; voice mode pauses and waits for the phone to come back on a new channel.
   */
  onLost(listener: () => void): () => void;
}

/** How long a start waits for the phone, the language's preparation included. */
const START_TIMEOUT_MS = 15_000;
/** The longest a start may last while the phone reports the speech model's download. */
const START_INSTALL_MAX_MS = 180_000;
/**
 * How long past the end of what was queued a reply may go without its `played` while the phone says nothing: longer
 * than the helper's, since the audio crosses the relay and a phone sends no levels while it plays.
 */
const PLAYED_GRACE_MS = 15_000;
const VOICES_TIMEOUT_MS = 4000;
/** A system voice's sentence is given this long per character (speech runs at about 15 characters a second). */
const SAY_MS_PER_CHAR = 120;

type Rate = 16000 | 22050 | 24000 | 44100;

export function phoneVoiceIO(link: PhoneSpeechLink): PhoneVoiceIO {
  const lostListeners = new Set<() => void>();
  let lost = false;
  const loseIt = () => {
    if (lost) return;
    lost = true;
    watch.clear();
    offClose();
    for (const l of [...lostListeners]) l();
  };
  const watch = new PlayWatch((l) => link.on(l), loseIt, PLAYED_GRACE_MS);
  const offClose = link.onClose(loseIt);
  const send = (c: SpeechCommand) => { if (!lost) link.send(c); };
  const queue = (id: string, pcm: Uint8Array, rate: number, cue: boolean) => {
    for (let at = 0; at < pcm.length; at += PLAY_CHUNK_BYTES) {
      const piece = Buffer.from(pcm.buffer, pcm.byteOffset + at, Math.min(PLAY_CHUNK_BYTES, pcm.length - at));
      send({ t: 'play', id, pcm: piece.toString('base64'), rate: rate as Rate, ...(cue ? { cue: true } : {}) });
    }
    watch.queued(id, (pcm.length / 2 / rate) * 1000, cue ? 'cue' : 'voice');
  };
  return {
    start(o) {
      watch.begin();
      const stopped = () => new Error('the conversation stopped while the phone\'s microphone was opening');
      if (o.signal?.aborted) return Promise.reject(stopped());
      return new Promise<void>((resolve, reject) => {
        const began = Date.now();
        let over = false;
        let timer: ReturnType<typeof setTimeout>;
        const done = (f: () => void) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          off();
          o.signal?.removeEventListener('abort', onAbort);
          f();
        };
        // A phone still downloading its speech model says so; each report gives it longer, within a bound.
        const deadline = () => {
          clearTimeout(timer);
          const left = Math.min(START_TIMEOUT_MS, START_INSTALL_MAX_MS - (Date.now() - began));
          timer = setTimeout(() => done(() => {
            send({ t: 'stop' });
            reject(new Error('the phone did not start listening'));
          }), Math.max(0, left));
        };
        const onAbort = () => done(() => reject(stopped()));
        o.signal?.addEventListener('abort', onAbort, { once: true });
        let prepared = false;
        const off = link.on((e) => {
          if (e.t === 'assets' && e.locale === o.locale) deadline();
          else if (e.t === 'error' && (e.locale === undefined || e.locale === o.locale)) {
            done(() => reject(new Error(`the phone's speech failed: ${e.code}`)));
          } else if (!prepared && e.t === 'ready' && e.locale === o.locale) {
            prepared = true;
            if (o.words?.length) send({ t: 'context', words: o.words });
            send(voiceStartCommand(o.locale, o.voiceProcessing));
          } else if (prepared && e.t === 'listening') done(resolve);
        });
        deadline();
        send({ t: 'prepare', locale: o.locale, words: [] });
      });
    },
    stop: () => { watch.clear(); send({ t: 'stop' }); },
    running: () => !lost && link.open(),
    mute: (muted, m) => send(muted ? { t: 'mute', ...(m?.send ? { send: true } : {}) } : { t: 'unmute' }),
    play: (id, pcm, rate) => queue(id, pcm, rate, false),
    playEnd: (id) => { send({ t: 'playEnd', id }); watch.ended(id); },
    cue(id, pcm, rate) {
      queue(id, pcm, rate, true);
      send({ t: 'playEnd', id });
      watch.ended(id);
    },
    stopPlayback: () => { send({ t: 'stopPlayback' }); watch.silenced(); },
    say: (id, text, voice) => {
      send({ t: 'say', id, text, voice });
      watch.queued(id, text.length * SAY_MS_PER_CHAR, 'voice');
      watch.ended(id);
    },
    context: (words) => send({ t: 'context', words }),
    voices: () => new Promise((resolve) => {
      const done = (list: { id: string; name: string; lang: string }[]) => { clearTimeout(timer); off(); resolve(list); };
      const off = link.on((e) => { if (e.t === 'voices') done(e.list); });
      const timer = setTimeout(() => done([]), VOICES_TIMEOUT_MS);
      send({ t: 'voices' });
    }),
    on: (l) => link.on((e) => { if (!lost) l(e); }),
    onLost: (l) => { lostListeners.add(l); return () => lostListeners.delete(l); }
  };
}
