// The find box of each conversation: whether it is open and what is looked for in it. Whatever opens it (the shortcut, the
// lens, a menu, the palette) and whoever closes it only change this; the box draws it.
import type { Among } from '@shared/chat/find';
import { isMod, isOtherMod } from '@shared/keys';
import { Each, useEach } from '../each';

export interface FindBox {
  open: boolean;
  words: string;
  among: Among;
  /** The keyboard goes to its field, with all that is written there chosen. */
  wants: boolean;
  /** How many times it was opened with words chosen on the page: those are gone to, where they are. */
  chosen: number;
  /** It was opened with words that are there: the page goes to the last of them. */
  there: boolean;
}

const boxes = new Each<FindBox>(200);
/** What was looked for last, in any of them: one that never had any words begins with these. */
let last = '';

export const useFindBox = (id: string): FindBox | undefined => useEach(boxes, id);

const boxOf = (id: string): FindBox => boxes.get(id) ?? { open: false, words: last, among: 'all', wants: false, chosen: 0, there: false };

/** More than this isn't something to look for. */
const FEW = 100;
/** A few words of the conversation chosen on the page, on one line. */
function chosenIn(id: string): string {
  const all = getSelection(), page = document.querySelector(`[data-chat="${CSS.escape(id)}"] .chat-scroll`);
  const words = all && page?.contains(all.anchorNode) && page.contains(all.focusNode) ? String(all).trim() : '';
  return words.includes('\n') || words.length > FEW ? '' : words;
}

/** Opens it, or goes back to it. */
export function askFind(id: string): void {
  const words = chosenIn(id), was = boxOf(id);
  if (words) last = words;
  boxes.set(id, { ...was, open: true, wants: true, there: false, ...(words ? { words, among: 'all', chosen: was.chosen + 1 } : {}) });
}

/** Opens it with words that are known to be there. */
export function findThere(id: string, words: string, among: Among): void {
  last = words;
  boxes.set(id, { ...boxOf(id), open: true, wants: true, words, among, there: true });
}

export function setFind(id: string, its: Partial<Pick<FindBox, 'words' | 'among' | 'wants'>>): void {
  if (its.words !== undefined) last = its.words;
  boxes.set(id, { ...boxOf(id), ...its });
}

/** False: it wasn't open. */
export function closeFind(id: string): boolean {
  const was = boxes.get(id);
  if (!was?.open) return false;
  boxes.set(id, { ...was, open: false, wants: false });
  return true;
}

/** ⌘F, Ctrl+F on Windows. */
export const isFindKey = (e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean => isMod(e) && !isOtherMod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f';
