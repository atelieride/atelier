// The Markdown of a conversation, parsed as the files' preview does, with two differences: "~100" is a number, not the
// beginning of something struck through, and a text that begins with a rule is not a file with its data on top.
import type { Nodes, Root, Text } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import type { Extension } from 'micromark-util-types';
import { allowed, blocks, signs } from './allowance';

const marks = signs(gfm({ singleTilde: false }));
/** Words without a blank, so long that a look for addresses in them would go over them thousands of times. */
const LONG = /(?<!\S)\S{1000}/;
function longIn(n: Nodes, all: Text[] = []): Text[] {
  if (n.type === 'text') { if (LONG.test(n.value)) all.push(n); } else if ('children' in n) for (const c of n.children) longIn(c, all);
  return all;
}
/** Once a text is read, its words are looked at for addresses, and those right after a bracket become links: but not in words as long as that. */
const nodes = gfmFromMarkdown().map((n) => (n.transforms ? {
  ...n, transforms: n.transforms.map((look) => (root: Root) => {
    const long = longIn(root).map((its) => [its, its.value] as const);
    for (const [its] of long) its.value = '';
    look(root);
    for (const [its, words] of long) its.value = words;
  })
} : n));

const reader = (more: Extension[], ...without: string[]) => {
  const extensions = [...marks, ...more, { disable: { null: without } }];
  return (text: string): Root => allowed(text.length, () => fromMarkdown(text, { extensions, mdastExtensions: nodes }));
};

export const parse = reader([blocks]);
/** The same, but a line of HTML is a line of text with tags in it: what else it says is still Markdown. */
export const parseLines = reader([blocks], 'htmlFlow');
/** Only words, whatever they begin like: a name that begins with a number is no list. */
export const parseWords = reader([], 'htmlFlow', 'list', 'blockQuote', 'codeIndented', 'codeFenced', 'thematicBreak', 'setextUnderline', 'table');

/** How many signs, and beginnings of comments, a paragraph can have and still be read at once. */
const MARKS = 2000, COMMENTS = 200;
/** A line that begins or ends a piece of code; one after which a paragraph is another (blank, an item, a title, a table's row); some of the same sign. */
const SIGN = /(?:^|\n)[ \t>]*(?:(?:[-+*]|\d+[.)])[ \t]+)*(`{3,}|~{3,})([^\n]*)|\n[ \t>]*(?=\n|\||#|[-+*][ \t]|\d+[.)][ \t])|\*+|_+|~+|\]\(|\]\[|<!--/g;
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
  const first = text.slice(0, Math.max(0, text.indexOf('\n'))), mark = /^(?:`{3,}|~{3,})/.exec(first)?.[0], about = first.slice(mark?.length);
  if (!mark || (mark[0] === '`' && about.includes('`'))) return null;
  const end = new RegExp(`\\n {0,3}${mark[0]}{${mark.length},}[ \\t]*(?:\\n|$)`);
  return end.test(text) ? null : { mark, about, from: first.length + 1 };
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
