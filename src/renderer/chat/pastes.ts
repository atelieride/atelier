// A long text pasted in the chat's field stands there as one word, `[Pasted text #1 +42 lines]`, as Claude Code's own box
// shows it. What was pasted is kept apart, and is in the message, whole and in its place, when that goes: Claude is told
// what was pasted, and what the person wrote. Pure.
import type { Span } from '@shared/chat/spans';
import { folds } from '@shared/chat/text';

/** `open`: it stands there as it is, to be read and changed. `own`: the person's own words, though they stand folded. */
export interface Paste { n: number; text: string; open?: true; own?: true }
/** Where one stands in a text. */
export interface Mark { from: number; to: number; paste: Paste }
/** A text as it stands in a field, and its pastes. */
export interface Stood { text: string; pastes: readonly Paste[] }

/** More lines than this, or more characters, leave no room for what is written around them. */
const LINES = 30, LONG = 4000;
const MARK = /\[Pasted text #(\d+)(?: \+\d+ lines)?\]/g;

/** The blank ones after the last aside. */
export const linesIn = (text: string): number => text.trimEnd().split('\n').length;
export const isLong = (text: string): boolean => text.length > LONG || linesIn(text) > LINES;

/** The word that stands for it. */
export function markOf({ n, text }: Paste): string {
  const lines = linesIn(text);
  return `[Pasted text #${n}${lines > 1 ? ` +${lines} lines` : ''}]`;
}

/** The pastes of a text, first to last. A word like theirs that stands for none of them is a word. */
export function marksIn(text: string, pastes: readonly Paste[]): Mark[] {
  return [...text.matchAll(MARK)].flatMap((m) => {
    const paste = pastes.find((p) => !p.open && p.n === Number(m[1]) && markOf(p) === m[0]);
    return paste ? [{ from: m.index, to: m.index + m[0].length, paste }] : [];
  });
}

/** And with them the ones that stand there as they are, unless somebody changed them: then those are written, too. */
function standing(text: string, pastes: readonly Paste[]): Mark[] {
  const all = marksIn(text, pastes);
  // The longest first: a part of it may have been pasted for itself.
  for (const paste of pastes.filter((p) => p.open).sort((a, b) => b.text.length - a.text.length)) {
    for (let from = text.indexOf(paste.text); from >= 0; from = text.indexOf(paste.text, from + 1)) {
      const to = from + paste.text.length;
      if (all.some((m) => m.from < to && m.to > from)) continue;
      all.push({ from, to, paste });
      break;
    }
  }
  return all.sort((a, b) => a.from - b.from);
}

/** The text as it is sent, and where in it something was pasted. */
export function whole(text: string, pastes: readonly Paste[]): { text: string; pasted: Span[] } {
  const pasted: Span[] = [];
  let out = '', at = 0;
  for (const { from, to, paste } of standing(text, pastes)) {
    out += text.slice(at, from);
    if (!paste.own) pasted.push({ from: out.length, to: out.length + paste.text.length });
    out += paste.text;
    at = to;
  }
  return { text: out + text.slice(at), pasted };
}

/** Those of them that stand there, in whichever way. */
export const standingIn = (text: string, pastes: readonly Paste[]): Paste[] => [...new Set([...marksIn(text, pastes).map((m) => m.paste), ...pastes.filter((p) => p.open && text.includes(p.text))])];

/** Out of what was saved, whatever it holds. */
export const savedPastes = (saved: unknown): Paste[] => (Array.isArray(saved) ? saved : []).flatMap((p: Partial<Record<keyof Paste, unknown>> | null): Paste[] =>
  (typeof p?.n === 'number' && typeof p.text === 'string' ? [{ n: p.n, text: p.text, ...(p.open === true ? { open: true } : {}), ...(p.own === true ? { own: true } : {}) }] : []));

const numbersIn = (text: string, pastes: readonly Paste[]): number[] => [...pastes.map((p) => p.n), ...[...text.matchAll(MARK)].map((m) => Number(m[1]))];
/** The next one's number, that nothing here has. */
export const nextNumber = (text: string, pastes: readonly Paste[]): number => 1 + Math.max(0, ...numbersIn(text, pastes));

/** What is put in a text for something pasted there, and what is kept apart with it. `own`: it is the person's own words. */
export function fold(text: string, into: string, pastes: readonly Paste[], own = false): { put: string; pastes: readonly Paste[] } {
  // The break it ends with goes at the first key, and it is what was pasted all the same.
  const long = isLong(text), its = long ? text : text.trimEnd();
  if (!long && (own || !folds(its))) return { put: text, pastes };
  const known = pastes.find((p) => p.text === its && !!p.own === own);
  const paste: Paste = known ?? { n: long ? nextNumber(into, pastes) : 0, text: its, ...(long ? {} : { open: true }), ...(own ? { own } : {}) };
  return { put: long ? markOf(paste) : text, pastes: known ? pastes : [...pastes, paste] };
}

/** What is put in a text for one that stood in another field, and what is kept apart with it: one whose number is taken here has the next. */
export function carried({ text, pastes: its }: Stood, into: string, pastes: readonly Paste[]): { put: string; pastes: readonly Paste[] } {
  const all = [...pastes], taken = new Set(numbersIn(into, pastes));
  let out = '', at = 0;
  for (const { from, to, paste } of marksIn(text, its)) {
    let as = all.find((p) => p.text === paste.text && p.own === paste.own);
    if (!as) {
      as = taken.has(paste.n) ? { ...paste, n: nextNumber(`${into}\n${text}`, [...all, ...its]) } : paste;
      all.push(as);
      taken.add(as.n);
    }
    out += text.slice(at, from) + markOf(as);
    at = to;
  }
  for (const p of its) if (p.open && !all.some((x) => x.open && x.text === p.text)) all.push(p);
  return { put: out + text.slice(at), pastes: all };
}

/** A message as it stands in a field, with what was pasted in it. */
export function placed(text: string, pasted: readonly Span[] = []): Stood {
  const written = pasted.reduceRight((s, { from, to }) => s.slice(0, from) + s.slice(to), text);
  let out = '', at = 0, pastes: readonly Paste[] = [];
  for (const { from, to } of pasted) {
    const its = fold(text.slice(from, to), written, pastes);
    out += text.slice(at, from) + its.put;
    pastes = its.pastes;
    at = to;
  }
  return { text: out + text.slice(at), pastes };
}

/** Where the caret, or an end of what is selected, goes: never into a paste. From one side of it to the other; put there, to the nearer one. */
export function outside(at: number, was: number, marks: readonly Mark[]): number {
  const m = marks.find((x) => at > x.from && at < x.to);
  if (!m) return at;
  if (was <= m.from) return m.to;
  if (was >= m.to) return m.from;
  return at - m.from < m.to - at ? m.from : m.to;
}

/**
 * An edit made `now` of `was` and cut some of its `marks`: what is to be replaced in `now`, with what, for nothing of them
 * to be left. Null: it cut none.
 */
export function broken(was: string, now: string, marks: readonly Mark[]): { from: number; to: number; put: string } | null {
  const least = Math.min(was.length, now.length);
  let from = 0, after = 0;
  while (from < least && was[from] === now[from]) from++;
  while (after < least - from && was[was.length - 1 - after] === now[now.length - 1 - after]) after++;
  const to = was.length - after, moved = now.length - was.length;
  const cut = marks.filter((m) => m.from < to && m.to > from && (m.from < from || m.to > to));
  if (cut.length === 0) return null;
  return { from: Math.min(from, cut[0]!.from), to: Math.max(to, cut.at(-1)!.to) + moved, put: now.slice(from, to + moved) };
}
