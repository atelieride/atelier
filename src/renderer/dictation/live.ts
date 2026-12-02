// Live dictation's text rules: how a firm piece joins what already went into the prompt, and what the pill shows of
// the words still being recognised. Pure.

/** A piece that closes a phrase or a clause sticks to the word before it. */
const CLOSING = /^[.,;:!?…]/;

/**
 * The text to paste for a firm piece: trimmed, with one space before it unless nothing was sent yet, the piece starts
 * with punctuation (. , ; : ! ? …) or what was sent ends in whitespace. Only spaces: nothing.
 */
export function firmPiece(sentSoFar: string, firm: string): string {
  const piece = firm.trim();
  if (!piece) return '';
  if (!sentSoFar || /\s$/.test(sentSoFar) || CLOSING.test(piece)) return piece;
  return ` ${piece}`;
}

/**
 * The last `max` characters of the pending words, on one line, cut at a word start, with a leading '…' when cut. A
 * single word longer than that keeps its end, never half of an emoji.
 */
export function pendingTail(text: string, max = 80): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  let from = line.length - max;
  if (line[from - 1] !== ' ') {
    const space = line.indexOf(' ', from);
    if (space >= 0) from = space + 1;
  }
  const code = line.charCodeAt(from);
  if (code >= 0xdc00 && code <= 0xdfff) from += 1;
  return `…${line.slice(from)}`;
}
