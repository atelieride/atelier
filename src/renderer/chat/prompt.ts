// What a prompt's bubble says. Pure.
import type { ChatPrompt } from '@shared/chat/types';
import { tchat as tc } from '../i18n/chat';

/** Its text without the labels its own pictures left at its ends ("[Image #1]"): they are drawn above it. */
export function promptWords({ text, images }: ChatPrompt): string {
  const own = new Set(images.map((i) => i.n));
  let words = text;
  for (let was = ''; was !== words;) {
    was = words;
    words = words.replace(/^\s*\[Image #(\d+)\]\s*|\s*\[Image #(\d+)\]\s*$/, (label, start?: string, end?: string) => (own.has(Number(start ?? end)) ? '' : label));
  }
  return words;
}

const LINES = 14, CHARS = 1200;
/** Lines more than that aren't worth a button. */
const FEW = 2;

/** The part of a long prompt shown before the rest is asked for; null: it isn't long. */
export function shortened(text: string): string | null {
  const lines = text.split('\n');
  const some = lines.length > LINES + FEW ? lines.slice(0, LINES).join('\n') : text;
  if (some.length <= CHARS) return some === text ? null : some.trimEnd();
  const cut = some.slice(0, CHARS + 1), word = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'));
  const at = word > CHARS / 2 ? word : CHARS;
  return some.slice(0, /[\ud800-\udbff]/.test(some[at - 1]!) ? at - 1 : at).trimEnd();
}

/** The whole of it in one line, for the place that has just that. */
export function oneLine(p: ChatPrompt): string {
  const words = promptWords(p).slice(0, 2000).replace(/\s+/g, ' ').trim();
  return words.slice(0, 300) || tc.picture(p.images[0]?.n ?? null);
}
