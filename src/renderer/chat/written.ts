// What there is to see of a call while Claude writes it: a file's text, a command, a change, in their last lines. Pure.
import type { LiveBlock } from '@shared/chat/live';
import { languageFor, type LanguageId } from '@shared/languages';
import type { DiffLine } from './diff';

export type Written =
  | { t: 'text'; text: string; lang: LanguageId | null }
  /** `now`: what takes the place of `old`; null until it begins. */
  | { t: 'change'; old: string; now: string | null; lang: LanguageId | null };

/** Which of its fields has the text, of the tools that have one, and in what language, unless a file's name says it. */
const TEXTS: Partial<Record<string, [field: string, lang?: LanguageId]>> = {
  Write: ['content'], NotebookEdit: ['new_source'], REPL: ['code', 'javascript'],
  Bash: ['command', 'shellscript'], PowerShell: ['command', 'shellscript'], Monitor: ['command', 'shellscript'],
  Agent: ['prompt'], Task: ['prompt'], SendMessage: ['message']
};
/** Of a tool nobody knows, what is shorter is a name, a number, an address. */
const LONG = 80;

/** Null: nothing yet. */
export function writtenOf({ tool, item, parts }: LiveBlock): Written | null {
  if (!parts || tool === null) return null;
  const what = item?.k === 'tool' ? item.what : null, path = what?.t === 'edit' ? what.path : '', lang = path ? languageFor(path) : null;
  if (tool === 'Edit') {
    const { old_string: old = '', new_string: now = null } = parts as { old_string?: string; new_string?: string };
    return old || now ? { t: 'change', old, now, lang } : null;
  }
  const [field, its] = TEXTS[tool] ?? [];
  const text = field ? parts[field] : what?.t === 'mcp' || what?.t === 'other' ? Object.values(parts).findLast((s) => s.length > LONG || s.includes('\n')) : undefined;
  return text?.trim() ? { t: 'text', text, lang: its ?? lang } : null;
}

/** The last lines of a text, as many as `most`, and which the first of them is. A line is there from its first sign on. */
export function tailOf(text: string, most: number): { lines: string[]; from: number } {
  const end = text.endsWith('\n') ? text.length - 1 : text.length;
  let at = end, count = 0;
  while (count < most && at >= 0) { at = at === 0 ? -1 : text.lastIndexOf('\n', at - 1); count++; }
  let from = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i <= at; i = text.indexOf('\n', i + 1)) from++;
  return { lines: text.slice(at + 1, end).split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)), from };
}

const MOST = 4000;
/** The end of a line of any length: more than there is room for, and beginning where it did for as long as it can. */
export const endOf = (line: string): string => (line.length > 2 * MOST ? line.slice((Math.floor(line.length / MOST) - 1) * MOST) : line);

const split = (s: string): string[] => (s === '' ? [] : tailOf(s, Infinity).lines);
const line = (sign: DiffLine['sign'], text: string): DiffLine => ({ sign, text, old: null, now: null });

/**
 * A change as far as it is written: lines that stay, new ones, and of those that were there the ones it is past. How it
 * goes on nobody knows: which of the others go isn't said.
 */
export function changeSoFar(old: string, now: string | null): DiffLine[] {
  const was = split(old);
  if (now === null) return was.map((l) => line(' ', l));
  const all: DiffLine[] = [], is = split(now), open = now.endsWith('\n') ? -1 : is.length - 1;
  /** Where each line is, as far as it says where: one that is everywhere doesn't. The last of its places comes first: those that are passed go from the end. */
  const places = new Map<string, number[]>();
  for (let n = was.length - 1; n >= 0; n--) {
    const l = was[n]!, its = places.get(l);
    if (its) its.push(n); else if (/[\p{L}\p{N}]/u.test(l)) places.set(l, [n]);
  }
  const after = (l: string, at: number): number | undefined => {
    const its = places.get(l);
    while (its && its.length > 0 && its.at(-1)! <= at) its.pop();
    return its?.at(-1);
  };
  let at = 0, added: string[] = [];
  const puts = (sign: DiffLine['sign'], lines: readonly string[]) => { for (const l of lines) all.push(line(sign, l)); };
  is.forEach((l, n) => {
    // The one being written may still turn out to be the one that is there.
    const next = was[at] !== undefined && (n === open ? was[at]!.startsWith(l) : was[at] === l) ? at : n === open ? undefined : after(l, at);
    if (next === undefined) { added.push(l); return; }
    // What went is over what came in its place.
    puts('-', was.slice(at, next));
    puts('+', added);
    puts(' ', [l]);
    [at, added] = [next + 1, []];
  });
  puts('+', added);
  return all;
}
