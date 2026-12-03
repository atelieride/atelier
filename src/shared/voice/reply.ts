import { z } from 'zod';
import { endsSentence } from './clauses';
import type { Intent } from './route';

export type Header = Intent | { speak: boolean };

const MAX_SENTENCES = 2;
const MAX_CHARS = 300;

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
  return header.intent === 'ask' || header.intent === 'cancel' || header.intent === 'unclear';
}

/** The speech up to its second sentence end, or its 300th character. */
function cut(text: string): string {
  let sentences = 0;
  const limit = Math.min(text.length, MAX_CHARS);
  for (let i = 0; i < limit; i++) {
    if (endsSentence(text, i) && ++sentences === MAX_SENTENCES) return text.slice(0, i + 1);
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
  private sent = 0;

  constructor(private readonly kind: 'user' | 'event') {}

  push(delta: string): { header?: Header; speech?: string } {
    const out: { header?: Header; speech?: string } = {};
    let rest = delta;
    if (!this.parsed) {
      const nl = delta.indexOf('\n');
      if (nl < 0) { this.head += delta; return out; }
      this.head += delta.slice(0, nl);
      rest = delta.slice(nl + 1);
      this.parsed = parseHeader(this.kind, this.head.trim());
      out.header = this.parsed.header;
    }
    this.body += rest;
    const speech = this.speech();
    if (speech.length > this.sent) {
      out.speech = speech.slice(this.sent);
      this.sent = speech.length;
    }
    return out;
  }

  end(): { header: Header; speech: string; valid: boolean } {
    const { header, valid } = this.parsed ?? parseHeader(this.kind, this.head.trim());
    return { header, speech: speaks({ header, valid }) ? cut(this.body.trimStart()).trim() : '', valid };
  }

  private speech(): string {
    if (!this.parsed || !speaks(this.parsed)) return '';
    return cut(this.body.trimStart());
  }
}
