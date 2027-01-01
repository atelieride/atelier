// What a prompt's bubble says. Pure.
import type { Written } from '@shared/chat/pending';
import { moved, type Span } from '@shared/chat/spans';
import { partsOf } from '@shared/chat/text';
import type { ChatPrompt } from '@shared/chat/types';
import { tchat as tc } from '../i18n/chat';
import { isLong, marksIn, placed, type Paste } from './pastes';

/** Words, and the long texts pasted among them, that stand there folded. */
export interface Words { text: string; pastes: readonly Paste[] }

/** What was pasted right behind a word begins on a line of its own, as Claude is told of it. `folded`: a long one stands for itself in one word, apart as it is. */
function parted(raw: string, pasted: readonly Span[], folded: boolean): { text: string; pasted: Span[] } {
  const spans: Span[] = [];
  let text = '', at = 0;
  for (const { from, to } of pasted) {
    const its = raw.slice(from, to);
    text += raw.slice(at, from);
    if (text !== '' && text.at(-1)!.trim() !== '' && !(folded && isLong(its))) text += '\n';
    spans.push({ from: text.length, to: text.length + its.length });
    text += its;
    at = to;
  }
  return { text: text + raw.slice(at), pasted: spans };
}

/** A message as it is read. */
export function apart(raw: string, pasted: readonly Span[] = []): Words {
  const all = parted(raw, pasted, true);
  return placed(all.text, all.pasted);
}
/** And as it is copied: all that was written, and pasted. */
export const copied = ({ text, pasted = [] }: ChatPrompt): string => parted(text, pasted, false).text;

/** Its text without the labels its own pictures left at its ends ("[Image #1]"): they are drawn above it. */
export function promptWords({ text, pasted, images }: Pick<ChatPrompt, 'text' | 'pasted' | 'images'>): Words {
  const own = new Set(images.map((i) => i.n)), all = apart(text, pasted);
  let words = all.text;
  for (let m; (m = /^\s*\[Image #(\d+)\]\s*/.exec(words)) && own.has(Number(m[1]));) words = words.slice(m[0].length);
  for (let at; (at = words.lastIndexOf('[Image #')) >= 0 && own.has(Number(/^\[Image #(\d+)\]\s*$/.exec(words.slice(at))?.[1]));) words = words.slice(0, at).trimEnd();
  return { text: words, pastes: all.pastes };
}

const LINES = 14, CHARS = 1200;
/** Lines more than that aren't worth a button. */
const FEW = 2;

/** The part of a long prompt shown before the rest is asked for; null: it isn't long. */
export function shortened({ text, pastes }: Words): string | null {
  const lines = text.split('\n');
  const some = lines.length > LINES + FEW ? lines.slice(0, LINES).join('\n') : text;
  if (some.length <= CHARS) return some === text ? null : some.trimEnd();
  const cut = some.slice(0, CHARS + 1), word = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n')), near = word > CHARS / 2 ? word : CHARS;
  // Never in the middle of what stands for something pasted, nor of a character.
  const at = marksIn(some, pastes).find((m) => near > m.from && near < m.to)?.from ?? near;
  return some.slice(0, /[\ud800-\udbff]/.test(some[at - 1]!) ? at - 1 : at).trimEnd();
}

/** On one line, as much of it as any place with just one can show. */
export const flat = (text: string): string => text.slice(0, 2000).replace(/\s+/g, ' ').trim().slice(0, 400);

/** The whole of a prompt in one line. */
export function oneLine(p: ChatPrompt): Words {
  const { text, pastes } = promptWords(p);
  return { text: flat(text) || tc.picture(p.images[0]?.n ?? null), pastes };
}

/**
 * A message as the conversation will have it. Of what was pasted Claude Code tells what it folds, and not whether what
 * follows was on a line of its own: there it is, unless it begins with a blank. Nor the break that it ends with. Behind a
 * name with a slash it tells of nothing pasted.
 */
export function asRead({ text: raw, pasted = [] }: Pick<Written, 'text' | 'pasted'>): { text: string; pasted: Span[] } {
  const parts = partsOf(raw, pasted), tells = !/^\s*\//.test(parts[0].text), spans: Span[] = [];
  let text = '', behind = false;
  for (const p of parts) {
    const is = !!p.pasted && tells, its = is ? p.text.replace(/\n$/, '') : behind ? p.text.replace(/^\n(?=[ \t])/, '').replace(/^(?=\S)/, '\n') : p.text;
    if (is) spans.push({ from: text.length, to: text.length + its.length });
    text += its;
    behind = is;
  }
  const all = text.trim();
  return { text: all, pasted: moved(spans, text.trimStart().length - text.length, all.length) };
}
