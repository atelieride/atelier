import { NOT_LIVE, type LiveState } from '@shared/chat/live';
import type { ChatItem, ChatTurn } from '@shared/chat/types';
import type { Density } from '@shared/chat/work';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { describe, expect, test } from 'vitest';
import { begins, calls, hear, on, part, row, words, type Told } from '../../../tests/support/chat-live';
import { agent, edit, mcp, read, run, search, think, type Tool } from '../../../tests/support/chat-steps';
import { atWork, stands, stillTold, underWay } from './at-work';

const text = (id = 't'): ChatItem => ({ k: 'text', id, at: 0, md: 'I look at it.' });
const todos: ChatItem = { k: 'todos', id: 'list', at: 0, items: [] };
const question = (status: 'running' | 'ok'): ChatItem => ({ k: 'question', id: 'q', at: 0, questions: [], status, answers: null, words: null });
const plan: ChatItem = { k: 'plan', id: 'pl', at: 0, md: '# Plan', status: 'running', words: null };
const now = { status: 'running' } as const;
const id = (name: string, o: Partial<Tool> = {}): Partial<Tool> => ({ id: name, ...o });
/** Claude at its second answer. */
const live = (...told: Told[]) => hear(on, 1000, begins(), { t: 'step', n: 2 }, ...told);
/** What has rows, and what the window shows. */
const says = (items: ChatItem[], s: LiveState = live(), o: { density?: Density; waits?: boolean; asked?: boolean } = {}) => {
  const { rows, shows } = atWork(items, s, o.density ?? 'normal', o.waits ?? false, o.asked);
  const what = shows && ('items' in shows ? shows.items.map((i) => i.id) : 'item' in shows ? shows.item.id : null);
  return [rows.map((i) => i.id), shows && [shows.t, ...(what === null ? [] : [what]), ...('over' in shows && shows.over ? ['over'] : [])]];
};

test('whether Claude is at work, or waits for the person', () => {
  const is = (o: Partial<SessionInfo> | null, asleep = false) => stands({ session: o && ({ state: 'running', waitingFor: null, compacting: false, ...o } as SessionInfo), ...(asleep ? { asleep: { since: 0 } as TerminalInfo['asleep'] } : {}) });
  expect([is({}), is({ state: 'waiting', waitingFor: 'permission' }), is({ state: 'waiting', waitingFor: 'question' })]).toEqual(['works', 'waits', 'waits']);
  // Asleep it may have been cut in the middle of its work; while it compacts it is at no turn.
  expect([is({ state: 'done' }), is({ state: 'error' }), is({ compacting: true }), is({}, true), is(null), stands(undefined)]).toEqual([null, null, null, null, null, null]);
});

test('the turn it is at work on: the last one, unless it is over', () => {
  const turn = (id: string, o: Partial<ChatTurn> = {}): ChatTurn => ({ id, at: 0, prompt: null, items: [], end: null, ...o }), end = { at: 1, ms: 1, how: 'done' } as const;
  const id = (turns: ChatTurn[], s: LiveState = NOT_LIVE) => underWay(turns, s)?.id ?? null;
  expect([id([]), id([turn('p1', { end }), turn('p2')]), id([turn('p1', { end })]), id([turn('p1')], live())]).toEqual([null, 'p2', null, 'p1']);
  // The one its prompt begins isn't in the transcript yet.
  expect(id([turn('p0', { end })], live())).toBeNull();
  // Its end is in the transcript, and Claude goes on with it.
  expect([id([turn('p1', { end })], live()), id([turn('p1/2', { end, of: 'p1' })], live())]).toEqual(['p1', 'p1/2']);
  // Turns the person went back from are out of the conversation.
  expect(id([turn('p1'), turn('p2', { left: true })])).toBe('p1');
});

describe('the end of a turn at work', () => {
  test('nothing done yet: a window all the same, always as tall', () => {
    expect(says([])).toEqual([[], ['none']]);
    expect(says([], live({ t: 'block', i: 0, kind: 'thinking' }))).toEqual([[], ['none']]);
  });

  test('what Claude writes needs no window', () => {
    expect(says([text()], live(...words(0, 'I look')))).toEqual([['t'], null]);
    expect(says([text()], live(...words(0, 'I look at it.'), row(0, 2)))).toEqual([['t'], null]);
    // The file has it, nobody tells what comes next.
    expect(says([text()], NOT_LIVE)).toEqual([['t'], null]);
    // It goes on after it.
    expect(says([text()], live())).toEqual([['t'], ['none']]);
    expect(says([text()], hear(live(...words(0, 'I look at it.'), row(0, 2)), 2000, { t: 'step', n: 3 }))).toEqual([['t'], ['none']]);
    // Claude was started again since, and counts its answers anew.
    expect(says([text()], hear(live(...words(0, 'I look at it.'), row(0, 2)), 2000, { t: 'gone', why: 'away' }, begins('p2', 'b'), { t: 'step', n: 2 }))).toEqual([['t'], ['none']]);
    expect(says([text()], live(...words(0, 'I look at it.'), row(0, 2), calls(1, 'Bash')))).toEqual([['t'], ['writes', 'c1']]);
  });

  test('looks stay in it, one under the other, until something else begins', () => {
    const seen = [text(), think(), read('/p/a.ts', {}, id('r1'))];
    expect(says([...seen, read('/p/b.ts', {}, id('r2', now))])).toEqual([['t'], ['looks', ['i', 'r1', 'r2']]]);
    expect(says([...seen, search({}, id('s1'))])).toEqual([['t'], ['looks', ['i', 'r1', 's1']]]);
    // One more being written.
    expect(says([...seen, search({}, id('s1'))], live(calls(0, 'Read')))).toEqual([['t'], ['looks', ['i', 'r1', 's1']]]);
    // Its own list isn't another step.
    expect(says(seen, live(calls(0, 'TodoWrite')))).toEqual([['t'], ['looks', ['i', 'r1']]]);
    // A command, a change: what was looked at has its line, over them.
    expect(says(seen, live(calls(0, 'Bash')))).toEqual([['t', 'i', 'r1'], ['writes', 'c0']]);
    expect(says([...seen, run({}, id('b', now))])).toEqual([['t', 'i', 'r1'], ['step', 'b']]);
    expect(says([...seen, text('t2')], live(...words(0, 'So')))).toEqual([['t', 'i', 'r1', 't2'], null]);
    // Only what comes after another step is part of it.
    expect(says([read('/p/a.ts', {}, id('r1')), run({}, id('b')), read('/p/b.ts', {}, id('r2'))])).toEqual([['r1', 'b'], ['looks', ['r2']]]);
    expect(says([read('/p/a.ts', {}, id('r1')), todos, read('/p/b.ts', {}, id('r2'))])).toEqual([['r1', 'list'], ['looks', ['r2']]]);
  });

  test('a step on its own: a change, a command, a service', () => {
    expect(says([edit({}, id('e', now))])).toEqual([[], ['step', 'e']]);
    expect(says([run({}, id('b', now))])).toEqual([[], ['step', 'b']]);
    expect(says([mcp('close', '', id('m', now))])).toEqual([[], ['step', 'm']]);
  });

  test('what is being written is there as it comes; until there is any of it, the step before it', () => {
    const writes = (items: ChatItem[], told: Told[], density: Density = 'normal') => {
      const { shows } = atWork(items, live(...told), density, false);
      return shows?.t === 'writes' ? [shows.text?.t === 'text' ? shows.text.text : shows.text, shows.was?.t === 'looks' ? shows.was.items.map((i) => i.id) : shows.was?.item.id ?? null] : shows?.t;
    };
    const done = [edit({}, id('e'))];
    expect(writes(done, [calls(0, 'Write')])).toEqual([null, 'e']);
    expect(writes(done, [calls(0, 'Write'), part(0, 'content', 'const a')])).toEqual(['const a', 'e']);
    expect(writes(done, [calls(0, 'Read')])).toEqual([null, 'e']);
    expect(writes([], [calls(0, 'Write')])).toEqual([null, null]);
    // What was looked at has its line now, and is there to be seen a little longer.
    const looks = [...done, think(), read('/p/a.ts', {}, id('r'))];
    expect(writes(looks, [calls(0, 'Write')])).toEqual([null, ['i', 'r']]);
    expect(writes(looks, [calls(0, 'Write')], 'all')).toEqual([null, null]);
    expect(writes([...done, think()], [calls(0, 'Write')])).toEqual([null, 'e']);
    // What went wrong says so in its row, and one that is open in its row is there already.
    expect(writes([run({ exit: 1 }, id('b', { status: 'error' }))], [calls(0, 'Write')])).toEqual([null, null]);
    expect(writes(done, [calls(0, 'Write')], 'all')).toEqual([null, null]);
  });

  test('written, it is there as it was, all of it, for as long as that is known', () => {
    const step = (tool: string, ...told: Told[]) => {
      const { shows } = atWork([edit({}, id('c0', now))], live(calls(0, tool), ...told, row(0, 2)), 'normal', false);
      return shows?.t === 'step' ? shows.text : shows;
    };
    expect(step('Write', part(0, 'content', 'one\n'))).toMatchObject({ t: 'text', text: 'one\n' });
    expect(step('Edit', part(0, 'new_string', 'one\n'))).toMatchObject({ t: 'change', now: 'one\n' });
    expect(step('Write')).toBeNull();
    const { shows } = atWork([edit({}, id('c0'))], live(calls(0, 'Write'), part(0, 'content', 'one\n'), row(0, 2), { t: 'done', id: 'c0' }), 'normal', false);
    expect(shows).toMatchObject({ t: 'step', over: true, text: { t: 'text', text: 'one\n' } });
  });

  test('over, it has its row at once, and is still to be seen until there is something else', () => {
    const done = [edit({}, id('e'))];
    expect(says(done)).toEqual([['e'], ['step', 'e', 'over']]);
    expect(says(done, live({ t: 'block', i: 0, kind: 'thinking' }))).toEqual([['e'], ['step', 'e', 'over']]);
    expect(says([...done, think()])).toEqual([['e'], ['step', 'e', 'over']]);
    expect(says([run({}, id('b'))])).toEqual([['b'], ['step', 'b', 'over']]);
    expect(says(done, live(calls(0, 'Edit')))).toEqual([['e'], ['writes', 'c0']]);
    expect(says(done, live(calls(0, 'Read')))).toEqual([['e'], ['writes', 'c0']]);
    // A step that went wrong says so in its row.
    expect(says([run({ exit: 1 }, id('b', { status: 'error' }))])).toEqual([['b'], ['none']]);
    // Nothing of these is worth keeping in sight.
    expect(says([mcp('close', '', id('m'))])).toEqual([['m'], ['none']]);
    expect(says([agent(null, { id: 'a' })])).toEqual([['a'], ['none']]);
    expect(says([agent(null, { id: 'a' })], NOT_LIVE)).toEqual([['a'], ['none']]);
  });

  test('several at once: no row comes over another’s', () => {
    const first = run({}, id('b1', now)), second = run({}, id('b2', now));
    expect(says([think(), first, second])).toEqual([['i'], ['steps', ['b1', 'b2']]]);
    expect(says([first, run({}, id('b2'))])).toEqual([[], ['steps', ['b1', 'b2']]]);
    expect(says([run({}, id('b1')), second])).toEqual([['b1'], ['step', 'b2']]);
    expect(says([first, read('/p/a.ts', {}, id('r', now)), agent(null, { id: 'a', status: 'running' })])).toEqual([[], ['steps', ['b1', 'r', 'a']]]);
  });

  test('agents have their own rows, that say how far they are', () => {
    const one = agent(null, { id: 'a1', status: 'running' }), two = agent(null, { id: 'a2', status: 'running' });
    const both = live(calls(0, 'Agent', { description: 'x' }, 'a1'), calls(1, 'Agent', { description: 'y' }, 'a2'), row(1, 2));
    expect(says([one, two], both)).toEqual([['a1', 'a2'], null]);
    expect(says([one], NOT_LIVE)).toEqual([['a1'], null]);
    // Until what one is asked is written, there is no row of it.
    expect(says([], live(calls(0, 'Agent')))).toEqual([[], ['writes', 'c0']]);
    // They go on by themselves, and so does Claude.
    const free = hear(both, 2000, { t: 'done', id: 'a1' }, { t: 'done', id: 'a2' });
    expect(says([one, two], free)).toEqual([['a1', 'a2'], ['none']]);
    expect(says([one, two], hear(free, 2100, { t: 'step', n: 3 }))).toEqual([['a1', 'a2'], ['none']]);
    expect(says([one, read('/p/a.ts', {}, id('r', now))], live(calls(0, 'Agent', {}, 'a1'), calls(1, 'Read', { file_path: '/p/a.ts' }, 'r'), row(1, 2)))).toEqual([['a1'], ['looks', ['r']]]);
    // One that was stopped with its turn isn't what Claude waits for in the next.
    expect(says([one], hear(live(calls(0, 'Agent', {}, 'a1'), row(0, 2)), 2000, { t: 'end' }, begins('p2', 'b'), { t: 'step', n: 3 }))).toEqual([['a1'], ['none']]);
  });

  test('what waits for the person isn’t in it', () => {
    expect(says([question('running')])).toEqual([['q'], null]);
    expect(says([question('ok')])).toEqual([['q'], ['none']]);
    expect(says([plan])).toEqual([['pl'], null]);
  });

  test('a step the person is asked about stays, whatever else does not', () => {
    const waits = { waits: true };
    expect(says([think(), run({}, id('b', now))], live(), waits)).toEqual([['i'], ['step', 'b']]);
    expect(says([think(), read('/etc/hosts', {}, id('r', now))], live(), waits)).toEqual([[], ['looks', ['i', 'r']]]);
    expect(says([edit({}, id('e'))], live(), waits)).toEqual([['e'], null]);
    expect(says([think(), read('/p/a.ts', {}, id('r'))], live(), waits)).toEqual([['i', 'r'], null]);
    expect(says([], live(), waits)).toEqual([[], null]);
  });

  test('what the person is asked about is in its card, and nowhere else: nothing of it is done yet', () => {
    const asked = { waits: true, asked: true }, begun = live(calls(0, 'Bash', { command: 'npm test' }), row(0));
    expect(says([text(), run({}, { ...id('r'), ...now })], begun, asked)).toEqual([['t'], null]);
    expect(says([text(), edit({}, { ...id('e'), ...now })], begun, asked)).toEqual([['t'], null]);
    expect(says([text(), question('running')], begun, asked)).toEqual([['t'], null]);
    expect(says([text(), plan], begun, asked)).toEqual([['t'], null]);
    // What was read before it has its line; what would be read hasn't.
    expect(says([text(), read('/p/a.ts', {}, id('a')), read('/p/.env', {}, { ...id('b'), ...now })], begun, asked)).toEqual([['t', 'a'], null]);
    // Of several that go on together one is asked about: which one, its card says.
    expect(says([text(), run({}, { ...id('r'), ...now }), run({}, { ...id('s'), ...now })], begun, asked)).toEqual([['t'], ['steps', ['r', 's']]]);
    // One left behind, long ago, is none of them; nor is an agent, that has a line of its own.
    expect(says([run({}, { ...id('old'), ...now }), text(), run({}, { ...id('r'), ...now })], begun, asked)).toEqual([['old', 't'], null]);
    expect(says([text(), agent(null, { id: 'g', ...now }), run({}, { ...id('r'), ...now })], begun, asked)).toEqual([['t', 'g'], null]);
    // It is an agent that asks: Claude's own step goes on.
    expect(says([text(), run({}, { ...id('r'), ...now })], begun, { waits: true })).toEqual([['t'], ['step', 'r']]);
  });

  test('with everything shown each step has its row as soon as it is over', () => {
    const all = { density: 'all' } as const;
    expect(says([think(), read('/p/a.ts', {}, id('r1')), read('/p/b.ts', {}, id('r2', now))], live(), all)).toEqual([['i', 'r1'], ['looks', ['r2']]]);
    expect(says([think(), read('/p/a.ts', {}, id('r1'))], live(), all)).toEqual([['i', 'r1'], ['none']]);
    expect(says([edit({}, id('e'))], live(), all)).toEqual([['e'], ['none']]);
    expect(says([run({}, id('b', now))], live(), all)).toEqual([[], ['step', 'b']]);
  });

  test('a step that is over is told for a moment more', () => {
    const over = hear(live(calls(0, 'Edit', { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' }), row(0, 2)), 5000, { t: 'done', id: 'c0' });
    const then = hear(over, 5100, { t: 'step', n: 3 }, { t: 'block', i: 0, kind: 'thinking' }), items = [edit({}, id('c0'))];
    const until = (now: number, s = then, i = items) => stillTold(atWork(i, s, 'normal', false).shows!, s, now);
    expect(until(5200)).toBe(6000);
    expect(until(6000)).toBeNull();
    // Another one, or nothing told of it.
    expect(until(5200, then, [edit({}, id('other'))])).toBeNull();
    expect(until(5200, NOT_LIVE)).toBeNull();
    expect(until(5200, then, [run({}, id('c0', now))])).toBeNull();
  });

  test('a step left behind keeps its place: only those since Claude last spoke go on', () => {
    const left = run({}, id('b', now));
    expect(says([left, text()], live(...words(0, 'I')))).toEqual([['b', 't'], null]);
    expect(says([left, text(), read('/p/a.ts', {}, id('r', now))])).toEqual([['b', 't'], ['looks', ['r']]]);
  });
});
