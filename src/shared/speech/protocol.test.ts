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
