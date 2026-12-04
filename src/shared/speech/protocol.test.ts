import { expect, test } from 'vitest';
import { encodeCommand, parseEvent, speechCommandSchema, SPEECH_PROTOCOL } from './protocol';

test('speech protocol: commands encode to one line; events parse strictly', () => {
  expect(SPEECH_PROTOCOL).toBe(1);
  expect(encodeCommand({ t: 'stop' })).toBe('{"t":"stop"}\n');
  expect(parseEvent('{"t":"final","text":"Ciao."}')).toEqual({ t: 'final', text: 'Ciao.' });
  expect(parseEvent('{"t":"final","text":"x","extra":1}')).toBeNull();
  expect(parseEvent('{"t":"nope"}')).toBeNull();
  expect(parseEvent('not json')).toBeNull();
  expect(parseEvent(JSON.stringify({ t: 'level', db: 5 }))).toBeNull();
  expect(parseEvent(JSON.stringify({ t: 'volatile', text: 'x'.repeat(8001) }))).toBeNull();
});

test('speech protocol: every event shape parses, bounds hold', () => {
  expect(parseEvent('{"t":"ready","locale":"it-IT"}')).toEqual({ t: 'ready', locale: 'it-IT' });
  expect(parseEvent('{"t":"listening"}')).toEqual({ t: 'listening' });
  expect(parseEvent('{"t":"mic","device":"Built-in","rate":48000}')).toEqual({ t: 'mic', device: 'Built-in', rate: 48000 });
  expect(parseEvent('{"t":"level","db":-42.5}')).toEqual({ t: 'level', db: -42.5 });
  expect(parseEvent('{"t":"level","db":-161}')).toBeNull();
  expect(parseEvent('{"t":"stopped","cancelled":true}')).toEqual({ t: 'stopped', cancelled: true });
  expect(parseEvent('{"t":"micRestarted"}')).toEqual({ t: 'micRestarted' });
  expect(parseEvent('{"t":"assets","locale":"it-IT","state":"installing","progress":0.5}')).toEqual({ t: 'assets', locale: 'it-IT', state: 'installing', progress: 0.5 });
  expect(parseEvent('{"t":"assets","locale":"it-IT","state":"installing","progress":1.5}')).toBeNull();
  expect(parseEvent('{"t":"assets","locale":"it-IT","state":"gone"}')).toBeNull();
  expect(parseEvent('{"t":"error","code":"mic-denied","text":"no"}')).toEqual({ t: 'error', code: 'mic-denied', text: 'no' });
  expect(parseEvent('{"t":"error","code":"internal","text":"no","locale":"it-IT"}')).toEqual({ t: 'error', code: 'internal', text: 'no', locale: 'it-IT' });
  expect(parseEvent('{"t":"error","code":"internal","text":"no","locale":""}')).toBeNull();
  expect(parseEvent('{"t":"error","code":"weird","text":"no"}')).toBeNull();
  expect(parseEvent(JSON.stringify({ t: 'error', code: 'internal', text: 'x'.repeat(501) }))).toBeNull();
});

test('speech protocol: commands validate their bounds', () => {
  expect(speechCommandSchema.safeParse({ t: 'prepare', locale: 'it-IT', words: ['Atelier'] }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'prepare', locale: 'it-IT', words: Array(101).fill('a') }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'context', words: ['x'.repeat(101)] }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'dictation' }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice' }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'stop', extra: 1 }).success).toBe(false);
  for (const t of ['cancel', 'quit']) expect(speechCommandSchema.safeParse({ t }).success).toBe(true);
  for (const t of ['assets', 'installAssets']) expect(speechCommandSchema.safeParse({ t, locale: 'en-US' }).success).toBe(true);
  expect(encodeCommand({ t: 'start', mode: 'dictation' })).toBe('{"t":"start","mode":"dictation"}\n');
});

const eou = { min: 500, max: 800 };

test('speech protocol: start keeps dictation as it was and takes voice with its options', () => {
  // The mode defaults to dictation; the voice options belong to voice mode only.
  expect(speechCommandSchema.parse({ t: 'start' })).toEqual({ t: 'start', mode: 'dictation' });
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: false, eou }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', eou }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'other' }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 900, max: 800 } }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800, x: 1 } }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 0, max: 800 } }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou, extra: 1 }).success).toBe(false);
  // A longer wait after words that leave the sentence hanging ("I'd like that…"): never shorter than `max`, the words
  // short, lowercase and few.
  const hanging = { min: 500, max: 800, hang: 2500, trailing: ['che', 'e', 'perché', "dell'"] };
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: hanging }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { ...hanging, hang: 700 } }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { ...hanging, hang: 9000 } }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { ...hanging, trailing: ['Che'] } }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { ...hanging, trailing: ['a b'] } }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'start', mode: 'voice', voiceProcessing: true, eou: { ...hanging, trailing: Array(201).fill('e') } }).success).toBe(false);
});

test('speech protocol: mute, unmute, stopPlayback, voices and say', () => {
  for (const t of ['mute', 'unmute', 'stopPlayback', 'voices']) {
    expect(speechCommandSchema.safeParse({ t }).success).toBe(true);
    expect(speechCommandSchema.safeParse({ t, extra: 1 }).success).toBe(false);
  }
  expect(speechCommandSchema.safeParse({ t: 'playEnd', id: 'a' }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'playEnd', id: '' }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'say', id: 'a', text: 'Hello', voice: '' }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'say', id: 'a', text: '', voice: '' }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'say', id: 'a', text: 'x'.repeat(8001), voice: '' }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'say', id: 'a', text: 'x', voice: 'v'.repeat(201) }).success).toBe(false);
});

test('speech protocol: play carries at most 64 KB of base64, at one of four rates', () => {
  const pcm = 'A'.repeat(65536);
  for (const rate of [16000, 22050, 24000, 44100]) expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm, rate }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm: 'A'.repeat(65540), rate: 24000 }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm, rate: 48000 }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm: '', rate: 24000 }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm: 'not base64!', rate: 24000 }).success).toBe(false);
  // Canonical padded base64 only, as the helper's decoder takes it.
  for (const bad of ['AAA', 'AA', 'A', 'AAAAA', 'AA=', 'A===', 'AAAA=']) expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm: bad, rate: 24000 }).success, bad).toBe(false);
  for (const good of ['AAAA', 'AAA=', 'AA==']) expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm: good, rate: 24000 }).success, good).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'play', id: 'a', pcm: 'AAAA', rate: 24000, extra: 1 }).success).toBe(false);
});

test('speech protocol: voice events parse strictly next to dictation\'s', () => {
  expect(parseEvent('{"t":"speechStart"}')).toEqual({ t: 'speechStart' });
  expect(parseEvent('{"t":"utterance","text":"Hi.","speechEnd":123456.5,"finalizeMs":87}')).toEqual({ t: 'utterance', text: 'Hi.', speechEnd: 123456.5, finalizeMs: 87 });
  expect(parseEvent('{"t":"utterance","text":"Hi.","speechEnd":-1,"finalizeMs":87}')).toBeNull();
  expect(parseEvent('{"t":"utterance","text":"Hi."}')).toBeNull();
  expect(parseEvent('{"t":"playing","id":"a"}')).toEqual({ t: 'playing', id: 'a' });
  expect(parseEvent('{"t":"played","id":"a"}')).toEqual({ t: 'played', id: 'a' });
  expect(parseEvent('{"t":"playbackLevel","db":-30}')).toEqual({ t: 'playbackLevel', db: -30 });
  expect(parseEvent('{"t":"playbackLevel","db":3}')).toBeNull();
  expect(parseEvent('{"t":"muted","muted":true,"by":"app"}')).toEqual({ t: 'muted', muted: true, by: 'app' });
  expect(parseEvent('{"t":"muted","muted":false,"by":"system"}')).toEqual({ t: 'muted', muted: false, by: 'system' });
  expect(parseEvent('{"t":"muted","muted":true,"by":"phone"}')).toBeNull();
  expect(parseEvent('{"t":"voices","list":[{"id":"com.apple.voice.compact.en-US.Samantha","name":"Samantha","lang":"en-US"}]}')).toEqual({
    t: 'voices', list: [{ id: 'com.apple.voice.compact.en-US.Samantha', name: 'Samantha', lang: 'en-US' }]
  });
  expect(parseEvent('{"t":"voices","list":[{"id":"a","name":"b"}]}')).toBeNull();
  // Part 1's events are still there.
  expect(parseEvent('{"t":"mic","device":"Built-in","rate":48000}')).toEqual({ t: 'mic', device: 'Built-in', rate: 48000 });
  expect(parseEvent('{"t":"final","text":"x"}')).toEqual({ t: 'final', text: 'x' });
});

test('speech protocol: a mute may ask to send the sentence in progress, a play may be a cue, and mic says whether voice processing is on', () => {
  expect(speechCommandSchema.safeParse({ t: 'mute', send: true }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'mute', send: false }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'unmute', send: true }).success).toBe(false);
  expect(speechCommandSchema.safeParse({ t: 'play', id: 'cue-mute', pcm: 'AAAA', rate: 24000, cue: true }).success).toBe(true);
  expect(speechCommandSchema.safeParse({ t: 'play', id: 'cue-mute', pcm: 'AAAA', rate: 24000, cue: false }).success).toBe(false);
  expect(parseEvent('{"t":"mic","device":"USB","rate":48000,"voiceProcessing":false}')).toEqual({ t: 'mic', device: 'USB', rate: 48000, voiceProcessing: false });
  expect(parseEvent('{"t":"mic","device":"USB","rate":48000,"voiceProcessing":"no"}')).toBeNull();
});

test('speech protocol: a phone gets the voice commands only, and sends no levels', async () => {
  const { phoneSpeechCommandSchema, phoneSpeechEventSchema } = await import('./protocol');
  for (const c of [{ t: 'prepare', locale: 'it-IT', words: [] }, { t: 'stop' }, { t: 'mute', send: true }, { t: 'unmute' },
    { t: 'playEnd', id: 'a' }, { t: 'stopPlayback' }, { t: 'say', id: 'a', text: 'Ciao', voice: '' }, { t: 'voices' },
    { t: 'context', words: ['Atelier'] }, { t: 'cancel' }, { t: 'play', id: 'a', pcm: 'AAAA', rate: 24000, cue: true },
    { t: 'start', mode: 'voice', voiceProcessing: true, eou: { min: 500, max: 800, hang: 2500, trailing: ['che'] } }]) {
    expect(phoneSpeechCommandSchema.safeParse(c).success, JSON.stringify(c)).toBe(true);
  }
  for (const t of ['quit', 'assets', 'installAssets']) {
    expect(phoneSpeechCommandSchema.safeParse({ t, locale: 'it-IT' }).success, t).toBe(false);
  }
  expect(phoneSpeechCommandSchema.safeParse({ t: 'start', mode: 'dictation' }).success).toBe(false);
  for (const e of [{ t: 'ready', locale: 'it-IT' }, { t: 'listening' }, { t: 'speechStart' }, { t: 'volatile', text: 'ci' },
    { t: 'utterance', text: 'Ciao.', speechEnd: 12, finalizeMs: 30 }, { t: 'playing', id: 'a' }, { t: 'played', id: 'a' },
    { t: 'muted', muted: true, by: 'system' }, { t: 'mic', device: 'AirPods', rate: 24000, voiceProcessing: true },
    { t: 'assets', locale: 'it-IT', state: 'installing', progress: 0.2 }, { t: 'stopped', cancelled: false },
    { t: 'voices', list: [] }, { t: 'error', code: 'mic-denied', text: 'no' }]) {
    expect(phoneSpeechEventSchema.safeParse(e).success, JSON.stringify(e)).toBe(true);
  }
  for (const e of [{ t: 'level', db: -40 }, { t: 'playbackLevel', db: -40 }, { t: 'final', text: 'x' }, { t: 'micRestarted' }]) {
    expect(phoneSpeechEventSchema.safeParse(e).success, e.t).toBe(false);
  }
});
