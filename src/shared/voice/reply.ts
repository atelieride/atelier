import { z } from 'zod';
import { sentenceEnd } from './clauses';
import type { Intent } from './route';

export type Header = Intent | { speak: boolean };

const MAX_SENTENCES = 3;
const MAX_CHARS = 450;
const MAX_HEAD = 2048;
const FENCE_OPEN = /^```(?:json)?$/i;

const intentSchema = z.discriminatedUnion('intent', [
  z.object({ intent: z.literal('tell'), message: z.string() }),
  z.object({ intent: z.literal('stop'), then: z.string().optional() }),
  z.object({ intent: z.literal('answer'), option: z.string(), text: z.string().optional() }),
  z.object({ intent: z.literal('ask') }),
  z.object({ intent: z.literal('cancel') }),
  z.object({ intent: z.literal('unclear') })
]);
// An event turn can only decide whether to speak: an intent there is invalid, so an event never acts.
const eventSchema = z.object({ speak: z.boolean() });

function parseHeader(kind: 'user' | 'event', line: string): { header: Header; valid: boolean } {
  let json: unknown;
  try { json = JSON.parse(line); } catch { json = undefined; }
  const parsed = kind === 'user' ? intentSchema.safeParse(json) : eventSchema.safeParse(json);
  if (parsed.success) return { header: parsed.data as Header, valid: true };
  return { header: kind === 'user' ? { intent: 'unclear' } : { speak: false }, valid: false };
}

function speaks({ header, valid }: { header: Header; valid: boolean }): boolean {
  if (!valid) return false;
  if ('speak' in header) return header.speak;
  return header.intent === 'tell' || header.intent === 'ask' || header.intent === 'cancel' || header.intent === 'unclear';
}

/** The speech up to its third sentence end, or its 450th character. */
function cut(text: string): string {
  let sentences = 0;
  const limit = Math.min(text.length, MAX_CHARS);
  for (let i = 0; i < limit; i++) {
    const end = sentenceEnd(text, i);
    if (end >= 0 && ++sentences === MAX_SENTENCES) return text.slice(0, end);
  }
  return text.slice(0, limit);
}

/**
 * Reads the brain's streamed reply: a JSON header on the first line, then the speech. The header comes out as soon as
 * its line ends, before any speech; speech comes out only for headers that speak, cut to what is short enough to say.
 */
export class ReplyParser {
  private head = '';
  private body = '';
  private parsed: { header: Header; valid: boolean } | undefined;
  private fenced = false;
  // After a fenced header the next line may be the closing fence: speech waits for that line to end.
  private closing = false;
  private sent = 0;

  constructor(private readonly kind: 'user' | 'event') {}

  push(delta: string): { header?: Header; speech?: string } {
    const out: { header?: Header; speech?: string } = {};
    let rest = delta;
    if (!this.parsed) {
      this.head += delta;
      rest = '';
      for (;;) {
        const nl = this.head.indexOf('\n');
        if (nl < 0) break;
        const line = this.head.slice(0, nl).trim();
        const after = this.head.slice(nl + 1);
        if (line === '' || (!this.fenced && FENCE_OPEN.test(line))) {
          if (line !== '') this.fenced = true;
          this.head = after;
          continue;
        }
        this.parsed = parseHeader(this.kind, line);
        this.closing = this.fenced;
        rest = after;
        this.head = '';
        break;
      }
      if (!this.parsed) {
        if (this.head.length <= MAX_HEAD) return out;
        // A header that never ends its line is not a header: the per-kind invalid result, and no speech.
        this.parsed = parseHeader(this.kind, '');
        this.head = '';
      }
      out.header = this.parsed.header;
    }
    this.body += rest;
    if (this.closing) {
      const nl = this.body.indexOf('\n');
      if (nl < 0) return out;
      if (this.body.slice(0, nl).trim() === '```') this.body = this.body.slice(nl + 1);
      this.closing = false;
    }
    const speech = this.speech();
    if (speech.length > this.sent) {
      out.speech = speech.slice(this.sent);
      this.sent = speech.length;
    }
    return out;
  }

  end(): { header: Header; speech: string; valid: boolean } {
    if (!this.parsed) {
      const line = this.head.trim();
      this.parsed = FENCE_OPEN.test(line) || line === '' ? parseHeader(this.kind, '') : parseHeader(this.kind, line);
      this.closing = false;
    } else if (this.closing) {
      if (this.body.trim() === '```') this.body = '';
      this.closing = false;
    }
    return { ...this.parsed, speech: this.speech() };
  }

  /** The speech so far, without surrounding whitespace, so streamed deltas add up to the final speech. */
  private speech(): string {
    if (!this.parsed || !speaks(this.parsed)) return '';
    return cut(this.body.trimStart()).trimEnd();
  }
}
