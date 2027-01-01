// What a search in a conversation is told: how many times each row says it, the newest first. Where in a row it is, whoever
// shows the row finds out: with the same eyes, and the row's own words. Pure.

/** Whose words are looked in. `mine`: the person's; `work`: files, commands and what else was done. */
export type Among = 'all' | 'mine' | 'claude' | 'work';

/** What a window looks for. `id`: one of its own for each search: asked again with the same, it goes on from where it was. */
export interface ChatSearch {
  id: string;
  words: string;
  among: Among;
  /** The turn the ones it has begin with: it looks in those itself, but for the rows it has only a part of (`cut`). */
  before?: string;
  cut: string[];
  /** A turn whose place among the rows it wants to know. */
  place?: string;
}
/** Longer than anything a person looks for, and more rows than a window has. */
export const MOST_WORDS = 1000, MOST_CUT = 5000;

/** A row that says it. `item`: null for the turn's prompt. `at`: its place among the others, the first of the conversation the lowest. */
export interface FoundRow { turn: string; item: string | null; at: number; count: number }

/** `done`: no others are told. `more`: though there are. `place`: that of the turn asked for, once it is known. */
export interface Found { rows: FoundRow[]; done: boolean; more?: true; place?: number }

/** So many that nobody goes through them one by one: they aren't counted any further. */
export const MOST_HITS = 10_000;
