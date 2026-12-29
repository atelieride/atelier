// The Markdown of a conversation, parsed as the files' preview does, with two differences: "~100" is a number, not the
// beginning of something struck through, and a text that begins with a rule is not a file with its data on top.
import type { Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

const marks = gfm({ singleTilde: false }), mdastExtensions = [gfmFromMarkdown()];
/** What the parser pairs signs with: with thousands of them that end nothing in a paragraph, it would take minutes. */
const PAIRS = ['attention', 'strikethrough', 'labelStartLink', 'labelStartImage', 'labelEnd', 'gfmPotentialFootnoteCall', 'htmlText'];

const reader = (...without: string[]) => {
  const all = [marks, { disable: { null: without } }], words = [marks, { disable: { null: [...without, ...PAIRS] } }];
  return (text: string): Root => fromMarkdown(text, { extensions: isBearable(text) ? all : words, mdastExtensions });
};

export const parse = reader();
/** The same, but a line of HTML is a line of text with tags in it: what else it says is still Markdown. */
export const parseLines = reader('htmlFlow');
/** Only words, whatever they begin like: a name that begins with a number is no list. */
export const parseWords = reader('htmlFlow', 'list', 'blockQuote', 'codeIndented', 'codeFenced', 'thematicBreak', 'setextUnderline', 'table');

/** How many signs, and beginnings of comments, a paragraph can have and still be read at once. */
const MARKS = 2000, COMMENTS = 200;
/** A line that begins or ends a piece of code; one after which a paragraph is another (blank, an item, a title, a table's row); a sign. */
const SIGN = /(?:^|\n)[ \t>]*(?:(?:[-+*]|\d+[.)])[ \t]+)*(`{3,}|~{3,})([^\n]*)|\n[ \t>]*(?=\n|\||#|[-+*][ \t]|\d+[.)][ \t])|[*_~]+|\]\(|\]\[|<!--/g;
/** Whether a text is one that somebody would write. If it isn't, its signs are there as they are written. */
export function isBearable(text: string): boolean {
  if (text.length < 4 * COMMENTS) return true;
  let marks = 0, comments = 0, code = '';
  for (const [sign, fence, about = ''] of text.matchAll(SIGN)) {
    if (fence && (code ? fence.startsWith(code) && !about.trim() : fence[0] === '~' || !about.includes('`'))) { code = code ? '' : fence; marks = comments = 0; continue; }
    if (code) continue;
    if (sign[0] === '\n') marks = comments = 0;
    else if (++marks > MARKS || (sign === '<!--' && ++comments > COMMENTS)) return false;
  }
  return true;
}

/** A text as it is read: its lines end one way only, and the mark some programs put before its first word isn't of it. */
export const clean = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/**
 * Code with no end yet, told by its first line: `mark` is what it began with, `about` what follows it, `from` where its
 * text begins. A long piece needn't be read from the top every time some more of it comes.
 */
export function openCode(text: string): { mark: string; about: string; from: number } | null {
  const m = /^(`{3,}|~{3,})([^\n]*)\n/.exec(text), mark = m?.[1] ?? '', about = m?.[2] ?? '';
  if (!m || (mark[0] === '`' && about.includes('`'))) return null;
  const end = new RegExp(`\\n {0,3}${mark[0]}{${mark.length},}[ \\t]*(?:\\n|$)`);
  return end.test(text) ? null : { mark, about, from: m[0].length };
}

/** What begins and ends a section that folds, and its name. */
export const FOLD = /<(\/?)(details|summary)(?:\s[^<>]*)?>/gi;
/** How many more sections a piece of HTML begins than it ends. */
export function foldsLeft(html: string): number {
  let n = 0;
  for (const m of html.matchAll(FOLD)) if (m[2]!.toLowerCase() === 'details') n += m[1] ? -1 : 1;
  return n;
}
/** Whether a piece of HTML begins with a section that folds: with all of its tag, or there is none to take away. */
export const isFold = (html: string): boolean => /^\s*<details(?:\s[^<>]*)?>/i.test(html);
