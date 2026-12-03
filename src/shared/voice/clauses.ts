const TERMINATORS = new Set(['.', '!', '?', '…']);
const SOFT = new Set([',', ';', ':']);
const ABBREVIATION = /(?:^|[\s(])(?:es|e\.g|i\.e)\.$/i;
const SOFT_CUT_WORDS = 6;

const isSpace = (c: string | undefined): boolean => c !== undefined && /\s/.test(c);

/**
 * Whether `text[i]` ends a sentence: a terminator followed by whitespace or by the end of the text, and not the dot of
 * an abbreviation. A dot inside a number (3.5) is never followed by a space, so it never qualifies.
 */
export function endsSentence(text: string, i: number): boolean {
  const c = text[i]!;
  if (!TERMINATORS.has(c)) return false;
  if (i + 1 < text.length && !isSpace(text[i + 1])) return false;
  return !(c === '.' && ABBREVIATION.test(text.slice(0, i + 1)));
}

const wordCount = (s: string): number => s.split(/\s+/).filter(Boolean).length;

/** Cuts streamed text into speakable clauses: at sentence ends, and at , ; : once a clause has six words. */
export class ClauseSplitter {
  private buf = '';

  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    let start = 0;
    // A terminator at the very end of the buffer waits for the next character: it may be half a number or a domain.
    for (let i = 0; i < this.buf.length - 1; i++) {
      const c = this.buf[i]!;
      if (!isSpace(this.buf[i + 1])) continue;
      const cut = (TERMINATORS.has(c) && endsSentence(this.buf, i)) || (SOFT.has(c) && wordCount(this.buf.slice(start, i)) >= SOFT_CUT_WORDS);
      if (!cut) continue;
      const clause = this.buf.slice(start, i + 1).trim();
      if (clause) out.push(clause);
      start = i + 1;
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
