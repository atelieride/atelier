import type { BackgroundWork } from '@shared/background';
import type { Ask } from '@shared/chat/asks';
import { NOT_LIVE, type LiveState } from '@shared/chat/live';
import type { Pending } from '@shared/chat/pending';
import { plainly } from '@shared/chat/step-words';
import type { ChatItem, ChatTurn, TurnDid, TurnEnd } from '@shared/chat/types';
import { reasonLabel } from '@shared/notifications';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { describe, expect, test } from 'vitest';
import { agent, edit } from '../../../tests/support/chat-steps';
import { begins, calls, hear, on, row, words, type Told } from '../../../tests/support/chat-live';
import { t } from '../i18n/en';
import { shownState } from '../selectors';
import type { Pause } from './cards/pause';
import { canStop, stateLine } from './state';

const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const session = (o: Partial<SessionInfo> = {}) => ({ sessionId: 's', state: 'running', title: null, activity: null, waitingFor: null, compacting: false, errorReason: null, unread: false, updatedAt: NOW, lastMessageAt: null, ...o }) as SessionInfo;
const term = (o: Partial<SessionInfo> = {}, more: Partial<TerminalInfo> = {}) => ({ id: 't', session: session(o), ...more }) as TerminalInfo;
const turn = (o: Partial<ChatTurn> = {}): ChatTurn => ({ id: 'p1', at: NOW - 12_000, prompt: { text: 'Go', command: null, images: [] }, items: [], end: null, ...o });
const end = (how: TurnEnd['how'], ms: number | null = 72_000): TurnEnd => ({ at: NOW - 1000, ms, how });
const did = (files: number): TurnDid => ({ files: Array.from({ length: files }, (_, i) => ({ path: `/p/${i}.ts`, added: 1, removed: 0 })), tests: null });
const live = (...told: Told[]) => hear({ ...on, status: 'busy' }, NOW - 5000, begins(), { t: 'step', n: 1 }, ...told);
const says = (term: TerminalInfo, o: { turns?: ChatTurn[]; live?: LiveState; comes?: string; menu?: boolean } = {}) => {
  const s = stateLine(term, { ...o, turns: o.turns ?? [], live: o.live ?? NOT_LIVE }, NOW);
  return [s.tone, plainly(s.words), s.since === null ? null : NOW - s.since];
};
const work = (o: Partial<BackgroundWork>) => ({ counting: true, agents: 0, shells: 0, monitors: 0, other: 0, idle: 0, items: [], crons: [], entries: [], nextChange: null, ...o }) as BackgroundWork;

describe('the line above the field', () => {
  test('while Claude works: what it is at, since its turn began', () => {
    const read = calls(0, 'Read', { file_path: '/p/src/total.ts' });
    expect(says(term(), { turns: [turn()], live: live(read) })).toEqual(['running', 'Reading total.ts', 12_000]);
    expect(says(term(), { live: live(calls(0, 'Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' }), row(0), calls(1, 'Grep', { pattern: 'addVat', path: '/p/src' })) })[1]).toBe('Searching for addVat in src');
    // The words the bar has come from main, a moment later.
    expect(says(term({ activity: 'Thinking' }), { turns: [turn()], live: live(...words(0, 'The sum')) })).toEqual(['running', 'Writing the answer', 12_000]);
    // The prompt isn't in the transcript yet.
    expect(says(term(), { turns: [turn({ end: end('done') })], live: live(read) })).toEqual(['running', 'Reading total.ts', 5000]);
    expect(says(term())).toEqual(['running', 'Thinking', null]);
  });

  test('without a bridge: the bar’s own words', () => {
    expect(says(term({ activity: 'Running the cart tests' }), { turns: [turn()] })).toEqual(['running', 'Running the cart tests', 12_000]);
  });

  test('the API is asked again: in how long, and which try it is', () => {
    const again = (until: number, n = 3): LiveState => hear(live({ t: 'retry', n }), NOW - 100, { t: 'wait', n, of: 10, until, why: 'busy' });
    const line = (s: LiveState) => says(term(), { turns: [turn()], live: s })[1];
    expect(line(again(NOW + 7400))).toBe('The API is busy, trying again in 8 s (3 of 10)');
    expect(line(again(NOW + 200))).toBe('The API is busy, trying again in 1 s (3 of 10)');
    expect(line(again(NOW + 92_000))).toBe('The API is busy, trying again in 1 min 32 s (3 of 10)');
    expect(line(again(NOW - 10))).toBe('The API is busy, trying again (3 of 10)');
    expect(line(live({ t: 'retry', n: 3 }))).toBe('The API didn’t answer, trying again');
    // One time in it is enough.
    const since = (s: LiveState) => says(term(), { turns: [turn()], live: s })[2];
    expect([since(again(NOW + 7400)), since(again(NOW - 10)), since(live({ t: 'retry', n: 3 }))]).toEqual([null, null, 12_000]);
  });

  test('something waits for the person', () => {
    const asks = { state: 'waiting', waitingFor: 'permission', activity: 'waiting: Bash npm test' } as const, at = { turns: [turn()], live: live(calls(0, 'Bash', { command: 'npm test' }), row(0)) };
    expect(says(term(asks), at)).toEqual(['waiting', 'Waiting for your answer', null]);
    expect(says(term({ ...asks, waitingFor: 'question' }), at)).toEqual(['waiting', 'Waiting for your answer', null]);
    expect(says(term({ ...asks, held: true }), at)).toEqual(['waiting', 'Clear your message to answer', null]);
    expect(stateLine(term({ ...asks, held: true }), { turns: [], live: NOT_LIVE }, NOW).tip).toMatch(/Ctrl\+S/);
  });

  test('what is asked is in a card: the line says which kind of answer it waits for', () => {
    const its = { n: 1, at: 1, who: null, by: 'line' as const }, q = { question: 'Which?', header: null, several: false, options: [] };
    const run: Ask = { ...its, k: 'permission', tool: 'Bash', what: { t: 'run', command: 'npm test', out: null, exit: null, tests: null, background: false }, why: null, offers: [] };
    const line = (o: Partial<SessionInfo>, ...asks: Ask[]) => { const s = stateLine(term(o), { turns: [turn()], live: live(calls(0, 'Bash', { command: 'npm test' }), row(0)), asks }, NOW); return [s.tone, plainly(s.words), s.since]; };
    const waits = { state: 'waiting', waitingFor: 'permission' } as const;
    expect(line(waits, run)).toEqual(['waiting', 'Waiting for your answer', null]);
    expect(line(waits, { ...its, k: 'question', questions: [q, q] })).toEqual(['waiting', 'Claude has 2 questions', null]);
    expect(line(waits, { ...its, k: 'plan', md: '# A', auto: false }, run)).toEqual(['waiting', 'The plan is ready for you', null]);
    // An agent asks, and Claude goes on: it is told all the same, whatever the session's badge says.
    expect(line({}, { ...run, who: 'tests' })).toEqual(['waiting', 'Waiting for your answer', null]);
    // What is written in the terminal's own box keeps a request from it: only one that is answered there minds.
    expect(line({ ...waits, held: true }, run)).toEqual(['waiting', 'Waiting for your answer', null]);
    expect(line({ ...waits, held: true }, { ...run, by: 'screen' })).toEqual(['waiting', 'Clear your message to answer', null]);
    // Asleep nobody asks.
    expect(stateLine(term(waits, { asleep: { since: NOW } as TerminalInfo['asleep'] }), { turns: [], live: NOT_LIVE, asks: [run] }, NOW).tone).toBe('idle');
  });

  test('Claude Code shows a menu of its own: only the terminal has it', () => {
    const line = (t: TerminalInfo, menu: boolean, turns: ChatTurn[] = [], live = on) => { const l = stateLine(t, { turns, live, menu }, NOW); return [plainly(l.words), l.menu]; };
    // It waits for the person, whatever its session's badge says.
    expect(stateLine(term({ state: 'done' }), { turns: [], live: on, menu: true }, NOW).tone).toBe('waiting');
    const says = ['Claude Code opened a menu', true], done = [turn({ end: end('done', 3000) })];
    // As it starts, or over a conversation; with agents that go on too, and while Claude works.
    expect(line(term({ state: 'idle' }), true)).toEqual(says);
    expect(line(term({ state: 'done' }), true, done)).toEqual(says);
    expect(line(term({ state: 'done' }, { work: work({ shells: 1, items: [{ kind: 'shell', label: 'npm run build', counted: true }], entries: [{ id: 'a', kind: 'shell', label: 'npm run build', since: NOW, counted: true }] }) }), true)).toEqual(says);
    expect(line(term(), true, [turn()], live())).toEqual(says);
    expect(stateLine(term(), { turns: [turn()], live: live(), menu: true }, NOW).stops).toBe(true);
    // It is gone.
    expect([line(term({ state: 'done' }), false, done), line(term(), false, [turn()])]).toEqual([['Done in 3 s', false], ['Thinking', false]]);
    // What has to be known first is said, and the menu can be seen all the same.
    expect(line(term({ state: 'waiting', waitingFor: 'permission' }), true)).toEqual(['Waiting for your answer', true]);
    expect(line(term({ state: 'error', errorReason: 'overloaded' }), true)).toEqual([reasonLabel('overloaded'), true]);
    expect(line(term({ state: 'done' }, { asleep: { since: NOW } as TerminalInfo['asleep'] }), true)[1]).toBe(false);
    expect(line({ session: null } as TerminalInfo, true)[1]).toBe(false);
  });

  test('signed out: there is a way to sign in, unless its menu is open already', () => {
    const signs = (reason: string | null, menu = false) => stateLine(term({ state: reason ? 'error' : 'done', errorReason: reason }), { turns: [], live: on, menu }, NOW).signsIn;
    expect([signs('authentication_failed'), signs('auth'), signs('overloaded'), signs('rate_limit'), signs(null), signs('auth', true)]).toEqual([true, true, false, false, false, false]);
    expect(stateLine(term({ state: 'error', errorReason: 'auth' }, { asleep: { since: NOW } as TerminalInfo['asleep'] }), { turns: [], live: on }, NOW).signsIn).toBe(false);
  });

  test('a turn that failed can be tried again, but for what another try can’t get over, and once', () => {
    const again = (reason: string | null, more: { menu?: boolean; pending?: Pending[] } = {}, o: Partial<SessionInfo> = {}) => stateLine(term({ state: reason ? 'error' : 'done', errorReason: reason, ...o }), { turns: [turn({ end: end('error') })], live: on, ...more }, NOW).tries;
    expect(['overloaded', 'server_error', 'invalid_request', 'something_new', 'rate_limit'].map((r) => again(r))).toEqual([true, true, true, true, true]);
    // Signed out there is another way; a limit has its own wait; and a menu is in the way.
    expect([again('auth'), again('rate_limit', {}, { limitPause: { since: NOW, resetsAt: NOW + 60_000 } }), again('overloaded', { menu: true }), again(null)]).toEqual([false, false, false, false]);
    expect(stateLine(term({ state: 'error', errorReason: 'overloaded' }, { asleep: { since: NOW } as TerminalInfo['asleep'] }), { turns: [], live: on }, NOW).tries).toBe(false);
    // Something is on its way to it already. What was stopped, or didn't go in, isn't.
    const one = (is: Pending['is'], o: Partial<Pending> = {}): Pending => ({ key: is, text: 'Try again', as: 'words', images: [], is, ...o });
    expect([again('overloaded', { pending: [one('going')] }), again('overloaded', { pending: [one('stopped'), one('busy')] })]).toEqual([false, false]);
    expect(again('overloaded', { pending: [one('stopped'), one('stopped', { not: 'unsure' })] })).toBe(true);
  });

  test('what Claude Code has ended by itself can’t be stopped, though a hook of the person’s still looks at it', () => {
    const at = live(), stops = (status: LiveState['status']) => canStop(term(), { turns: [turn()], live: { ...at, status } });
    expect([at.turn !== null, stops('busy'), stops('waiting'), stops('idle')]).toEqual([true, true, true, false]);
  });

  test('what the bar and the row say of it otherwise', () => {
    const tip = (t: TerminalInfo) => stateLine(t, { turns: [], live: NOT_LIVE }, NOW).tip;
    expect(says(term({ compacting: true, activity: 'edit total.ts' }), { turns: [turn()] })).toEqual(['running', 'Compacting…', null]);
    const paused = term({ state: 'error', errorReason: 'rate_limit', limitPause: { since: NOW, resetsAt: NOW + 60_000 } });
    expect(says(paused, { turns: [turn({ end: end('error') })] })).toEqual(['idle', expect.stringMatching(/^Usage limit · continues at /), null]);
    expect(tip(paused)).toBe(t.limit.pausedTip);
    const failed = term({ state: 'error', errorReason: 'overloaded', activity: 'overloaded' });
    expect(says(failed, { turns: [turn({ end: end('error') })] })).toEqual(['error', expect.stringMatching(/overloaded/i), null]);
    expect(tip(failed)).toBe(t.wait.errorTip('overloaded'));
    const asleep = term({ state: 'done', lastMessageAt: NOW - 3_600_000 }, { asleep: { since: NOW - 60_000 } as TerminalInfo['asleep'] });
    expect(says(asleep, { turns: [turn({ end: end('done') })] })).toEqual(['idle', expect.stringMatching(/^Asleep · 1h/), null]);
    expect(tip(asleep)).toMatch(/^Asleep since /);
    expect(says({ session: null } as TerminalInfo)).toEqual(['idle', 'Ready', null]);
  });

  test('a session that is over says when something was last said there, as its bar says that it is over; nothing goes on in it', () => {
    const over = { session: null, over: { sessionId: 's', title: 'Fix', cwd: '/p' } } as TerminalInfo, one = agent(null, { id: 'a1', status: 'running' }), HOUR = 3_600_000;
    const turns = [turn({ items: [one], end: { ...end('lost')!, at: NOW - 2 * HOUR } }), turn({ id: 'p2', left: true, end: { ...end('done')!, at: NOW - HOUR } })], line = stateLine(over, { turns, live: live() }, NOW);
    expect([says(over, { turns }), line.agents, line.stops]).toEqual([['idle', 'Last message 2h ago', null], [], false]);
    expect([line.tip, line.until]).toEqual([expect.stringMatching(/^Last message .*\d\d:\d\d$/), NOW + HOUR]);
    // One without an end, as far as was read; and none at all.
    expect(says(over, { turns: [turn({ at: NOW - 5 * 60_000 })] })).toEqual(['idle', 'Last message 5m ago', null]);
    expect(says(over)).toEqual(['idle', '', null]);
  });

  test('one that is being started again says that, from before it leaves', () => {
    const left = { session: null, over: { sessionId: 's', title: 'Fix', cwd: '/p', comes: true } } as TerminalInfo, at = { turns: [turn()], live: live(), comes: 'Restarting…' };
    expect([says(term(), at), says(left, at), stateLine(term(), at, NOW).stops]).toEqual([['idle', 'Restarting…', null], ['idle', 'Restarting…', null], false]);
  });

  test('one that is being started: what is asked before it is there is in its terminal, and so may be what takes it long', () => {
    const comes = { session: null, over: { sessionId: null, title: 'Fix', cwd: '/p', comes: true } } as TerminalInfo;
    const line = (o: { menu?: boolean; since?: number }) => { const l = stateLine(comes, { turns: [], live: NOT_LIVE, comes: 'Starting…', ...o }, NOW); return [l.tone, plainly(l.words), l.menu, l.slow, l.until === null ? null : l.until - NOW]; };
    expect(line({})).toEqual(['idle', 'Starting…', false, false, null]);
    expect(line({ since: NOW - 4000 })).toEqual(['idle', 'Starting…', false, false, 1000]);
    expect(line({ since: NOW - 5000 })).toEqual(['idle', 'Starting…', false, true, null]);
    expect(line({ since: NOW - 5000, menu: true })).toEqual(['waiting', 'Claude Code asks something first', true, false, null]);
    expect(stateLine(term(), { turns: [], live: on, since: NOW - 60_000 }, NOW).slow).toBe(false);
  });

  test('at rest: what the last turn came to', () => {
    const at = (...turns: ChatTurn[]) => says(term({ state: 'done' }), { turns });
    expect(at(turn({ end: end('done'), did: did(4) }))).toEqual(['done', '4 files changed in 1 min 12 s', null]);
    expect(at(turn({ end: end('done'), did: did(1) }))).toEqual(['done', '1 file changed in 1 min 12 s', null]);
    expect(at(turn({ end: end('done', 3000) }))).toEqual(['done', 'Done in 3 s', null]);
    expect(at(turn({ end: end('done', null), did: did(2) }))[1]).toBe('2 files changed');
    expect(at(turn({ end: end('done', null) }))[1]).toBe('Done');
    // Its dot says no more than its words: Claude Code rests, whatever the turn came to.
    expect(at(turn({ end: end('stopped'), did: did(2) }))).toEqual(['idle', 'Stopped', null]);
    expect(at(turn({ end: end('error') }))).toEqual(['error', 'It ended with an error', null]);
    // Its end is read a moment later, and then it is the same that its bridge told.
    expect(at(turn({ items: [edit()] }))[1]).toBe('Done');
    const ends = (o: Partial<ChatTurn>) => says(term({ state: 'done' }), { turns: [turn({ end: end('done', 9000) }), turn({ id: 'p2', ...o })], live: { ...on, took: 3000 } })[1];
    expect([ends({}), ends({ end: end('done', 3000) }), ends({ end: end('done', null) }), ends({ end: end('stopped') })]).toEqual(['Done in 3 s', 'Done in 3 s', 'Done', 'Stopped']);
    // Turns taken back are no longer part of it.
    expect(at(turn({ end: end('done', 3000) }), turn({ id: 'p2', left: true, end: end('stopped') }))[1]).toBe('Done in 3 s');
    expect(says(term({ state: 'idle' }), { turns: [turn({ end: end('stopped') })] })).toEqual(['idle', 'Stopped', null]);
    expect(says(term({ state: 'idle' }))).toEqual(['idle', 'Ready', null]);
    // Claude Code closed in the middle of it, and is back.
    expect(says(term({ state: 'idle' }), { turns: [turn({ end: end('lost') })] })).toEqual(['idle', 'Ready', null]);
  });

  test('a command that Claude had no part in changes nothing of it, whenever it is read', () => {
    const config: ChatItem = { k: 'note', id: 'c1', note: { t: 'command', name: '/config', args: '', out: null, failed: false } } as ChatItem;
    const own = turn({ id: 'c1', prompt: null, items: [config], end: end('done', null) }), at = (...turns: ChatTurn[]) => says(term({ state: 'idle' }), { turns })[1];
    expect(at(own)).toBe('Ready');
    expect(at(turn({ end: end('done', 3000) }), own)).toBe('Done in 3 s');
    expect(at(turn({ end: end('stopped') }), own, { ...own, id: 'c2' })).toBe('Stopped');
    // What Claude did by itself is a turn of its own.
    expect(at(turn({ end: end('stopped') }), turn({ id: 'n1', prompt: null, items: [config, edit()], end: end('done', 3000) }))).toBe('Done in 3 s');
  });

  test('work that goes on after its turn', () => {
    const entries = [{ id: 'a', kind: 'agent', label: 'x', since: NOW - 100_000, counted: true }, { id: 'b', kind: 'agent', label: 'y', since: NOW - 40_000, counted: true }, { id: 'c', kind: 'shell', label: 'z', since: NOW - 900_000, counted: false }] as BackgroundWork['entries'];
    const rests = (items: ChatItem[], w: Partial<BackgroundWork>) => says(term({ state: 'done' }, { work: work({ entries, ...w }) }), { turns: [turn({ items, end: end('done') })] });
    const one = agent('Explore', { id: 'a1', status: 'running' }), two = agent(null, { id: 'a2', status: 'running', what: 'Read the tax rules' }), over = agent(null, { id: 'a3' });
    expect(rests([one, two, over], { agents: 2 })).toEqual(['running', '2 agents working', 100_000]);
    expect(rests([one, over], { agents: 1 })).toEqual(['running', 'An agent is working: Find who uses the total', 100_000]);
    // What isn't an agent, as the row says it.
    expect(rests([], { shells: 1, items: [{ kind: 'shell', label: 'npm run build', counted: true }] })).toEqual(['running', 'In background · npm run build', 100_000]);
  });

  test('the agents at work, wherever they were started', () => {
    const one = agent(null, { id: 'a1', status: 'running' }), two = agent(null, { id: 'a2', status: 'running' }), over = agent(null, { id: 'a3' });
    const agents = (t: TerminalInfo, turns: ChatTurn[]) => stateLine(t, { turns, live: NOT_LIVE }, NOW).agents.map((a) => a.id);
    const turns = [turn({ items: [one, over], end: end('done') }), turn({ id: 'p2', items: [two] })];
    expect(agents(term(), turns)).toEqual(['a1', 'a2']);
    // Of a session that is over nothing goes on.
    expect(agents(term({}, { asleep: { since: NOW } as TerminalInfo['asleep'] }), turns)).toEqual([]);
  });

  test('the words that open on them', () => {
    const one = agent(null, { id: 'a1', status: 'running' }), turns = [turn({ items: [one] })], opens = (t: TerminalInfo, at: LiveState = NOT_LIVE, of = turns) => stateLine(t, { turns: of, live: at }, NOW).opens;
    expect(opens(term(), live(calls(0, 'Agent', { description: 'x', prompt: 'y' }, 'a1'), row(0)))).toBe(true);
    expect(opens(term(), live(calls(0, 'Read', { file_path: '/p/a.ts' }), row(0)))).toBe(false);
    // It has just ended, and is told a little longer: there is nothing to open on.
    const over = hear(live(calls(0, 'Agent', { description: 'x', prompt: 'y' }, 'a1'), row(0)), NOW - 300, { t: 'done', id: 'a1' });
    expect(says(term(), { live: over })[1]).toBe('An agent is working: x');
    expect(opens(term(), over, [turn({ items: [agent(null, { id: 'a1' })] })])).toBe(false);
    expect(opens(term({ state: 'done' }, { work: work({ agents: 1 }) }))).toBe(true);
    expect(opens(term({ state: 'done' }, { work: work({ shells: 1 }) }), NOT_LIVE, [])).toBe(false);
    expect(opens(term({ state: 'done' }))).toBe(false);
  });

  test('when it says something else by itself', () => {
    const until = (t: TerminalInfo, o: { turns?: ChatTurn[]; live?: LiveState } = {}) => { const at = stateLine(t, { turns: o.turns ?? [], live: o.live ?? NOT_LIVE }, NOW).until; return at === null ? null : at - NOW; };
    // The seconds beside it.
    expect(until(term(), { turns: [turn()] })).toBe(1000);
    expect(until(term(), { turns: [turn({ at: NOW - 12_300 })] })).toBe(700);
    // The seconds in it.
    const again = hear(live({ t: 'retry', n: 1 }), NOW - 100, { t: 'wait', n: 1, of: 10, until: NOW + 7400, why: 'busy' });
    expect(until(term(), { turns: [turn()], live: again })).toBe(400);
    expect(until(term(), { turns: [turn()], live: hear(live({ t: 'retry', n: 1 }), NOW - 100, { t: 'wait', n: 1, of: 10, until: NOW - 5, why: 'busy' }) })).toBe(null);
    // A step just over is told a little longer.
    const read = hear(live(calls(0, 'Read', { file_path: '/p/a.ts' }), row(0), calls(1, 'Bash', { command: 'ls' }, 'c1'), row(1)), NOW - 600, { t: 'done', id: 'c0' }, { t: 'done', id: 'c1' });
    expect(until(term(), { turns: [turn()], live: read })).toBe(400);
    expect(until(term({ state: 'done', lastMessageAt: NOW - 90_000 }, { asleep: { since: NOW - 60_000 } as TerminalInfo['asleep'] }))).toBe(30_000);
    expect(until(term({ state: 'waiting', waitingFor: 'permission' }), { turns: [turn()] })).toBe(null);
    expect(until(term({ state: 'done' }), { turns: [turn({ end: end('done') })] })).toBe(null);
  });

  test('there is something to stop', () => {
    const stops = (t: TerminalInfo, live: LiveState, turns: ChatTurn[] = []) => stateLine(t, { turns, live }, NOW).stops, at = (status: LiveState['status'], waiting: string | null = null) => hear(on, NOW - 5000, { t: 'state', status, waiting });
    const asks = term({ state: 'waiting', waitingFor: 'permission' }), done = term({ state: 'done' }), one = agent(null, { id: 'a1', status: 'running' });
    // A turn, whatever it is at; and what runs without one: a line for the shell, a hook that looks at a prompt.
    expect([stops(term(), live()), stops(asks, live({ t: 'state', status: 'waiting', waiting: 'permission prompt' })), stops(done, at('busy')), stops(term({ compacting: true }), at('busy'))]).toEqual([true, true, true, true]);
    // At rest, with a menu of its own open, or only agents that go on by themselves: Esc does nothing to those.
    expect([stops(done, at('idle')), stops(done, at('waiting', 'dialog open')), stops(done, at('busy'), [turn({ items: [one], end: end('done') })]), stops(term({ state: 'done' }, { work: work({ agents: 1 }) }), at('busy'))]).toEqual([false, false, false, false]);
    // What its hooks say of it comes a moment later than what the bridge says.
    expect([stops(term(), at('idle')), stops(term({ compacting: true }), at('idle'))]).toEqual([false, true]);
    // Without a bridge: what the session's row says. What is asked is answered in the terminal.
    expect([stops(term(), NOT_LIVE), stops(term({ compacting: true, state: 'done' }), NOT_LIVE), stops(asks, NOT_LIVE), stops(done, NOT_LIVE)]).toEqual([true, true, false, false]);
    expect([stops(term({}, { asleep: { since: NOW } as TerminalInfo['asleep'] }), NOT_LIVE), stops({ session: null } as TerminalInfo, at('busy'))]).toEqual([false, false]);
  });

  test('a usage limit stopped Claude: which one, and when it goes on', () => {
    const paused = term({ state: 'error', errorReason: 'rate_limit', limitPause: { since: NOW, resetsAt: NOW + 60_000 } });
    const line = (is: Pause['is'], until: number | null = NOW + 60_000) => { const s = stateLine(paused, { turns: [turn({ end: end('error') })], live: NOT_LIVE, pause: { is, since: NOW, name: '5-hour', when: 'at 18:40', until } }, NOW); return [plainly(s.words), s.beside, s.until]; };
    expect(line('waits')).toEqual(['Paused by the 5-hour limit', 'resumes at 18:40', NOW + 60_000]);
    expect(line('late', null)).toEqual(['Paused by the 5-hour limit', 'resumes in a moment', null]);
    expect(line('enter', null)).toEqual(['The limit has reset', null, null]);
    expect(line('off')).toEqual(['Stopped by the 5-hour limit', 'resets at 18:40', NOW + 60_000]);
    // Something else comes first: what is asked, a session at rest.
    const pause: Pause = { is: 'waits', since: NOW, name: '5-hour', when: 'at 18:40', until: null };
    expect(plainly(stateLine(term({ compacting: true }), { turns: [], live: NOT_LIVE, pause }, NOW).words)).toBe('Compacting…');
  });

  test('its dot is the one the session has everywhere else', () => {
    const all: TerminalInfo[] = [term(), term({ state: 'waiting', waitingFor: 'permission' }), term({ state: 'done' }), term({ state: 'idle' }), term({ state: 'error', errorReason: 'x' }), term({ compacting: true }), term({ state: 'done' }, { work: work({ agents: 1 }) }),
      term({ state: 'error', errorReason: 'rate_limit', limitPause: { since: NOW, resetsAt: null } })];
    for (const t of all) expect(stateLine(t, { turns: [], live: NOT_LIVE }, NOW).tone).toBe(shownState(t));
  });
});
