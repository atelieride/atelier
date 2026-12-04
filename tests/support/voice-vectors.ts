// The voice wire vectors for iPhone access (tests/fixtures/voice-wire-vectors.json): what a phone may send for voice
// mode, accepted and refused, and what this computer sends it, built from Atelier's own code. The iPhone app checks
// its decoding and encoding against the same file. src/main/remote/voice-wire.test.ts keeps the file equal to what
// this builds (ATELIER_WRITE_VOICE_VECTORS=1 writes it again).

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

export interface VoiceVectors {
  about: string;
  device: { accepted: unknown[]; refused: unknown[] };
}

export function buildVoiceVectors(): VoiceVectors {
  return {
    about: 'Atelier Remote v1 voice vectors: device messages for voice mode the computer accepts and refuses (each refused one for one reason).',
    device: { accepted: DEVICE_ACCEPTED, refused: DEVICE_REFUSED }
  };
}
