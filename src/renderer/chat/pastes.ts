// A long text pasted in the chat's field stands there as one word, `[Pasted text #1 +42 lines]`, as Claude Code's own box
// shows it. What was pasted is kept apart, and is in the message, whole and in its place, when that goes. Pure.

export interface Paste { n: number; text: string }
/** Where one stands in a text. */
export interface Mark { from: number; to: number; paste: Paste }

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
    const paste = pastes.find((p) => p.n === Number(m[1]) && markOf(p) === m[0]);
    return paste ? [{ from: m.index, to: m.index + m[0].length, paste }] : [];
  });
}

/** The text as it is sent. */
export function whole(text: string, pastes: readonly Paste[]): string {
  let out = '', at = 0;
  for (const { from, to, paste } of marksIn(text, pastes)) { out += text.slice(at, from) + paste.text; at = to; }
  return out + text.slice(at);
}

/** The next one's number, that nothing here has. */
export const nextNumber = (text: string, pastes: readonly Paste[]): number => 1 + Math.max(0, ...pastes.map((p) => p.n), ...[...text.matchAll(MARK)].map((m) => Number(m[1])));

/** What is put in a text for something pasted there, and what is kept apart with it. */
export function fold(text: string, into: string, pastes: readonly Paste[]): { put: string; pastes: readonly Paste[] } {
  if (!isLong(text)) return { put: text, pastes };
  const known = pastes.find((p) => p.text === text), paste = known ?? { n: nextNumber(into, pastes), text };
  return { put: markOf(paste), pastes: known ? pastes : [...pastes, paste] };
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
