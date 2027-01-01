// Since when what a session's chat shows is news to the person: from when they stopped looking at it, having been at its
// end, to when they came back. A line stands over the first turn that ended in between. It comes while nobody looks, and
// then nothing of it moves in front of them: it goes when they write, when they leave the chat for something else, or for
// a newer one while they are away again. Kept by terminal, through reloads and restarts.
import type { ChatTurn } from '@shared/chat/types';
import { RECAP_MAX_MS } from '@shared/recap/limits';
import { Each, useEach } from './each';

/** Nobody looked in between. `to`: null while they are away still. */
export interface Away { from: number; to: number | null }

export interface Look {
  /** Somebody is looking at it. */
  here: boolean;
  /** They have been at its end since they came back. */
  all: boolean;
  /** The last one first; the one before it for as long as the line is of that. None: nobody has looked at it before. */
  away: readonly Away[];
}
export const NOT_YET: Look = { here: false, all: false, away: [] };

/** Passing by isn't looking: nor has all there is come to the page yet. */
const GLANCE_MS = 1000;
/** An absence this long has a Recap: as long as those it tells of by itself. The person is away, too, when they haven't touched anything for as long. */
export const AWAY_MS = 10 * 60_000;
const HOUR_MS = 3600_000;

const inIt = ({ left: gone, end }: ChatTurn, { from, to }: Away): boolean => !gone && end !== null && end.at !== null && end.at > from && (to === null || end.at <= to);
/** Something ended while they were away. `turns`: the last ones; null: not here yet. */
const isNews = (turns: readonly ChatTurn[] | null, away: Away | undefined): boolean => away !== undefined && turns !== null && turns.some((t) => inIt(t, away));

/**
 * The turn the line is over, by its first part, of those on the page, and the absence it is of. None over the first one
 * there: either what is new begins earlier, on a page still to come, or there is nothing to part it from.
 */
export function lineOf(turns: readonly ChatTurn[], aways: readonly Away[]): { turn: string; away: Away } | null {
  for (const away of aways) {
    const its = turns.find((t) => inIt(t, away));
    if (!its) continue;
    const turn = its.of ?? its.id, at = turns.findIndex((t) => t.id === turn);
    return turns.slice(0, Math.max(0, at)).some((t) => !t.left || t.items.length > 0) ? { turn, away } : null;
  }
  return null;
}

/**
 * Since when Recap tells of an absence: no further back than it goes, to the hour, for that not to change by the minute.
 * null: it was too short for one, or what ended in it did longer ago than that.
 */
export function recapOf({ from, to }: Away, turns: readonly ChatTurn[], now: number): number | null {
  if ((to ?? now) - from < AWAY_MS) return null;
  const since = Math.max(from, Math.ceil((now - RECAP_MAX_MS) / HOUR_MS) * HOUR_MS);
  return isNews(turns, { from: since, to }) ? since : null;
}

/** Somebody looks at it. */
export function came(look: Look, at: number, turns: readonly ChatTurn[] | null): Look {
  if (look.here) return look;
  const [last, ...before] = look.away, now = last && { from: last.from, to: at };
  return { here: true, all: false, away: !now ? [] : isNews(turns, now) ? [now] : [now, ...before] };
}

/** They are at its end. */
export const read = (look: Look): Look => (!look.here || look.all ? look : { ...look, all: true });

/** Nobody looks any more, since `at`. */
export function left(look: Look, at: number, turns: readonly ChatTurn[] | null): Look {
  if (!look.here) return look;
  const [last, ...before] = look.away, news = isNews(turns, last);
  // Not read to its end, it is all new still.
  if (last && (turns === null || at - last.to! < GLANCE_MS || (news && !look.all))) return { here: false, all: false, away: [{ from: last.from, to: null }, ...before] };
  return { here: false, all: false, away: [{ from: at, to: null }, ...(news ? [last!] : before)] };
}

export const KEY = 'atelier.chat.looked';
/** Terminals come and go: this many are kept, the ones looked at last. */
export const MOST = 200;

/** Of the chats on this window's screen; of the others, since when what they show is news is what is saved. */
export class Looks {
  private readonly now = new Each<Look>();

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) {}

  readonly get = (id: string): Look | undefined => this.now.get(id);
  on(id: string, cb: () => void): () => void { return this.now.on(id, cb); }

  /** It is on screen, whether somebody looks or not. */
  opens(id: string): Look {
    const from = this.saved().get(id), look = from === undefined ? NOT_YET : { ...NOT_YET, away: [{ from, to: null }] };
    this.now.set(id, look);
    return look;
  }
  came(id: string, at: number, turns: readonly ChatTurn[] | null): void { this.is(id, (l) => came(l, at, turns)); }
  read(id: string): void { this.is(id, read); }
  left(id: string, at: number, turns: readonly ChatTurn[] | null): void {
    const was = this.now.get(id), is = this.is(id, (l) => left(l, at, turns));
    if (is && is !== was) this.save(id, is.away[0]!.from);
  }
  /** Nothing in it is new any more. */
  none(id: string, at: number): void {
    if (this.is(id, (l) => ({ ...l, all: l.here, away: [] }))) this.save(id, at);
  }
  /** Off the screen, and the line with it. */
  closes(id: string, at: number, turns: readonly ChatTurn[] | null): void {
    this.left(id, at, turns);
    this.now.set(id, undefined);
  }

  private is(id: string, to: (look: Look) => Look): Look | null {
    const was = this.now.get(id);
    if (!was) return null;
    const is = to(was);
    if (is !== was) this.now.set(id, is);
    return is;
  }

  /** Another window may have saved its own. */
  private save(id: string, from: number): void {
    const all = this.saved();
    all.delete(id);
    all.set(id, from);
    try { this.storage?.setItem(KEY, JSON.stringify([...all].slice(-MOST))); } catch { /* it holds for as long as it is on screen */ }
  }

  private saved(): Map<string, number> {
    try {
      const all: unknown = JSON.parse(this.storage?.getItem(KEY) ?? '[]');
      return new Map((Array.isArray(all) ? all : []).filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'number'));
    } catch { return new Map(); }
  }
}

function windowStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
export const looks = new Looks(windowStorage());
export const useLook = (id: string): Look | undefined => useEach(looks, id);
