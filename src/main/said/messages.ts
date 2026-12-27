// The person's messages and Claude's replies in a transcript, one line of it at a time. Most of a transcript is what
// tools gave back: a line is looked at as bytes first, and parsed only when it can hold a message.
import { ConversationParser } from '@shared/conversation/parse';
import { saidFold, saidLine } from '@shared/said';

/** `folded` is the text as it is compared: the same string when nothing of it folds. */
export interface Message { who: 'you' | 'claude'; at: number | null; text: string; folded: string }

/** A line longer than this is no message, whatever it says: a pasted image is a few MB. */
const LINE_MAX = 32 * 1024 * 1024;

// Inside a message's own text a quote is escaped, so these are the line's own fields.
const ASSISTANT = Buffer.from('"type":"assistant"');
const USER = Buffer.from('"type":"user"');
const TEXT = Buffer.from('"type":"text"');
const PLAIN = Buffer.from('"role":"assistant","content":"');
const RESULT = Buffer.from('"type":"tool_result"');
const QUEUED = Buffer.from('"type":"queued_command"');
const SIDECHAIN = Buffer.from('"isSidechain":true');

function mayHold(line: Buffer): boolean {
  if (line.length === 0 || line.length > LINE_MAX) return false;
  if (line.includes(ASSISTANT)) return (line.includes(TEXT) || line.includes(PLAIN)) && !line.includes(SIDECHAIN);
  if (line.includes(USER)) return !line.includes(RESULT) && !line.includes(SIDECHAIN);
  return line.includes(QUEUED);
}

/** The messages a transcript's line holds, secrets redacted as the conversation's other readers do. */
export function messagesIn(line: Buffer): Message[] {
  if (!mayHold(line)) return [];
  let value: unknown;
  try { value = JSON.parse(line.toString('utf8')); } catch { return []; }
  // Each line on its own: a turn the person went back on was said all the same.
  const parser = new ConversationParser({ projectRoot: '', home: null, textMax: Infinity });
  parser.push(value);
  return parser.entries.flatMap((e) => {
    if (e.k !== 'prompt' && e.k !== 'reply') return [];
    const text = saidLine(e.text);
    const folded = saidFold(text);
    return text ? [{ who: e.k === 'prompt' ? 'you' as const : 'claude' as const, at: e.at, text, folded: folded === text ? text : folded }] : [];
  });
}
