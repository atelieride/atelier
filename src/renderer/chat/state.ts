// The line above the field: what the session is at, or what its last turn came to, in the words of its bar and its row in
// the sidebar. Pure.
import type { Ask } from '@shared/chat/asks';
import { agentsWorking, doing } from '@shared/chat/doing';
import type { LiveState } from '@shared/chat/live';
import type { Pending } from '@shared/chat/pending';
import { duration, say, type AgentItem, type StepWords } from '@shared/chat/step-words';
import { stripOf } from '@shared/chat/strip';
import type { ChatItem, ChatTurn } from '@shared/chat/types';
import { reasonLabel } from '@shared/notifications';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionState } from '@shared/session';
import { waitKind } from '@shared/session-view';
import { relativeTime } from '../history';
import { tchat as tc } from '../i18n/chat';
import { t } from '../i18n/en';
import { dateTime } from '../last-message';
import { nextLabelChange } from '../minute';
import { limitLine, sessionSubtitle, shownState } from '../selectors';
import { asleepLine, asleepSince } from '../sleep-view';
import type { Pause } from './cards/pause';
import { waitsFor } from './cards/words';

export interface StateLine {
  /** Its dot: the state the session's badges draw. */
  tone: SessionState;
  words: StepWords;
  tip: string | null;
  /** What is said beside it, in the place of a time. */
  beside: string | null;
  /** When what it says began, for the time beside it; null: none. */
  since: number | null;
  /** When it says something else by itself, its time included. */
  until: number | null;
  /** The agents at work. */
  agents: AgentItem[];
  /** The words are about them. */
  opens: boolean;
  /** Claude Code shows a menu of its own, that only its terminal has. */
  menu: boolean;
  /** It takes long to start: its terminal may say why. */
  slow: boolean;
  /** There is something to stop. */
  stops: boolean;
  /** The account is signed out: Claude Code's own menu is the way in again. */
  signsIn: boolean;
  /** Its last turn failed for something that may be over by now, and nothing is on its way to it. */
  tries: boolean;
}

const SECOND = 1000;
/** A Claude is there well before this. */
const SLOW_MS = 5 * SECOND;

/** Of nothing but commands of the person's, that Claude Code answered by itself: Claude had no part in it. */
const isOwn = ({ prompt, items }: ChatTurn): boolean => prompt === null && items.length > 0 && items.every((i) => i.k === 'note' && i.note.t === 'command');

/**
 * What a turn came to, and the dot of one that came to no answer: its session says only that it rests. `took`: how long it
 * took, until the transcript says so.
 */
function came(turn: ChatTurn | undefined, took: number | null): [string, Partial<StateLine>?] {
  const how = turn?.end?.how;
  if (!turn || how === 'lost') return [tc.state.ready];
  if (how === 'stopped') return [tc.state.stopped, { tone: 'idle' }];
  if (how === 'error') return [tc.state.failed, { tone: 'error' }];
  const strip = stripOf(turn), ms = turn.end ? turn.end.ms : took, time = ms === null ? null : duration(ms);
  if (strip) return [time === null ? tc.strip.files(strip.files) : tc.state.filesIn(tc.strip.files(strip.files), time)];
  return [time === null ? tc.state.done : tc.state.doneIn(time)];
}

/** While the API is waited for: in how long it is asked again, and for the how manyth time. */
function again({ retry }: LiveState, now: number): { tail: string; until: number | null } | null {
  if (!retry?.wait) return null;
  const { of, until } = retry.wait, left = Math.ceil((until - now) / SECOND);
  return { tail: [...(left > 0 ? [tc.state.again(duration(left * SECOND))] : []), tc.state.tries(retry.n, of)].join(' '), until: left > 0 ? until - (left - 1) * SECOND : null };
}

const atWork = (i: ChatItem): i is AgentItem => i.k === 'agent' && i.status === 'running';
const soonest = (...at: (number | null)[]) => { const known = at.filter((x) => x !== null); return known.length > 0 ? Math.min(...known) : null; };

/** The agents at work. */
const agentsOf = (turns: readonly ChatTurn[]): AgentItem[] => turns.flatMap((x) => x.items.filter(atWork));

/** Whether Esc, in the terminal, would stop something. Agents that go on by themselves aren't stopped by it. */
export function canStop({ session: s, asleep, work }: Pick<TerminalInfo, 'session' | 'asleep' | 'work'>, { turns, live }: { turns: readonly ChatTurn[]; live: LiveState }): boolean {
  if (!s || asleep) return false;
  if (s.compacting) return true;
  if (live.bridge !== 'on') return s.state === 'running';
  // At rest, a turn is over for all but a hook of the person's that still looks at it.
  return live.turn !== null ? live.status !== 'idle' : live.status === 'busy' && !work?.agents && agentsOf(turns).length === 0;
}

/** What a usage limit did, and when Claude goes on; its card, below, says the rest. */
function held({ is, name, when }: Pause): [string, Partial<StateLine>] {
  if (is === 'enter') return [tc.limit.over, {}];
  if (is === 'off') return [tc.limit.stopped(name), { beside: tc.limit.resets(when), tip: tc.limit.waitAgain }];
  return [tc.limit.paused(name), { beside: is === 'late' ? tc.limit.resumesSoon : tc.limit.resumes(when), tip: t.limit.pausedTip }];
}

/** What a line is made of, besides its terminal's own state. */
export interface Known {
  turns: readonly ChatTurn[];
  live: LiveState;
  asks?: readonly Ask[];
  pending?: readonly Pending[];
  /** Claude Code shows one of its own. */
  menu?: boolean;
  /** What is known of the usage limit that stopped it. */
  pause?: Pause | null;
  /** What is said of one that is being started, and since when it is. */
  comes?: string | null;
  since?: number | null;
}

export function stateLine(term: Pick<TerminalInfo, 'session' | 'asleep' | 'work' | 'over'>, { turns, live, asks = [], pending = [], menu = false, pause = null, comes = null, since: began = null }: Known, now: number): StateLine {
  const s = comes === null ? term.session : null, asleep = asleepLine(term, now), last = turns.findLast((x) => !x.left), front = asks[0];
  const agents = asleep || !s ? [] : agentsOf(turns);
  const line = (words: StepWords | string, o: Partial<StateLine> = {}): StateLine => ({ tone: shownState(term) ?? 'idle', words: typeof words === 'string' ? say(words) : words, tip: null, beside: null, since: null, until: null, agents, opens: false, menu: menu && !!s && !asleep, slow: false, stops: canStop(term, { turns, live }), signsIn: false, tries: false, ...o });
  /** With the time gone by since then. */
  const timed = (words: StepWords | string, since: number | null, o: Partial<StateLine>): StateLine => line(words, { ...o, since, until: soonest(o.until ?? null, since === null ? null : since + (Math.floor((now - since) / SECOND) + 1) * SECOND) });
  if (asleep) { const since = asleepSince(term); return line(asleep.text, { tone: 'idle', tip: asleep.tip, until: since === null ? null : nextLabelChange(since, now) }); }
  if (!s) {
    const none = { tone: 'idle' as const, stops: false };
    if (comes !== null && menu) return line(tc.state.first, { ...none, tone: 'waiting', menu });
    const late = comes === null || began === null ? null : began + SLOW_MS;
    if (comes !== null || !term.over) return line(comes ?? tc.state.ready, { ...none, slow: late !== null && late <= now, until: late !== null && late > now ? late : null });
    // That it is over is said in its bar.
    const at = last ? last.end?.at ?? last.at : null;
    return at === null ? line('', none) : line(t.lastMessageTip(relativeTime(at, now)), { ...none, tip: t.lastMessageTip(dateTime(at, now)), until: nextLabelChange(at, now) });
  }
  // What is asked is in a card under it. (A request that is answered in the terminal may be kept from it by what is written there.)
  if (front && !(s.held && front.by !== 'line')) return line(waitsFor(front), { tone: 'waiting' });
  if (s.compacting) return line(t.wait.compacting);
  if (waitKind(s)) return s.held ? line(t.wait.held, { tip: t.wait.heldTip }) : line(tc.asked.waits);
  if (pause) { const [words, its] = held(pause); return line(words, { ...its, until: pause.until }); }
  const limit = limitLine(s, now);
  if (limit) return line(limit.text, { tip: limit.tip });
  if (s.errorReason) {
    const out = reasonLabel(s.errorReason) === reasonLabel('auth');
    return line(reasonLabel(s.errorReason), { tip: t.wait.errorTip(s.errorReason), signsIn: !menu && out, tries: !menu && !out && pending.every((p) => p.is === 'stopped') });
  }
  if (menu) return line(tc.state.menu, { tone: 'waiting' });
  if (s.state === 'running') {
    const is = doing(live, now), words = is?.words ?? say(s.activity ?? 'Thinking'), wait = again(live, now);
    if (wait) return line({ ...words, tail: wait.tail }, { until: wait.until });
    return timed(words, (last && last.end === null ? last.at : live.turn?.at) ?? null, { until: is?.until ?? null, opens: agents.length > 0 && !!is?.agents });
  }
  if (term.work?.counting) {
    const opens = agents.length > 0, words = opens ? agentsWorking(agents.map((a) => a.what)) : sessionSubtitle(s, t.stateLabel, t.wait, term.work, now)!.text;
    return timed(words, Math.min(...term.work.entries.filter((e) => e.counted).map((e) => e.since)), { opens });
  }
  return line(...came(turns.findLast((x) => !x.left && !isOwn(x)), live.took));
}
