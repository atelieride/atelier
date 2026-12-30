/**
 * What a person wrote, made ready for Claude Code's own prompt box: the only thing that ever changes a text between
 * the chat's field and Claude. It changes what the box itself would (a kind of line break, a control character) and
 * nothing a person can see.
 */
import type { Span } from './spans';

/** Words for Claude, a slash command, a command for the shell. */
export type SendAs = 'words' | 'command' | 'shell';

/** Characters a text may have to be sent; a longer one isn't, and the field says so. The bridge says it back whole (bridge.ts). */
export const MOST_TEXT = 400_000;

/** Every character that breaks a line in the box, a carriage return with its line feed for one. */
const BREAK = /\r\n?|[\u000b\u000c\u0085\u2028\u2029]/g;
/** Control characters but the tab and the line feed: the box leaves them out. */
const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g;
/** Half a character (one of a pair, alone): no file and no line can hold it. */
const HALF = /\p{Surrogate}/gu;
/** Characters nobody sees, which the box keeps only where a script or an emoji needs them. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\ufff9-\ufffb]/gu;
/** Of those, the marks of direction: after a paste that holds one an Enter only asks for another. */
const DIRECTION = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const plain = (s: string): string => s.replace(HALF, '\ufffd').replace(BREAK, '\n').replace(CONTROL, '');

/**
 * `raw` as it goes in the box, '' when there is nothing in it. Words that begin with a slash or an exclamation mark get
 * a space before them, or Claude Code would take them for a command. Every text ends with one space, which Claude Code
 * leaves out of what it takes: it keeps a final backslash from breaking the line instead of sending, and closes a list
 * of suggestions, whose lit row the Enter would take (`:+1` became an emoji and nothing was sent).
 */
export function prepared(raw: string, as: SendAs): string {
  const text = as === 'words' ? plain(raw).trimEnd() : plain(raw).trim();
  if (text.trim() === '') return '';
  return `${as === 'words' && /^[/!]/.test(text) ? ' ' : ''}${text} `;
}

/** In a paste a tab is four blanks. */
const untabbed = (s: string): string => s.replace(/\t/g, '    ');

/** Whether Claude Code shows a label for it once it is pasted, and tells Claude that it was: a text longer than this, or with more line breaks. */
export const folds = (text: string): boolean => untabbed(text).length > 800 || text.split('\n').length - 1 > 2;

/** What is to be pasted, without what would keep the Enter after it from sending. */
export const undirected = (s: string): string => s.replace(DIRECTION, '');

/** As the box has it once it is pasted. */
const asPaste = (s: string): string => untabbed(undirected(plain(s)));

/** Of what was pasted in a text, what goes as a paste too: what Claude Code would fold, once. The same one again opens the first. */
export function foldsIn(text: string, pasted: readonly Span[]): Span[] {
  const had = new Set<string>();
  return pasted.filter(({ from, to }) => {
    const its = asPaste(text.slice(from, to)), is = its.trim() !== '' && folds(its) && !had.has(its);
    had.add(its);
    return is;
  });
}

/** A message as it goes in the box, one part after the other: words, though there be none, and behind them what was pasted, and words again. */
export interface Part { text: string; pasted?: true }
export type Parts = readonly [Part, ...Part[]];

/** Words for Claude, made ready, with what was pasted in them apart. */
export function partsOf(raw: string, pasted: readonly Span[]): Parts {
  const all = prepared(raw, 'words'), its = all === '' ? [] : foldsIn(raw, pasted), words = (from: number, to?: number) => plain(raw.slice(from, to));
  if (its.length === 0) return [{ text: all }];
  const first = words(0, its[0]!.from), behind = (i: number) => (i + 1 < its.length ? words(its[i]!.to, its[i + 1]!.from) : `${words(its[i]!.to).trimEnd()} `);
  return [{ text: `${/^[/!]/.test(first) ? ' ' : ''}${first}` }, ...its.flatMap(({ from, to }, i): Part[] => [{ text: asPaste(raw.slice(from, to)), pasted: true }, { text: behind(i) }])];
}

const PASTED = '\ufffc';
/** What Claude Code tells a command by: the words, with a sign in place of what is pasted between them. */
export const folded = (parts: Parts): string => parts.map((p) => (p.pasted ? PASTED : p.text)).join('');

/** A text without what isn't seen in it. */
export const seen = (s: string): string => plain(s.replace(UNSEEN, ''));

/** Whether two texts are the same to who reads them: what isn't seen and the blanks after the last word aside. */
export const sameText = (a: string, b: string): boolean => seen(a).trimEnd() === seen(b).trimEnd();

/** Whether they read the same, whatever blanks and line breaks there are between their words. */
export const sameWords = (a: string, b: string): boolean => seen(a).replace(/\s+/g, '') === seen(b).replace(/\s+/g, '');

/** A command's name (`effort`) and its words (`high`). */
export interface CommandText { name: string; args: string }

/** The command a text asks for, whether or not there is one of that name; null for words. A path is words. */
export function commandOf(text: string): CommandText | null {
  const m = /^\/([^\s/]*)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return !m || (m[1] === '' && m[2] !== undefined) ? null : { name: m[1]!, args: m[2] ?? '' };
}

/** The name of the command they ask for; null for words, as those are with something pasted right behind a slash, or a name. */
export function nameIn(parts: Parts): string | null {
  const name = commandOf(folded(parts))?.name;
  return name && !name.includes(PASTED) ? name : null;
}
