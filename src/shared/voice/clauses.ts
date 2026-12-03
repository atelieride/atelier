const TERMINATORS = new Set(['.', '!', '?', '…']);
const SOFT = new Set([',', ';', ':']);
const ABBREVIATION = /(?:^|[\s(])(?:es|e\.g|i\.e)\.$/i;
/**
 * A clause is one request to the voice, and the voice ends each one as a sentence ends: a piece cut at a comma is heard
 * with a full stop's fall. Only a run-on sentence this long is cut at a comma, so a request stays short to make.
 */
const SOFT_CUT_WORDS = 25;

const isSpace = (c: string | undefined): boolean => c !== undefined && /\s/.test(c);

const CLOSERS = new Set(['"', "'", '”', '’', ')', ']', '»']);

/**
 * Where the sentence ending at the terminator `text[i]` stops (exclusive), or -1 when it does not end there. A
 * terminator ends a sentence when whitespace or the end of the text follows it and any closing quotes or parens right
 * after it, which stay with the sentence; the dot of an abbreviation does not. A dot inside a number (3.5) is never
 * followed by a space, so it never qualifies.
 */
export function sentenceEnd(text: string, i: number): number {
  const c = text[i]!;
  if (!TERMINATORS.has(c)) return -1;
  let j = i + 1;
  while (j < text.length && CLOSERS.has(text[j]!)) j++;
  if (j < text.length && !isSpace(text[j])) return -1;
  return c === '.' && ABBREVIATION.test(text.slice(0, i + 1)) ? -1 : j;
}

const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** Cuts streamed text into speakable clauses: at sentence ends, and at , ; : only once a clause has 25 words. */
export class ClauseSplitter {
  private buf = '';

  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    let start = 0;
    // A sentence end that reaches the end of the buffer waits for the next character: it may be half a number.
    for (let i = 0; i < this.buf.length; i++) {
      const c = this.buf[i]!;
      let end = -1;
      if (TERMINATORS.has(c)) {
        end = sentenceEnd(this.buf, i);
      } else if (SOFT.has(c) && isSpace(this.buf[i + 1]) && wordCount(this.buf.slice(start, i)) >= SOFT_CUT_WORDS) {
        end = i + 1;
      }
      if (end < 0 || end >= this.buf.length) continue;
      const clause = this.buf.slice(start, end).trim();
      if (clause) out.push(clause);
      start = end;
      i = end - 1;
    }
    this.buf = this.buf.slice(start);
    return out;
  }

  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = '';
    return rest ? [rest] : [];
  }
}
