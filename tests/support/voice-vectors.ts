// The voice wire vectors for iPhone access (tests/fixtures/voice-wire-vectors.json): what a phone may send for voice
// mode, accepted and refused, and what this computer sends it (voice views, and speech commands a phone acts on or
// must refuse), built from Atelier's own code. The iPhone app checks
// its decoding and encoding against the same file. src/main/remote/voice-wire.test.ts keeps the file equal to what
// this builds (ATELIER_WRITE_VOICE_VECTORS=1 writes it again).

import type { VoiceView } from '../../src/shared/api';
import { remoteVoiceView, type HostMessage } from '../../src/main/remote/messages';
import { speechCommandSchema, type SpeechCommand } from '../../src/shared/speech/protocol';

const KEY = { ask: 'w7', page: 'Ab3-x_9Z' };

/** Device messages the computer takes, one per shape and bound. */
const DEVICE_ACCEPTED: unknown[] = [
  { t: 'voiceStart', rid: 1, id: 't1' },
  { t: 'voiceStart', rid: 2, id: 't1', resume: true },
  { t: 'voiceStop' },
  { t: 'voiceMute', muted: true },
  { t: 'voiceMute', muted: false },
  { t: 'voiceHold', on: true },
  { t: 'voiceHush' },
  { t: 'voiceChoose', n: 1, key: KEY },
  { t: 'voiceChoose', n: 9, key: { ask: null, page: '' } },
  { t: 'speech', e: { t: 'ready', locale: 'it-IT' } },
  { t: 'speech', e: { t: 'listening' } },
  { t: 'speech', e: { t: 'mic', device: 'AirPods Pro', rate: 24000, voiceProcessing: true } },
  { t: 'speech', e: { t: 'speechStart' } },
  { t: 'speech', e: { t: 'volatile', text: 'controlla i costi' } },
  { t: 'speech', e: { t: 'utterance', text: 'Controlla i costi.', speechEnd: 123456.5, finalizeMs: 42 } },
  { t: 'speech', e: { t: 'playing', id: 'r1' } },
  { t: 'speech', e: { t: 'played', id: 'cue-unmute' } },
  { t: 'speech', e: { t: 'muted', muted: true, by: 'system' } },
  { t: 'speech', e: { t: 'muted', muted: false, by: 'app' } },
  { t: 'speech', e: { t: 'assets', locale: 'it-IT', state: 'installing', progress: 0.25 } },
  { t: 'speech', e: { t: 'assets', locale: 'it-IT', state: 'installed' } },
  { t: 'speech', e: { t: 'stopped', cancelled: false } },
  { t: 'speech', e: { t: 'voices', list: [{ id: 'com.apple.voice.premium.it-IT.Federica', name: 'Federica', lang: 'it-IT' }] } },
  { t: 'speech', e: { t: 'error', code: 'mic-denied', text: 'The microphone is off for Atelier.' } },
  { t: 'speech', e: { t: 'error', code: 'assets-missing', text: 'No space for the model.', locale: 'it-IT' } }
];

/** Device messages the computer refuses: unknown fields or kinds, out of bounds, events a phone never sends. */
const DEVICE_REFUSED: unknown[] = [
  { t: 'voiceStart', id: 't1' },
  { t: 'voiceStart', rid: 1, id: '' },
  { t: 'voiceStart', rid: 1, id: 't1', resume: false },
  { t: 'voiceStop', id: 't1' },
  { t: 'voiceMute' },
  { t: 'voiceMute', muted: 'yes' },
  { t: 'voiceHold', on: 1 },
  { t: 'voiceHush', now: true },
  { t: 'voiceChoose', n: 0, key: KEY },
  { t: 'voiceChoose', n: 10, key: KEY },
  { t: 'voiceChoose', n: 1 },
  { t: 'voiceChoose', n: 1, key: { ask: 'a b', page: 'x' } },
  { t: 'voiceChoose', n: 1, key: { ask: null, page: 'x', more: 1 } },
  { t: 'speech' },
  { t: 'speech', e: { t: 'level', db: -40 } },
  { t: 'speech', e: { t: 'playbackLevel', db: -40 } },
  { t: 'speech', e: { t: 'final', text: 'x' } },
  { t: 'speech', e: { t: 'micRestarted' } },
  { t: 'speech', e: { t: 'volatile', text: 'x'.repeat(8001) } },
  { t: 'speech', e: { t: 'utterance', text: 'x', speechEnd: -1, finalizeMs: 0 } },
  { t: 'speech', e: { t: 'muted', muted: true, by: 'phone' } },
  { t: 'speech', e: { t: 'listening', extra: 1 } },
  { t: 'speech', e: { t: 'listening' }, extra: 1 }
];

/** 16-bit little-endian mono PCM as base64, as a `play` carries it: a few samples from silence to both extremes. */
const PCM = Buffer.from(Int16Array.of(0, 1000, -1000, 32767, -32768, 0).buffer).toString('base64');

/** The speech commands a phone acts on, one per shape and bound, each as the speech schema reads it. */
const HOST_SPEECH: SpeechCommand[] = [
  { t: 'prepare', locale: 'it-IT', words: ['Claude', 'Atelier'] },
  { t: 'prepare', locale: 'en-US', words: [] },
  { t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800, hang: 2500, trailing: ['che', "dell'", 'and'] } },
  { t: 'start', mode: 'voice', voiceProcessing: false, eou: { min: 500, max: 800 } },
  { t: 'context', words: ['acme-billing', 'Alfa'] },
  { t: 'stop' },
  { t: 'cancel' },
  { t: 'mute' },
  { t: 'mute', send: true },
  { t: 'unmute' },
  { t: 'play', id: 'r1', pcm: PCM, rate: 24000 },
  { t: 'play', id: 'cue-unmute', pcm: PCM, rate: 24000, cue: true },
  { t: 'play', id: 'r2', pcm: PCM, rate: 16000 },
  { t: 'play', id: 'r3', pcm: PCM, rate: 22050 },
  { t: 'play', id: 'r4', pcm: PCM, rate: 44100 },
  { t: 'playEnd', id: 'r1' },
  { t: 'stopPlayback' },
  { t: 'say', id: 's1', text: 'Tutto bene, sto aspettando.', voice: '' },
  { t: 'say', id: 's2', text: 'Done.', voice: 'com.apple.voice.premium.en-US.Zoe' },
  { t: 'voices' }
].map((c) => speechCommandSchema.parse(c));

/**
 * `speech` messages a phone must refuse, each for one reason: the helper's own life and dictation (never sent to a
 * phone), unknown commands and fields, and values out of bounds.
 */
const HOST_SPEECH_REFUSED: unknown[] = [
  { t: 'speech', c: { t: 'quit' } },
  { t: 'speech', c: { t: 'assets', locale: 'it-IT' } },
  { t: 'speech', c: { t: 'installAssets', locale: 'it-IT' } },
  { t: 'speech', c: { t: 'start', mode: 'dictation' } },
  { t: 'speech', c: { t: 'start' } },
  { t: 'speech', c: { t: 'start', mode: 'voice', voiceProcessing: true } },
  { t: 'speech', c: { t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 900, max: 800 } } },
  { t: 'speech', c: { t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800, hang: 700 } } },
  { t: 'speech', c: { t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800, trailing: ['Che'] } } },
  { t: 'speech', c: { t: 'reboot' } },
  { t: 'speech', c: { t: 'stop', now: true } },
  { t: 'speech', c: { t: 'mute', send: false } },
  { t: 'speech', c: { t: 'play', id: 'r1', pcm: PCM, rate: 48000 } },
  { t: 'speech', c: { t: 'play', id: 'r1', pcm: 'not base64!', rate: 24000 } },
  { t: 'speech', c: { t: 'play', id: 'r1', pcm: '', rate: 24000 } },
  { t: 'speech', c: { t: 'play', id: 'r1', pcm: PCM, rate: 24000, cue: false } },
  { t: 'speech', c: { t: 'play', id: '', pcm: PCM, rate: 24000 } },
  { t: 'speech', c: { t: 'say', id: 's1', text: '', voice: '' } },
  { t: 'speech', c: { t: 'say', id: 's1', text: 'x'.repeat(8001), voice: '' } },
  { t: 'speech', c: { t: 'say', id: 's1', text: 'Ciao.' } },
  { t: 'speech', c: { t: 'prepare', locale: '', words: [] } },
  { t: 'speech' }
];

const VIEW: VoiceView = {
  phase: 'listening', terminalId: 't1', title: 'Alfa', muted: false, state: 'idle', you: '', claude: '', dialog: null, error: null,
  firstRun: false
};

/** Voice views as the computer's voice mode makes them, one per phase and optional field, then off. */
const HOST_VIEWS: (VoiceView | null)[] = [
  { ...VIEW, phase: 'starting', firstRun: true, device: { name: 'Test iPhone' } },
  { ...VIEW, device: { name: 'Test iPhone' } },
  { ...VIEW, phase: 'hearing', you: 'controlla i costi', device: { name: 'Test iPhone' } },
  { ...VIEW, phase: 'thinking', state: 'working', you: 'controlla i costi' },
  {
    ...VIEW, phase: 'speaking', state: 'dialog', you: 'esegui i test', claude: 'Vuole eseguire npm test. Procedo?', saying: { from: 0, to: 24 },
    device: { name: 'Test iPhone' },
    dialog: {
      wait: 'permission', title: 'Bash command\nnpm test', question: 'Do you want to proceed?', spoken: 'Esegue npm test.', several: false,
      options: [{ n: 1, label: 'Yes' }, { n: 2, label: "Yes, and don't ask again for npm test" }, { n: 3, label: 'No, and tell Claude what to do differently', field: true }],
      key: KEY
    }
  },
  {
    ...VIEW, state: 'dialog',
    dialog: { wait: 'question', title: 'Which database?', several: true, options: [{ n: 1, label: 'Postgres' }, { n: 2, label: 'SQLite' }], key: { ask: null, page: 'Zz9-Yy8_' } }
  },
  { ...VIEW, muted: true, halfDuplex: true, device: { name: 'Test iPhone' } },
  { ...VIEW, phase: 'speaking', claude: 'Fatto.', fellBack: true, saying: { from: 6, to: 6 } },
  { ...VIEW, error: 'Voice moved to “Test iPhone”.', device: { name: 'Test iPhone' } },
  { ...VIEW, device: { name: 'Test iPhone' }, paused: true },
  { ...VIEW, terminalId: null, state: 'ended', error: 'Voice mode ended: lost the connection to “Test iPhone”.' },
  null
];

export interface VoiceVectors {
  about: string;
  device: { accepted: unknown[]; refused: unknown[] };
  host: {
    voice: Extract<HostMessage, { t: 'voice' }>[];
    speech: { accepted: Extract<HostMessage, { t: 'speech' }>[]; refused: unknown[] };
  };
}

export function buildVoiceVectors(): VoiceVectors {
  return {
    about: 'Atelier Remote v1 voice vectors: device messages for voice mode the computer accepts and refuses, and what it sends a device: voice views, and speech commands a device acts on or must refuse (each refused one for one reason).',
    device: { accepted: DEVICE_ACCEPTED, refused: DEVICE_REFUSED },
    host: {
      voice: HOST_VIEWS.map((v) => ({ t: 'voice', view: v ? remoteVoiceView(v) : null })),
      speech: { accepted: HOST_SPEECH.map((c) => ({ t: 'speech', c })), refused: HOST_SPEECH_REFUSED }
    }
  };
}
