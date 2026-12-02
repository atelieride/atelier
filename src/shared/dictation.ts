// Dictation: constants, state and cleanup of the transcribed text. Pure, shared.

import type { SpeechErrorCode } from './speech/protocol';
import type { DictationEngine, DictationLanguage } from './settings';

export const SAMPLE_RATE = 16000;
/** Maximum recording (then it stops by itself and transcribes). */
export const MAX_SECONDS = 300;
/** Above this no-speech probability (maximum across segments) the text isn't real speech. */
export const NO_SPEECH_THRESHOLD = 0.6;

/** Default model: pinned URL and sha256 (verified on every download). */
export const MODEL = {
  file: 'ggml-large-v3-turbo-q5_0.bin',
  url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin',
  size: 574041195,
  sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2'
} as const;

export type ModelState = 'missing' | 'downloading' | 'verifying' | 'ready' | 'corrupted';

export type DictationEngineKind = 'apple' | 'whisper';
export type AppleModelState = 'unknown' | 'installed' | 'missing' | 'installing' | 'unsupported';

export interface DictationStatus {
  mic: 'granted' | 'not-determined' | 'denied' | 'restricted';
  model: { state: ModelState; received?: number; total?: number; error?: string };
  engine: 'off' | 'loading' | 'ready' | 'error';
  engineError?: string;
  polish: 'available' | 'unavailable';
  /** The recognizer this status describes and the one a dictation would use. */
  engineKind: DictationEngineKind;
  /** error: the last install of the model failed, with the helper's message ('' when it gave none). */
  apple: { available: boolean; locale: string | null; model: AppleModelState; progress?: number; error?: string };
}

/** Dictation is possible: microphone granted, model ready, engine not in error (off is fine: it starts on demand). */
export function dictationReady(s: DictationStatus): boolean {
  if (s.engineKind === 'apple') return s.mic === 'granted' && s.apple.model === 'installed';
  return s.mic === 'granted' && s.model.state === 'ready' && s.engine !== 'error';
}

// Phrases Whisper invents on silence (subtitles of the videos it was trained on): removed if they are the whole text or
// at the end. Anchored to the end: "Grazie per la visione del codice" really spoken stays.
const INVENTED = [
  // Known whole phrases: "i sottotitoli di default" really spoken stays.
  /sottotitoli (e revisione )?a cura di qtss[.!?]?$/i,
  /sottotitoli creati dalla comunità amara\.org[.!?]?$/i,
  /grazie (a tutti )?per (la visione|l'attenzione|aver guardato)[.!?]?$/i,
  /thank(s| you) (so much )?for watching[.!?]?$/i,
  /^\s*[[(](musica|music|applausi|applause|risate|silenzio|silence)[\])]\s*$/i
];

/**
 * Text of the spoken segments only: whisper.cpp gives the no-speech probability for each 30 s window, and in a
 * long dictation a window that starts in a pause must not erase everything else.
 */
export function speechText(segments: { text: string; noSpeech: number }[]): string {
  return segments.filter((s) => s.noSpeech < NO_SPEECH_THRESHOLD).map((s) => s.text).join('');
}

export function cleanTranscript(text: string, noSpeech: number): string {
  if (noSpeech >= NO_SPEECH_THRESHOLD) return '';
  let t = text.replace(/\s+/g, ' ').trim();
  for (const re of INVENTED) t = t.replace(re, '').trim();
  return t;
}

/**
 * The recognizer a dictation uses. Auto prefers Apple's once its speech model is installed, or when whisper isn't
 * ready either (a new user is sent to Apple's setup, not whisper's download); an existing whisper user keeps
 * dictating while Apple's model installs.
 */
export function pickDictationEngine(
  setting: DictationEngine,
  o: { appleAvailable: boolean; appleInstalled: boolean; whisperReady: boolean }
): DictationEngineKind {
  if (setting === 'whisper' || !o.appleAvailable) return 'whisper';
  if (setting === 'apple') return 'apple';
  return o.appleInstalled || !o.whisperReady ? 'apple' : 'whisper';
}

/** A locale as Apple names it: underscores to hyphens, a bare language gets its region (it-IT, en-US, de-DE). */
function withRegion(locale: string): string {
  const l = locale.replace(/_/g, '-');
  if (!l || l.includes('-')) return l;
  if (l === 'en') return 'en-US';
  return `${l}-${l.toUpperCase()}`;
}

/**
 * Locales to try for a dictation language, best first: the first one Apple has installed wins, else the first it
 * supports is offered for install.
 */
export function appleLocaleCandidates(lang: DictationLanguage, systemLocale: string): string[] {
  const system = withRegion(systemLocale);
  const list =
    lang === 'it' ? ['it-IT']
    : lang === 'en' ? [system.startsWith('en-') ? system : 'en-US']
    : [system, 'it-IT', 'en-US'];
  return [...new Set(list.filter(Boolean))];
}

/** What the live dictation session reports to its owner. */
export type LiveDictationEvent =
  | { kind: 'level'; level: number }
  | { kind: 'pending'; text: string }
  | { kind: 'firm'; text: string }
  | { kind: 'ended'; cancelled: boolean }
  | { kind: 'error'; code: SpeechErrorCode };
