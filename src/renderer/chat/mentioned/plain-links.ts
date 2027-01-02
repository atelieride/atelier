// The addresses and the files in what a person writes: plain text, where Claude's has links of its own. It may be anything,
// as long as it likes: each word of it is looked at once. Pure: the thread that reads the transcript asks too.
import type { Span } from '@shared/chat/spans';
import { pageOf } from '@shared/chat/mentions';
import { fileIn } from '../markdown/named';

export interface PlainLink extends Span { url?: string; path?: string; line: number | null }

/** A word longer than this is none. */
const LONGEST = 2000, LONGEST_NAME = 400;
/** A file given to Claude with blanks in its name; or a word. What was pasted among them stands for one sign, and is none. */
const WORD = /@"([^"\n\0]{1,300})"|[^\s\0]+/g;
/** An address ends at what can't be seen, at the signs of sentences in scripts that have no blanks, and where another begins. */
const ADDRESS = /(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)(?:(?![,;|](?:https?:\/\/|www\.))[^\s\p{Cf}<>"`«»“”、。，；：！？（）「」『』【】《》])*/giu;
const OPENS = '([{', CLOSES = ')]}';
/** What may stand before a name and is none of it, and after it. */
const FIRST = /^["'`«“‘*_]/, LAST = /["'`»”’*_.,;:!?…]$/;

/** Where it ends without the signs of the sentence it is in: a bracket stays when it was opened in it. */
function endOf(word: string): number {
  const open = [0, 0, 0];
  for (const c of word) { const o = OPENS.indexOf(c), e = CLOSES.indexOf(c); if (o >= 0) open[o]!++; else if (e >= 0) open[e]!--; }
  let to = word.length;
  for (; to > 0; to--) {
    const c = word[to - 1]!, e = CLOSES.indexOf(c);
    if (e >= 0 ? open[e]! >= 0 : !LAST.test(c)) break;
    if (e >= 0) open[e]!++;
  }
  return to;
}
/** A name without what stands around it: one in brackets as a whole isn't the folder that begins with one, `(shop)/page.tsx`. */
function inside(word: string): Span {
  let from = 0, to = endOf(word);
  for (; from < to; from++) {
    const o = OPENS.indexOf(word[from]!);
    if (o < 0) { if (FIRST.test(word[from]!)) continue; break; }
    let open = 0, end = from;
    for (; end < to; end++) if (word[end] === OPENS[o]) open++; else if (word[end] === CLOSES[o] && --open === 0) break;
    if (end < to - 1) break;
    if (end < to) to = from + 1 + endOf(word.slice(from + 1, end));
  }
  return { from, to };
}

/** A word that is a file's name for certain: one given with Claude's sign, one in a folder, one with an ending files have. */
function fileOf(word: string): { path: string; line: number | null } | null {
  const given = word.startsWith('@'), file = fileIn(given ? word.slice(1) : word);
  return file && (given || /[\\/]|[^.]\.[A-Za-z\d]+$/.test(file.path)) ? { path: file.path, line: file.line } : null;
}

export function plainLinks(text: string): PlainLink[] {
  const all: PlainLink[] = [];
  for (const m of text.matchAll(WORD)) {
    const [word, quoted] = m, at = m.index;
    if (quoted !== undefined) { all.push({ from: at, to: at + word.length, path: quoted, line: null }); continue; }
    if (word.length > LONGEST) continue;
    const addresses = [...word.matchAll(ADDRESS)];
    for (const address of addresses) {
      const its = address[0].slice(0, endOf(address[0])), url = /^www\./i.test(its) ? `http://${its}` : its, from = at + address.index;
      if (/[\p{L}\p{N}]/u.test(its.replace(/^https?:\/\/|^www\./i, '')) && pageOf(url)) all.push({ from, to: from + its.length, url, line: null });
    }
    if (addresses.length > 0) continue;
    for (const part of word.matchAll(/[^,;|]+/g)) {
      if (part[0].length > LONGEST_NAME) continue;
      const { from, to } = inside(part[0]), file = fileOf(part[0].slice(from, to));
      if (file) all.push({ from: at + part.index + from, to: at + part.index + to, ...file });
    }
  }
  return all;
}
