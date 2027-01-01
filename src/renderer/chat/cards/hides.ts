// Whether all of a plan is seen as it is drawn: what is approved is what can be read. Pure.
import { finished } from '../markdown/writing';
import { shown } from './shown';

/** What isn't a word of it: how something is made, which is seen by what it is. */
const MADE = [
  /&#?\w+;/g, /<\/?(?:kbd|sub|sup|details|summary|br)(?:\s+open)?\s*\/?>/gi, /\[!(?:note|tip|important|warning|caution)\]/gi,
  // A box that is ticked, the name of a link that is said elsewhere, a line of a file.
  /(?=\[x\])(?<=^[ \t>]*(?:[-+*]|\d+[.)])[ \t]+)\[x\]/gim, /(?<=^ {0,3})\[[^\]\n]+\]:/gm, /#L\d+(?:-L?\d+)?/g
];
const wordsIn = (s: string): string[] => (s.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => /\p{L}/u.test(w));

/** Every text that is drawn, or told of what is: words, code and its language, what a link opens. */
function texts(x: unknown): string[] {
  if (typeof x === 'string') return [x];
  if (Array.isArray(x)) return x.flatMap(texts);
  return x !== null && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => (['t', 'kind', 'align'].includes(k) ? [] : texts(v))) : [];
}
const spelled = (s: string): string => s.replace(/(?:%[0-9a-f]{2})+/gi, (c) => { try { return decodeURIComponent(c); } catch { return c; } });

/** A word that only who reads the source finds, or a character nobody sees that is there by its number. */
export function hides(md: string): boolean {
  const its = shown(md, 'words'), drawn = texts(finished(its)), left = new Map<string, number>();
  if (drawn.some((s) => shown(s, 'words') !== s)) return true;
  for (const w of wordsIn(spelled(drawn.join(' ')))) left.set(w, (left.get(w) ?? 0) + 1);
  for (const w of wordsIn(spelled(MADE.reduce((s, m) => s.replace(m, ' '), its)))) {
    const n = left.get(w) ?? 0;
    if (n === 0) return true;
    left.set(w, n - 1);
  }
  return false;
}
