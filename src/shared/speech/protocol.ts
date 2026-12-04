// The native speech helper's protocol: JSON lines over its stdin (commands) and stdout (events). Pure, shared.

import { z } from 'zod';

export const SPEECH_PROTOCOL = 1;

const words = z.array(z.string().max(100)).max(100);
const locale = z.string().min(1).max(35);
const errorCode = z.enum(['mic-denied', 'mic-lost', 'locale-unsupported', 'assets-missing', 'busy', 'internal']);
export type SpeechErrorCode = z.infer<typeof errorCode>;

const streamId = z.string().min(1).max(100);
const level = z.number().min(-160).max(0);
// What a `play` carries: 16-bit signed little-endian mono PCM as base64, at most 64 KB of it. Longer audio is split into
// several `play`s of the same id by the sender.
export const PLAY_PCM_MAX = 64 * 1024;
const pcm = z.string().min(1).max(PLAY_PCM_MAX).regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/);
// Silence the helper waits for after the last speech before it ends an utterance, in ms: `min` when the words so far
// end a sentence or a question, `hang` when they stop on one of the `trailing` words (lowercase: a conjunction, a
// preposition, an article), `max` otherwise. Words that stopped changing end it after 1.5 s, longer by `hang - max`
// after a trailing word.
const eou = z.object({
  min: z.number().int().min(50).max(5000),
  max: z.number().int().min(50).max(5000),
  hang: z.number().int().min(50).max(8000).optional(),
  trailing: z.array(z.string().regex(/^[\p{Ll}']{1,24}$/u)).max(200).optional()
}).strict().refine((e) => e.min <= e.max && (e.hang === undefined || e.max <= e.hang));

/**
 * Messages Atelier sends to the helper.
 *
 * `start` opens the microphone on the prepared recognizer. In `dictation` mode (the default) the words come back as
 * `volatile` and `final`. In `voice` mode, which needs `voiceProcessing` (echo cancellation, sharing one audio engine
 * with playback) and `eou`, the words come back as `volatile`, and each spoken sentence as one `utterance`; `final` is
 * not sent. The two options are ignored in dictation mode.
 *
 * `mute` and `unmute` close and reopen the microphone for real (the system's recording indicator goes off) while
 * playback goes on. A mute is no stop: no `stopped` follows, capture still counts as running (so the helper is not idle
 * and `prepare` still answers `busy`), and `unmute` or `stop` ends it. Both are answered with `muted`, an `unmute` in
 * voice mode once the microphone gives sound again (a headset switching profile as it reopens gives digital silence and
 * loses what plays meanwhile; within 2.5 s, sooner if a mute or a stop closes it first). A mute drops the words of a
 * sentence the person is in the middle of: none of them comes out as an `utterance`. With `send` (the release of
 * hold-to-talk) it ends that sentence first and sends it as one. A voice capture's `stop` drops them too.
 *
 * `play` queues PCM for the speakers, one `id` per spoken reply (several `play`s may share an id; `playEnd` closes it);
 * `say` speaks `text` with the system voice (`voice` is a `voices` id, empty for the default). Replies play strictly in
 * the order they were queued, one after the other, whether they are PCM or the system voice. A `play` marked `cue` (a
 * short sound: mute, unmute, start, stop) plays at once on a lane of its own, over the voice rather than after it.
 * `stopPlayback` silences the voice at once; a cue plays to its end. Each id gets `playing` when its audio starts and
 * `played` when it has all been heard, or has been cut by `stopPlayback`.
 */
export const speechCommandSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('prepare'), locale, words }).strict(),
  z.object({
    t: z.literal('start'),
    mode: z.enum(['dictation', 'voice']).default('dictation'),
    voiceProcessing: z.boolean().optional(),
    eou: eou.optional()
  }).strict().refine((c) => c.mode !== 'voice' || (c.voiceProcessing !== undefined && c.eou !== undefined), { message: 'a voice start needs voiceProcessing and eou' }),
  z.object({ t: z.literal('context'), words }).strict(),
  z.object({ t: z.literal('stop') }).strict(),
  z.object({ t: z.literal('cancel') }).strict(),
  z.object({ t: z.literal('assets'), locale }).strict(),
  z.object({ t: z.literal('installAssets'), locale }).strict(),
  z.object({ t: z.literal('mute'), send: z.literal(true).optional() }).strict(),
  z.object({ t: z.literal('unmute') }).strict(),
  z.object({
    t: z.literal('play'), id: streamId, pcm, rate: z.union([z.literal(16000), z.literal(22050), z.literal(24000), z.literal(44100)]),
    cue: z.literal(true).optional()
  }).strict(),
  z.object({ t: z.literal('playEnd'), id: streamId }).strict(),
  z.object({ t: z.literal('stopPlayback') }).strict(),
  z.object({ t: z.literal('say'), id: streamId, text: z.string().min(1).max(8000), voice: z.string().max(200) }).strict(),
  z.object({ t: z.literal('voices') }).strict(),
  z.object({ t: z.literal('quit') }).strict()
]);

/**
 * Messages the helper sends to Atelier.
 *
 * Voice mode adds: `speechStart` (speech energy began an utterance); `utterance` (the person finished a sentence:
 * `text` is its words, `speechEnd` the monotonic time in ms (system uptime) at which the silence that ended it began,
 * `finalizeMs` how long the recognizer took to settle the words after that; a burst of noise with no words gives no
 * `utterance`); `playing` and `played` (see `start`); `playbackLevel` (RMS of what plays, dB, about 15 a second while
 * it plays); `muted` (the microphone closed or reopened, by Atelier's `mute`/`unmute` or by the system's own input-mute
 * gesture such as an AirPods stem press); `voices` (answer to `voices`). In voice mode `mic` says whether voice
 * processing (the echo canceller) is on: a device that refuses it is opened without, and the capture then hears nothing
 * while a reply plays (half duplex; the words in progress when one starts are dropped), so it never takes the voice for
 * the person.
 */
export const speechEventSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ready'), locale }).strict(),
  z.object({ t: z.literal('listening') }).strict(),
  z.object({ t: z.literal('mic'), device: z.string().max(200), rate: z.number().positive(), voiceProcessing: z.boolean().optional() }).strict(),
  z.object({ t: z.literal('level'), db: z.number().min(-160).max(0) }).strict(),
  z.object({ t: z.literal('volatile'), text: z.string().max(8000) }).strict(),
  z.object({ t: z.literal('final'), text: z.string().max(8000) }).strict(),
  z.object({ t: z.literal('stopped'), cancelled: z.boolean() }).strict(),
  z.object({
    t: z.literal('assets'),
    locale,
    state: z.enum(['installed', 'supported', 'unsupported', 'installing']),
    progress: z.number().min(0).max(1).optional()
  }).strict(),
  z.object({ t: z.literal('micRestarted') }).strict(),
  z.object({ t: z.literal('speechStart') }).strict(),
  z.object({ t: z.literal('utterance'), text: z.string().max(8000), speechEnd: z.number().min(0), finalizeMs: z.number().min(0) }).strict(),
  z.object({ t: z.literal('playing'), id: streamId }).strict(),
  z.object({ t: z.literal('played'), id: streamId }).strict(),
  z.object({ t: z.literal('playbackLevel'), db: level }).strict(),
  z.object({ t: z.literal('muted'), muted: z.boolean(), by: z.enum(['app', 'system']) }).strict(),
  z.object({
    t: z.literal('voices'),
    list: z.array(z.object({ id: z.string().min(1).max(200), name: z.string().max(200), lang: z.string().max(35) }).strict()).max(1000)
  }).strict(),
  // `locale` is present when the error answers a prepare, assets or installAssets for that language.
  z.object({ t: z.literal('error'), code: errorCode, text: z.string().max(500), locale: locale.optional() }).strict()
]);

/**
 * Voice mode with an iPhone as its ears and mouth: what the computer sends the phone (the voice commands, none of
 * dictation's or the helper's own life: `quit`, `assets`, `installAssets`; a `start` in voice mode only), and what the
 * phone answers (no `level` or `playbackLevel`: the phone draws its levels itself, so they never cross the relay; no
 * dictation `final`, no `micRestarted`).
 */
const PHONE_COMMANDS = new Set(['prepare', 'start', 'context', 'stop', 'cancel', 'mute', 'unmute', 'play', 'playEnd', 'stopPlayback', 'say', 'voices']);
const PHONE_EVENTS = new Set(['ready', 'listening', 'mic', 'volatile', 'stopped', 'assets', 'speechStart', 'utterance', 'playing', 'played', 'muted', 'voices', 'error']);
export const phoneSpeechCommandSchema = speechCommandSchema.refine((c) => PHONE_COMMANDS.has(c.t) && (c.t !== 'start' || c.mode === 'voice'), { message: 'not a phone voice command' });
export const phoneSpeechEventSchema = speechEventSchema.refine((e) => PHONE_EVENTS.has(e.t), { message: 'not a phone voice event' });

export type SpeechCommand = z.infer<typeof speechCommandSchema>;
export type SpeechEvent = z.infer<typeof speechEventSchema>;

/** One JSON line for the helper's stdin. */
export function encodeCommand(c: SpeechCommand): string {
  return JSON.stringify(c) + '\n';
}

/** One line from the helper's stdout; anything that is not a valid event is null. */
export function parseEvent(line: string): SpeechEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  const r = speechEventSchema.safeParse(raw);
  return r.success ? r.data : null;
}
