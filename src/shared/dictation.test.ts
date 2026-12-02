import { expect, test } from 'vitest';
import { appleLocaleCandidates, cleanTranscript, dictationReady, pickDictationEngine, speechText, type DictationStatus } from './dictation';

test('normal text: spaces tidied, nothing else', () => {
  expect(cleanTranscript('  Apri il file  App.tsx ', 0.01)).toBe('Apri il file App.tsx');
});

test('silence: high no-speech probability = no text', () => {
  expect(cleanTranscript(' you', 0.93)).toBe('');
});

test('phrases Whisper invents on silence: removed if they are the whole text or at the end', () => {
  expect(cleanTranscript('Sottotitoli a cura di QTSS', 0.2)).toBe('');
  expect(cleanTranscript('Grazie per la visione.', 0.2)).toBe('');
  expect(cleanTranscript('Thank you for watching!', 0.2)).toBe('');
  expect(cleanTranscript('Rinomina la funzione. Sottotitoli a cura di QTSS', 0.1)).toBe('Rinomina la funzione.');
  expect(cleanTranscript('[Musica]', 0.3)).toBe('');
  expect(cleanTranscript('Grazie per la visione del codice, ora rifallo', 0.1)).toBe('Grazie per la visione del codice, ora rifallo');
});

test('ready only with microphone, model and engine in order', () => {
  const ok: DictationStatus = { mic: 'granted', model: { state: 'ready' }, engine: 'ready', polish: 'available', engineKind: 'whisper', apple: { available: false, locale: null, model: 'unknown' } };
  expect(dictationReady(ok)).toBe(true);
  expect(dictationReady({ ...ok, engine: 'off' })).toBe(true);
  expect(dictationReady({ ...ok, mic: 'denied' })).toBe(false);
  expect(dictationReady({ ...ok, model: { state: 'missing' } })).toBe(false);
  expect(dictationReady({ ...ok, engine: 'error' })).toBe(false);
});

test('known invented phrases in full (also "e revisione", "Amara.org") removed; real words about subtitles stay', () => {
  expect(cleanTranscript('Sottotitoli e revisione a cura di QTSS', 0.1)).toBe('');
  expect(cleanTranscript('Sottotitoli creati dalla comunità Amara.org', 0.1)).toBe('');
  expect(cleanTranscript('Sottotitoli creati dalla comunità Amara.org.', 0.1)).toBe('');
  expect(cleanTranscript('Mostra nel player i sottotitoli di default.', 0.1)).toBe('Mostra nel player i sottotitoli di default.');
  expect(cleanTranscript('Aggiungi il supporto ai sottotitoli di YouTube', 0.1)).toBe('Aggiungi il supporto ai sottotitoli di YouTube');
});

test('per segment: silent segments are discarded, spoken ones stay (long dictations with pauses)', () => {
  expect(speechText([{ text: ' Prima parte.', noSpeech: 0.02 }, { text: ' you', noSpeech: 0.9 }, { text: ' Seconda parte.', noSpeech: 0.1 }])).toBe(' Prima parte. Seconda parte.');
  expect(speechText([{ text: ' you', noSpeech: 0.93 }])).toBe('');
  expect(speechText([])).toBe('');
});

test('engine choice: whisper by choice, Apple when available, auto moves to Apple once its model is in', () => {
  const o = (a: boolean, i: boolean, w: boolean) => ({ appleAvailable: a, appleInstalled: i, whisperReady: w });
  expect(pickDictationEngine('whisper', o(true, true, true))).toBe('whisper');
  expect(pickDictationEngine('apple', o(true, false, true))).toBe('apple');
  expect(pickDictationEngine('apple', o(false, false, true))).toBe('whisper');
  expect(pickDictationEngine('auto', o(true, true, true))).toBe('apple');
  expect(pickDictationEngine('auto', o(true, false, true))).toBe('whisper');
  expect(pickDictationEngine('auto', o(true, false, false))).toBe('apple');
  expect(pickDictationEngine('auto', o(false, false, false))).toBe('whisper');
});

test('Apple locale candidates: the system language first for auto, then Italian and English', () => {
  expect(appleLocaleCandidates('auto', 'it-IT')).toEqual(['it-IT', 'en-US']);
  expect(appleLocaleCandidates('auto', 'de-DE')).toEqual(['de-DE', 'it-IT', 'en-US']);
  expect(appleLocaleCandidates('it', 'en-GB')).toEqual(['it-IT']);
  expect(appleLocaleCandidates('en', 'en-GB')).toEqual(['en-GB']);
  expect(appleLocaleCandidates('en', 'it-IT')).toEqual(['en-US']);
  expect(appleLocaleCandidates('auto', 'it')).toEqual(['it-IT', 'en-US']);
  expect(appleLocaleCandidates('auto', 'it_IT')).toEqual(['it-IT', 'en-US']);
  expect(appleLocaleCandidates('auto', 'de')).toEqual(['de-DE', 'it-IT', 'en-US']);
  expect(appleLocaleCandidates('en', 'en')).toEqual(['en-US']);
});

test('ready: the Apple engine needs the mic and its model, not whisper\'s', () => {
  const apple: DictationStatus = {
    mic: 'granted', model: { state: 'missing' }, engine: 'off', polish: 'unavailable',
    engineKind: 'apple', apple: { available: true, locale: 'it-IT', model: 'installed' }
  };
  expect(dictationReady(apple)).toBe(true);
  expect(dictationReady({ ...apple, mic: 'denied' })).toBe(false);
  expect(dictationReady({ ...apple, mic: 'not-determined' })).toBe(false);
  for (const model of ['unknown', 'missing', 'installing', 'unsupported'] as const) {
    expect(dictationReady({ ...apple, apple: { ...apple.apple, model } })).toBe(false);
  }
  expect(dictationReady({ ...apple, model: { state: 'ready' }, apple: { ...apple.apple, model: 'missing' } })).toBe(false);
});

test('an empty system locale yields no candidate of its own, never "-"', () => {
  expect(appleLocaleCandidates('auto', '')).toEqual(['it-IT', 'en-US']);
  expect(appleLocaleCandidates('en', '')).toEqual(['en-US']);
  expect(appleLocaleCandidates('it', '')).toEqual(['it-IT']);
});
