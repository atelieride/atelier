// Where in a text something was pasted. Pure.

export interface Span { from: number; to: number }
/** Where they stand once the text begins `by` further on, and is this long: what isn't in it any more is left out. */
export const moved = (spans: readonly Span[], by: number, length: number): Span[] =>
  spans.flatMap((s) => { const [from, to] = [s.from + by, s.to + by].map((at) => Math.min(Math.max(at, 0), length)) as [number, number]; return from < to ? [{ from, to }] : []; });
