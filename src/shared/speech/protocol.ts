// The native speech helper's protocol: JSON lines over its stdin (commands) and stdout (events). Pure, shared.

import { z } from 'zod';

export const SPEECH_PROTOCOL = 1;

export type SpeechErrorCode = 'mic-denied' | 'mic-lost' | 'locale-unsupported' | 'assets-missing' | 'busy' | 'internal';

const words = z.array(z.string().max(100)).max(100);
const locale = z.string().min(1).max(35);
const errorCode = z.enum(['mic-denied', 'mic-lost', 'locale-unsupported', 'assets-missing', 'busy', 'internal']);

/** Messages Atelier sends to the helper. */
export const speechCommandSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('prepare'), locale, words }).strict(),
  z.object({ t: z.literal('start'), mode: z.literal('dictation') }).strict(),
  z.object({ t: z.literal('context'), words }).strict(),
  z.object({ t: z.literal('stop') }).strict(),
  z.object({ t: z.literal('cancel') }).strict(),
  z.object({ t: z.literal('assets'), locale }).strict(),
  z.object({ t: z.literal('installAssets'), locale }).strict(),
  z.object({ t: z.literal('quit') }).strict()
]);

/** Messages the helper sends to Atelier. */
export const speechEventSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('ready'), locale }).strict(),
  z.object({ t: z.literal('listening') }).strict(),
  z.object({ t: z.literal('mic'), device: z.string().max(200), rate: z.number().positive() }).strict(),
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
  // `locale` is present when the error answers a prepare, assets or installAssets for that language.
  z.object({ t: z.literal('error'), code: errorCode, text: z.string().max(500), locale: locale.optional() }).strict()
]);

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
