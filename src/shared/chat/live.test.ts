import { describe, expect, test } from 'vitest';
import { begins, hear, on, words } from '../../../tests/support/chat-live';
import { isLiveName, NOT_LIVE, reduceLive, renamed, settle, withLive, type LiveState } from './live';
import type { ChatItem, ChatTurn } from './types';

const call = (id: string, what: string, at = 1): ChatItem => ({ k: 'tool', id, at, status: 'running', tool: 'Bash', title: what, what: { t: 'run', command: what, out: null, exit: null, tests: null, background: false }, ms: null, why: null, decision: null });
/** What is there of each block: its words, or what it is; "…" while it is written, its line once it is known. */
const blocks = (s: LiveState) => s.blocks.map((b) => `${b.item === null ? b.kind : b.item.k === 'text' ? b.item.md : b.item.k === 'tool' ? b.item.title : b.item.k}${b.to === null ? '…' : ''}${b.row ? ` =${b.row}` : ''}`);

const turn = (id: string, items: ChatItem[] = [], o: Partial<ChatTurn> = {}): ChatTurn => ({ id, at: 1, prompt: { text: id, command: null, images: [] }, items, end: null, ...o });
const said = (id: string, md: string, at: number): ChatItem => ({ k: 'text', id, at, md });
const thought = (id: string, at: number): ChatItem => ({ k: 'thinking', id, at, ms: 5, text: '' });
const ids = (turns: readonly ChatTurn[]) => turns.map((t) => t.items.map((i) => i.id));

describe("what a session's bridge tells", () => {
  test('there is none until it says how things stand, and then that is what counts', () => {
    expect(NOT_LIVE).toEqual({ bridge: 'away', status: 'idle', waiting: null, mode: null, turn: null, step: null, blocks: [], retry: null });
    const s = hear(on, 10, begins(), { t: 'step', n: 1 }, ...words(0, 'Hel'), { t: 'retry', n: 1 });
    expect(reduceLive(s, { at: 99, t: 'now', status: 'waiting', waiting: 'permission prompt', mode: 'plan' })).toEqual({ ...NOT_LIVE, bridge: 'on', status: 'waiting', waiting: 'permission prompt', mode: 'plan' });
  });

  test('what Claude Code is at, what it waits for, its mode', () => {
    expect(hear(on, 1, { t: 'state', status: 'busy', waiting: null })).toMatchObject({ status: 'busy', waiting: null });
    expect(hear(on, 1, { t: 'state', status: 'waiting', waiting: 'input needed' }, { t: 'mode', mode: 'acceptEdits' })).toMatchObject({ status: 'waiting', waiting: 'input needed', mode: 'acceptEdits' });
  });

  test('blocks one after the other: each is finished when the next one begins, or its line is known', () => {
    const s = hear(on, 10, begins(), { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' });
    expect([blocks(s), s.turn, s.blocks[0]!.from]).toEqual([['thinking…'], { id: 'a', line: 'p1', at: 10 }, 30]);
    const more = hear(s, 100, ...words(1, 'The ', 'sum'));
    expect(blocks(more)).toEqual(['thinking', 'The sum…']);
    // Thinking has its place, and the time it took, once it is over.
    expect(more.blocks[0]!.item).toEqual({ k: 'thinking', id: more.blocks[0]!.key, at: 100, ms: 70, text: '' });
    expect(blocks(hear(more, 200, { t: 'row', n: 1, i: 0, id: 'u1' }, { t: 'row', n: 1, i: 1, id: 'u2' }))).toEqual(['thinking =u1', 'The sum =u2']);
    expect(more.blocks.map((b) => isLiveName(b.key))).toEqual([true, true]);
    // What is finished stays as it was.
    expect(hear(more, 300, ...words(2, 'Then')).blocks[0]).toBe(more.blocks[0]);
  });

  test('a call is what it was given so far; one with no row of its own goes once it is written', () => {
    let s = hear(on, 10, begins(), { t: 'step', n: 1 }, ...words(0, 'I look.'), { t: 'call', i: 1, id: 'c1', tool: 'Bash', item: call('c1', 'x') });
    expect(blocks(s)).toEqual(['I look.', 'x…']);
    const { key, tool } = s.blocks[1]!;
    s = hear(s, 100, { t: 'call', i: 1, id: 'c1', tool: 'Bash', item: call('c1', 'npm test') });
    expect([blocks(s), key, tool]).toEqual([['I look.', 'npm test…'], 'c1', 'Bash']);
    s = hear(s, 200, { t: 'row', n: 1, i: 1, id: 'u2' }, { t: 'call', i: 2, id: 'c2', tool: 'Bash', item: null });
    expect(blocks(s)).toEqual(['I look.', 'npm test =u2', 'call…']);
    expect(blocks(hear(s, 300, { t: 'row', n: 1, i: 2, id: 'u3' }))).toEqual(['I look.', 'npm test =u2']);
  });

  test('only what changes is another object', () => {
    const s = hear(on, 10, begins(), { t: 'step', n: 1 }, ...words(0, 'One.'), ...words(1, 'Two')), more = hear(s, 100, { t: 'text', i: 1, s: ' more' });
    expect([more.blocks[0] === s.blocks[0], more.blocks[1] === s.blocks[1], blocks(more)]).toEqual([true, false, ['One.', 'Two more…']]);
  });

  test('an answer that begins again takes away what the connection cut; one more answer, only what has no line', () => {
    let s = hear(on, 10, begins(), { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' }, { t: 'row', n: 1, i: 0, id: 'u1' }, ...words(1, 'The su'), { t: 'retry', n: 1 });
    expect(s.retry).toEqual({ n: 1, at: 70, wait: null });
    s = hear(s, 100, { t: 'step', n: 2 });
    expect([blocks(s), s.retry]).toEqual([['thinking =u1'], { n: 1, at: 70, wait: null }]);
    // Asked again until it answers.
    expect(hear(s, 200, ...words(0, 'The sum')).retry).toBeNull();
    // Those of the answer before stay until the transcript has them; those before it have been there for long.
    s = hear(s, 300, ...words(0, 'One'), { t: 'row', n: 2, i: 0, id: 'u2' }, { t: 'step', n: 3 });
    expect(blocks(s)).toEqual(['thinking =u1', 'One =u2']);
    expect(blocks(hear(s, 400, { t: 'step', n: 4 }))).toEqual([]);
  });

  test('a call goes on once it is written, until its result is there', () => {
    const s = hear(on, 10, begins(), { t: 'step', n: 1 }, ...words(0, 'I look.'), { t: 'call', i: 1, id: 'c1', tool: 'Read', item: call('c1', 'a') }, { t: 'call', i: 2, id: 'c2', tool: 'Read', item: call('c2', 'b') });
    expect(s.blocks.map((b) => [b.to !== null, b.done])).toEqual([[true, null], [true, null], [false, null]]);
    const one = hear(s, 100, { t: 'done', id: 'c2' });
    expect(one.blocks.map((b) => [b.to !== null, b.done])).toEqual([[true, null], [true, null], [true, 100]]);
    expect(hear(one, 200, { t: 'done', id: 'c9' })).toBe(one);
  });

  test('while the API is waited for: until when, and why, of the try it is at', () => {
    const wait = { t: 'wait', n: 2, of: 10, until: 5000, why: 'busy' } as const;
    const s = hear(on, 10, begins(), { t: 'step', n: 1 }, { t: 'retry', n: 2 }, { t: 'step', n: 2 }, wait);
    expect(s.retry).toEqual({ n: 2, at: 30, wait: { of: 10, until: 5000, why: 'busy' } });
    expect(hear(s, 100, ...words(0, 'The sum')).retry).toBeNull();
    // Seen too late: it answered, or is at another try.
    const later = hear(s, 100, { t: 'retry', n: 3 });
    expect(hear(later, 200, wait)).toBe(later);
    const answered = hear(s, 100, ...words(0, 'The sum'));
    expect(hear(answered, 200, wait)).toBe(answered);
  });

  test('at the end only what has a line is left, for the transcript to take', () => {
    const s = hear(on, 10, begins(), { t: 'step', n: 1 }, ...words(0, 'One.'), { t: 'row', n: 1, i: 0, id: 'u1' }, ...words(1, 'Two'), { t: 'retry', n: 1 }, { t: 'end' });
    expect([blocks(s), s.turn, s.step, s.retry]).toEqual([['One. =u1'], null, null, null]);
  });

  test('what comes into the turn while Claude works is what its next answers go after', () => {
    const s = hear(on, 10, begins(), { t: 'step', n: 1 }, ...words(0, 'One.'), { t: 'row', n: 1, i: 0, id: 'u1' }, begins('q1'), { t: 'step', n: 2 }, ...words(0, 'Two.'));
    expect(s.blocks.map((b) => b.step.line)).toEqual(['p1', 'q1']);
    expect(s.turn).toEqual({ id: 'a', line: 'q1', at: 10 });
    expect(hear(s, 900, begins('p2', 'b')).turn).toEqual({ id: 'b', line: 'p2', at: 900 });
  });

  test('the bridge goes: the words that came stay, finished, and nothing else is known', () => {
    const s = hear(on, 10, { t: 'state', status: 'busy', waiting: null }, begins(), { t: 'step', n: 1 }, ...words(0, 'The su'), { t: 'gone', why: 'away' });
    expect({ ...s, blocks: blocks(s) }).toEqual({ ...NOT_LIVE, blocks: ['The su'] });
    expect(hear(s, 900, { t: 'gone', why: 'restart' }).bridge).toBe('restart');
  });

  test('of an answer in more blocks than anybody would follow, the first ones: the transcript has the rest', () => {
    let s = hear(on, 10, begins(), { t: 'step', n: 1 });
    for (let i = 0; i < 600; i++) s = hear(s, 100 + i, ...(i % 2 ? [{ t: 'call' as const, i, id: `c${i}`, tool: 'Bash', item: call(`c${i}`, 'x') }] : words(i, 'w')));
    expect([s.blocks.length, s.blocks.at(-1)!.i]).toEqual([500, 499]);
    expect(hear(s, 1000, { t: 'text', i: 510, s: 'more' }, { t: 'row', n: 1, i: 510, id: 'u' }, { t: 'done', id: 'c511' })).toEqual(s);
    expect(blocks(hear(s, 1000, { t: 'step', n: 2 }, ...words(0, 'Then')))).toEqual(['Then…']);
  });

  test('pieces of what nothing is known of are dropped', () => {
    const s = hear(on, 10, { t: 'text', i: 0, s: 'x' }, { t: 'block', i: 0, kind: 'text' }, { t: 'call', i: 0, id: 'c', tool: 'Bash', item: null }, { t: 'row', n: 3, i: 0, id: 'u' }, { t: 'step', n: 1 });
    expect([s.blocks, s.step]).toEqual([[], null]);
    // An answer too long to be told again: the next one is.
    const late = hear(on, 10, begins(), { t: 'text', i: 0, s: 'x' }, { t: 'row', n: 1, i: 0, id: 'u' }, { t: 'step', n: 2 }, ...words(0, 'Here'), { t: 'row', n: 1, i: 0, id: 'u' });
    expect(blocks(late)).toEqual(['Here…']);
  });
});

describe('the rows of the transcript take the place of what was live', () => {
  const live = hear(on, 1000, begins(), { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' }, { t: 'row', n: 1, i: 0, id: 'u1' }, ...words(1, 'The sum.'), { t: 'row', n: 1, i: 1, id: 'u2' }, { t: 'call', i: 2, id: 'c1', tool: 'Bash', item: call('c1', 'npm test') }, { t: 'row', n: 1, i: 2, id: 'u3' });
  const keys = live.blocks.map((b) => b.key);

  test('with the names they were drawn with', () => {
    const before = withLive([turn('p1')], live, 1100);
    expect(ids(before)).toEqual([keys]);
    const read = settle([turn('p1', [thought('u1', 1030), said('u2', 'The sum.', 1060)])], live, 1100);
    expect(read.names).toEqual([['u1', keys[0]], ['u2', keys[1]]]);
    expect(blocks(read.live)).toEqual(['npm test =u3']);
    expect(ids(read.turns)).toEqual([[keys[0], keys[1]]]);
    expect(ids(withLive(read.turns, read.live, 1100))).toEqual([keys]);
    // The transcript's own words win.
    expect(settle([turn('p1', [said('u2', 'Something else.', 1060)])], live, 1100).turns[0]!.items[0]).toEqual({ k: 'text', id: keys[1], at: 1060, md: 'Something else.' });
    // The call goes by its own name.
    const all = settle([turn('p1', [thought('u1', 1030), said('u2', 'The sum.', 1060), { ...call('c1', 'npm test'), status: 'ok' } as ChatItem])], live, 1100);
    expect([all.live.blocks, ids(all.turns)]).toEqual([[], [keys]]);
  });

  test('nothing to do: the same objects', () => {
    const turns = [turn('p0', [said('u0', 'Before.', 1)]), turn('p1')], same = settle(turns, live, 1100);
    expect([same.turns === turns, same.live === live, same.names]).toEqual([true, true, []]);
    const none = settle(turns, on, 1100);
    expect([none.turns === turns, none.live === on, withLive(turns, on, 1100) === turns]).toEqual([true, true, true]);
    // The turns that were over before it began aren't even looked at.
    const old = Object.defineProperty(turn('p0', [], { end: { at: 900, ms: 1, how: 'done' } }), 'items', { get: () => { throw new Error('looked at'); } });
    const some = settle([old, turn('p1', [thought('u1', 1030)])], live, 1100);
    expect([some.turns[0] === old, some.names.length]).toEqual([true, 1]);
  });

  test('a line read before it is known whose it is: by its words and when it was written, each one once', () => {
    const s = hear(on, 1000, begins(), { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' }, ...words(1, 'Done.'), ...words(2, 'Done.', ' And'));
    const names = (items: ChatItem[]) => settle([turn('p1', items)], s, 1100).names.map(([row, key]) => [row, s.blocks.findIndex((b) => b.key === key)]);
    expect(names([thought('u1', 1035), said('u2', 'Done.', 1055), said('u3', 'Done. And tidied.', 1090)])).toEqual([['u1', 0], ['u2', 1], ['u3', 2]]);
    // The same words said before: not these ones.
    expect(names([thought('u0', 900), said('u0b', 'Done.', 990)])).toEqual([]);
    expect(names([said('u9', 'Do', 1060)])).toEqual([]);
    // Words aren't the thinking before them.
    expect(names([said('u2', 'Done.', 1055)])).toEqual([['u2', 1]]);
    // One that came all at once is written a little before it is heard of.
    expect(names([thought('u1', 1000)])).toEqual([['u1', 0]]);
    // What has a name of its own already isn't taken again.
    expect(names([said('live:a/0:0', 'Done.', 1055)])).toEqual([]);
    const twice = hear(on, 1000, begins(), { t: 'step', n: 1 }, ...words(0, ''), ...words(1, 'Done.'), ...words(2, 'Done.'));
    expect(settle([turn('p1', [said('u1', 'Done.', 1090)])], twice, 1100).names).toEqual([['u1', twice.blocks[1]!.key]]);
    const empty = hear(on, 1000, begins(), { t: 'step', n: 1 }, ...words(0, ''), { t: 'block', i: 1, kind: 'thinking' });
    expect(settle([turn('p1', [thought('u1', 1050)])], empty, 1100).names).toEqual([['u1', empty.blocks[1]!.key]]);
  });

  test('what the transcript never has goes, once it is past it', () => {
    const lost = hear(on, 1000, begins(), { t: 'step', n: 1 }, ...words(0, 'Never written.'), { t: 'row', n: 1, i: 0, id: 'u1' });
    const left = (turns: ChatTurn[], now = 1100) => settle(turns, lost, now).live.blocks.length;
    expect(left([turn('p1')])).toBe(1);
    expect(left([turn('p1', [], { end: { at: 2000, ms: 1000, how: 'done' } })])).toBe(0);
    expect(left([turn('p1', [], { end: { at: null, ms: null, how: 'lost' } })])).toBe(0);
    expect(left([turn('p1'), turn('q1')])).toBe(0);
    expect(left([turn('p0'), turn('p1')])).toBe(1);
    // It had come to an end, and Claude goes on all the same.
    expect(left([turn('p1', [], { end: { at: 900, ms: 1000, how: 'done' } })])).toBe(1);
    // The turn before, over nobody knows when.
    expect(left([turn('p0', [], { end: { at: null, ms: null, how: 'lost' } })])).toBe(1);
    expect(settle([turn('p1', [said('u1', 'Never written.', 1040)], { end: { at: null, ms: null, how: 'lost' } })], lost, 1100).names).toEqual([['u1', lost.blocks[0]!.key]]);
    expect([left([turn('p1')], 11_000), left([turn('p1')], 11_100)]).toEqual([1, 0]);
    // Still being written: for as long as it takes.
    expect(settle([turn('p1')], hear(on, 1000, begins(), { t: 'step', n: 1 }, ...words(0, 'Long')), 900_000).live.blocks).toHaveLength(1);
  });
});

describe('what Claude writes is drawn after the rows of its turn', () => {
  const live = hear(on, 1000, begins(), { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' }, ...words(1, ' \n'), ...words(2, 'The su'));
  const drawn = (turns: ChatTurn[], s = live, now = 1100) => withLive(turns, s, now).map((t) => t.items.map((i) => (i.k === 'text' ? i.md : i.k)));

  test('words as they come, thinking and calls once they are written; nothing for blanks', () => {
    expect(drawn([turn('p0', [said('u0', 'Before.', 1)]), turn('p1', [said('u1', 'First.', 2)])])).toEqual([['Before.'], ['First.', 'thinking', 'The su']]);
    const half = hear(on, 1000, begins(), { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' });
    expect(drawn([turn('p1')], half)).toEqual([[]]);
    const calling = hear(half, 1020, { t: 'call', i: 1, id: 'c1', tool: 'Bash', item: call('c1', 'npm') });
    expect([drawn([turn('p1')], calling), drawn([turn('p1')], hear(calling, 1050, { t: 'row', n: 1, i: 1, id: 'u2' }))]).toEqual([[['thinking']], [['thinking', 'tool']]]);
  });

  test('the words still being written say so, and nothing else does', () => {
    const open = (s: LiveState) => withLive([turn('p1')], s, 1100)[0]!.items.map((i) => (i.k === 'text' ? [i.md, i.open === true] : i.k));
    expect(open(live)).toEqual(['thinking', ['The su', true]]);
    expect(open(hear(live, 1050, { t: 'row', n: 1, i: 2, id: 'u3' }))).toEqual(['thinking', ['The su', false]]);
    expect(open(hear(live, 1050, ...words(3, 'Next')))).toEqual(['thinking', ['The su', false], ['Next', true]]);
    expect(open(hear(live, 1050, { t: 'gone', why: 'away' }))).toEqual(['thinking', ['The su', false]]);
  });

  test('only the last turn is another object, and it isn’t over', () => {
    const turns = [turn('p0'), turn('p1', [], { end: { at: 900, ms: 5, how: 'done' }, did: { files: [], tests: { ok: true } } })], now = withLive(turns, live, 1100);
    expect(now[0]).toBe(turns[0]);
    expect(now[1]).toEqual({ ...turn('p1'), items: [live.blocks[0]!.item, live.blocks[2]!.item] });
    expect(turns[1]!.end).not.toBeNull();
  });

  test('never before the prompt it answers is there; if that has no turn of its own, a moment later', () => {
    expect(drawn([turn('p0')])).toEqual([[]]);
    expect(drawn([])).toEqual([]);
    expect(drawn([turn('p0')], live, 2011)).toEqual([['thinking', 'The su']]);
    expect(drawn([turn('p1', [], { left: true })])).toEqual([[]]);
    // The end of a turn too long for a page.
    expect(drawn([turn('z', [], { part: 'last', of: 'p1' })])).toEqual([['thinking', 'The su']]);
  });
});

test('rows by the names they were drawn with', () => {
  const items = [said('u1', 'One.', 1), said('u2', 'Two.', 2)], names = new Map([['u2', 'live:a/1:0']]);
  expect(renamed(items, names).map((i) => i.id)).toEqual(['u1', 'live:a/1:0']);
  expect([renamed(items, names)[0] === items[0], renamed(items, new Map()) === items, renamed(items.slice(0, 1), names)[0] === items[0]]).toEqual([true, true, true]);
});
