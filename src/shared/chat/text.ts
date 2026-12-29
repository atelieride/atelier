/**
 * What a person wrote, made ready for Claude Code's own prompt box: the only thing that ever changes a text between
 * the chat's field and Claude. It changes what the box itself would (a kind of line break, a control character) and
 * nothing a person can see.
 */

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

/** A text without what isn't seen in it. */
export const seen = (s: string): string => plain(s.replace(UNSEEN, ''));

/** Whether two texts are the same to who reads them: what isn't seen and the blanks after the last word aside. */
export const sameText = (a: string, b: string): boolean => seen(a).trimEnd() === seen(b).trimEnd();

/** A command's name (`effort`) and its words (`high`). */
export interface CommandText { name: string; args: string }

/** The command a text asks for, whether or not there is one of that name; null for words. A path is words. */
export function commandOf(text: string): CommandText | null {
  const m = /^\/([^\s/]*)(?:\s+([\s\S]*))?$/.exec(text.trim());
  return !m || (m[1] === '' && m[2] !== undefined) ? null : { name: m[1]!, args: m[2] ?? '' };
}
