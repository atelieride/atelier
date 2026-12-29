// The Markdown of a conversation, parsed as the files' preview does, with two differences: "~100" is a number, not the
// beginning of something struck through, and a text that begins with a rule is not a file with its data on top.
import type { Root } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

const marks = gfm({ singleTilde: false }), mdastExtensions = [gfmFromMarkdown()];

export const parse = (text: string): Root => fromMarkdown(text, { extensions: [marks], mdastExtensions });
/** The same, but a line of HTML is a line of text with tags in it: what else it says is still Markdown. */
export const parseLines = (text: string): Root => fromMarkdown(text, { extensions: [marks, { disable: { null: ['htmlFlow'] } }], mdastExtensions });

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
