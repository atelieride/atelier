// The prompts of a conversation as the marks beside it show them: the first words of each, when it was sent, and what came
// of it up to the next one. The same for the turns a window has and for those far from the end, of which main tells no more
// than this. Pure.
import { cutEnd } from '../companion/text';
import { stripOf } from './strip';
import type { ChatPrompt, ChatTurn } from './types';

export interface ChatMark {
  /** Its turn's own. */
  id: string;
  at: number | null;
  /** '': it has none, as a picture alone. */
  words: string;
  /** Files were changed before the next one. */
  changed?: true;
  /** Claude couldn't answer. */
  failed?: true;
}

/**
 * The prompts of a whole conversation, those known to have changed files among them; then, asked again with `next`, which
 * others did, a few at a time. `marks`: null when they were given already. `next`: null once all is known.
 */
export interface ChatMarks { marks: ChatMark[] | null; changed: string[]; next: string | null }

/**
 * What a turn has to say of them. `words`: null when no prompt began it. `failed`: left out when Claude did nothing in it.
 * `anew`: the conversation was cleared there, and nothing after it is of a prompt before.
 */
export interface Marked { id: string; at: number | null; words: string | null; changed?: true; failed?: boolean; anew?: true }

/** As many letters. */
const MOST = 80;
/** On one line, and no more of it than can matter: a prompt may be as long as a book. */
const flat = (text: string): string => text.slice(0, 2000).replace(/\s+/g, ' ').trim();

/** The first words of a prompt: the person's own before anything pasted, and not the labels its pictures left at its ends. */
export function firstWords({ text, pasted = [], images }: Pick<ChatPrompt, 'text' | 'pasted' | 'images'>): string {
  const labels = new Set(images.map((i) => i.n));
  let words = flat(pasted.reduceRight((s, { from, to }) => `${s.slice(0, from)} … ${s.slice(to)}`, text));
  if (/^[ …]*$/.test(words)) words = flat(text);
  for (let was = ''; was !== words;) {
    was = words;
    words = words.replace(/^\[Image #(\d+)\] ?| ?\[Image #(\d+)\]$/, (label, start?: string, end?: string) => (labels.has(Number(start ?? end)) ? '' : label));
  }
  return cutEnd(words, MOST);
}

/** null: the person went back to before it, and it isn't in the conversation. */
export function markedOf(t: ChatTurn): Marked | null {
  if (t.left) return null;
  const failed = t.end?.how === 'error' || (t.items.some((i) => i.k !== 'note') ? false : undefined), anew = t.items.some((i) => i.k === 'note' && i.note.t === 'clear');
  return { id: t.of ?? t.id, at: t.at, words: t.prompt && firstWords(t.prompt), ...(stripOf(t) ? { changed: true } : {}), ...(failed === undefined ? {} : { failed }), ...(anew ? { anew } : {}) };
}

/** The prompts among some turns that follow each other. What came of one goes on in the turns after it that nobody typed. */
export function marksOf(turns: Iterable<Marked | null>): ChatMark[] {
  const marks: ChatMark[] = [];
  let mark: ChatMark | undefined;
  for (const t of turns) {
    if (!t) continue;
    const { id, at, words, changed, failed } = t;
    if (words !== null && mark?.id !== id) marks.push(mark = { id, at, words });
    if (mark && changed) mark.changed = true;
    if (mark && failed) mark.failed = true; else if (failed === false) delete mark?.failed;
    if (t.anew) mark = undefined;
  }
  return marks;
}
