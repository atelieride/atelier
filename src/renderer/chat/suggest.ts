// What the chat's field offers for the word that is being written there: the session's commands after a slash that begins
// the message, the project's files after an @. Pure.
import { alsoCalled, type Command } from '@shared/chat/commands';
import { fuzzyScore } from '@shared/fuzzy';
import { toCanonical } from '@shared/paths';
import type { Place } from './places';

/** A name being written, its sign included. `words`: what there is of it; of a file's, as far as the caret. */
export interface Spot { of: 'command' | 'file'; from: number; to: number; words: string }

export function spotAt(text: string, caret: number): Spot | null {
  const command = /^\s*\/([^\s/]*)(?!\/)(?=\s|$)/.exec(text);
  if (command) {
    const to = command[0].length, from = to - command[1]!.length - 1;
    if (caret > from && caret <= to) return { of: 'command', from, to, words: command[1]! };
  }
  // Only at the end of a name: one that is written already is left alone.
  if (/^\S/.test(text.slice(caret))) return null;
  const file = /(?:^|\s)@(?:"([^"\n]*)|(\S*))$/.exec(text.slice(0, caret)), words = file?.[1] ?? file?.[2];
  return words === undefined || (file![1] === undefined && words.includes('"')) ? null : { of: 'file', from: file!.index + file![0].indexOf('@'), to: caret, words };
}

/** `shut`: where the name begins that the menu was closed for. */
export interface Looking { spot: Spot | null; shut: number | null }
export const NOWHERE: Looking = { spot: null, shut: null };

/**
 * The menu after the text changed (`typed`), or the caret alone: it opens as somebody writes a name, and stays while the
 * caret is on it. Closed, it stays closed for that one.
 */
export function looking(was: Looking, text: string, caret: number, typed: boolean): Looking {
  const at = spotAt(text, caret), same = (to: Looking) => (JSON.stringify(to) === JSON.stringify(was) ? was : to);
  if (!at) return same({ spot: null, shut: typed ? null : was.shut });
  if (at.from === was.shut || !(typed || at.from === was.spot?.from)) return same({ spot: null, shut: was.shut });
  return same({ spot: at, shut: null });
}

/** `as`: another name of its, that was found. `loose`: only what is said of it has the word. */
export interface CommandRow { command: Command; as: string | null; loose: boolean }

/** Those used most; the first has nothing to undo. */
const FIRST = ['context', 'compact', 'clear', 'model', 'effort', 'resume', 'rewind'];
const isPlain = (name: string): boolean => !name.includes(':') && !name.startsWith('mcp__');

/** How well a command fits what is written: the less, the better. Null: it doesn't. */
function fits({ name: its, about }: Command, words: string): { rank: number; as: string | null } | null {
  // Its other names go by the alphabet: the one that is written whole comes before those that only begin so.
  const name = its.toLowerCase(), begins = (s: string) => s.startsWith(words), as = alsoCalled(its).find(begins) ?? null;
  if (name === words) return { rank: 0, as: null };
  if (as === words) return { rank: 1, as };
  if (begins(name)) return { rank: 2, as: null };
  if (as !== null) return { rank: 3, as };
  if (name.split(/[-:_]+/).some(begins)) return { rank: 4, as: null };
  if (words.length > 1 && name.includes(words)) return { rank: 5, as: null };
  return words.length > 2 && about.toLowerCase().split(/[^\p{L}\p{N}]+/u).some(begins) ? { rank: 6, as: null } : null;
}

export function commandsFor(all: readonly Command[], written: string): CommandRow[] {
  const words = written.toLowerCase(), first = (c: Command) => FIRST.indexOf(c.name);
  /** One's own before Claude Code's, but for a slash alone: there those used most. */
  const kind = (c: Command): number => (first(c) >= 0 ? 1 : !c.own ? 3 : words !== '' && isPlain(c.name) ? 0 : 2);
  const rows = all.filter((c) => !c.hidden).flatMap((command) => { const fit = words === '' ? { rank: 0, as: null } : fits(command, words); return fit ? [{ command, ...fit }] : []; });
  rows.sort((a, b) => a.rank - b.rank || kind(a.command) - kind(b.command) || first(a.command) - first(b.command)
    || (words === '' ? 0 : a.command.name.length - b.command.name.length) || a.command.name.localeCompare(b.command.name, 'en'));
  const loose = (rows[0]?.rank ?? 0) > 5;
  return rows.filter((r) => loose || r.rank < 6).map(({ command, as }) => ({ command, as, loose }));
}

const MOST = 40;
const last = ({ text }: Place): string => text.slice(text.lastIndexOf('/') + 1);
const { compare } = new Intl.Collator('en', { sensitivity: 'base' });
/** Folders first; what is hidden comes last. */
const byName = (a: Place, b: Place): number => Number(last(a).startsWith('.')) - Number(last(b).startsWith('.')) || Number(b.dir) - Number(a.dir) || compare(last(a), last(b));

/** Puts it in its place among the first so far. */
function rank<T>(first: T[], x: T, order: (a: T, b: T) => number): void {
  if (first.length === MOST && order(x, first[MOST - 1]!) >= 0) return;
  first.splice(first.findLastIndex((y) => order(y, x) <= 0) + 1, 0, x);
  if (first.length > MOST) first.pop();
}

/** So many files at a time. */
const SOME = 256;

/** `recent`: the files opened last. */
export function* filesFor(all: readonly Place[], written: string, recent: readonly Place[]): Generator<void, Place[]> {
  const words = toCanonical(written).replace(/^\.\//, ''), lower = words.toLowerCase(), folder = lower.lastIndexOf('/') + 1;
  const there: Place[] = [], fit: { p: Place; score: number }[] = [];
  for (const [i, p] of all.entries()) {
    if (i % SOME === SOME - 1) yield;
    if ((folder > 0 || words === '') && !p.text.includes('/', folder) && p.text.toLowerCase().startsWith(lower)) rank(there, p, byName);
    // (After a slash the name at the top counts as one, as it does in a folder.)
    const score = words === '' ? null : fuzzyScore(words, `/${p.text}`);
    if (score !== null) rank(fit, { p, score }, (a, b) => b.score - a.score);
  }
  const found = words === '' ? [...recent, ...there] : [...there, ...fit.map((x) => x.p)];
  return [...new Map(found.map((p) => [p.path, p])).values()].slice(0, MOST);
}
