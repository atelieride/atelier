import type { FromBridge } from '@shared/chat/bridge';
import { NOT_LIVE, reduceLive, type LiveEvent, type LiveState } from '@shared/chat/live';
import { callRow } from '@shared/chat/tool';
import { describe, expect, it } from 'vitest';
import { Fields, Telling } from './telling';

const told = (...said: FromBridge[]) => { const t = new Telling(); return said.flatMap((m, i) => t.push(m, 100 + i)); };
/** The calls told, by what each was given so far. */
const calls = (events: readonly LiveEvent[]) => events.flatMap((e) => (e.t === 'call' ? [e.item === null ? null : e.item.k === 'tool' ? { title: e.item.title, what: e.item.what } : e.item] : []));
const call = (tool: string, ...pieces: string[]): FromBridge[] => [{ t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'tool', tool, id: 'c1' }, ...pieces.map((s): FromBridge => ({ t: 'text', i: 0, s }))];
const inPieces = (input: object, size: number) => JSON.stringify(input).match(new RegExp(`[^]{1,${size}}`, 'g'))!;

describe('what the bridge says, in the chat’s terms', () => {
  it('each with when it was heard', () => {
    expect(told(
      { t: 'now', status: 'idle', mode: 'default', turn: null, step: null }, { t: 'state', status: 'busy' }, { t: 'state', status: 'waiting', for: 'permission prompt' }, { t: 'mode', mode: 'plan' },
      { t: 'turn', id: 'a', line: 'p1' }, { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'thinking' }, { t: 'block', i: 1, kind: 'text' }, { t: 'text', i: 1, s: 'Hi' }, { t: 'row', n: 1, i: 0, id: 'u1' }, { t: 'retry', n: 2 }, { t: 'end', how: 'answer', ms: 5 }
    )).toEqual([
      { at: 100, t: 'now', status: 'idle', waiting: null, mode: 'default' }, { at: 101, t: 'state', status: 'busy', waiting: null }, { at: 102, t: 'state', status: 'waiting', waiting: 'permission prompt' }, { at: 103, t: 'mode', mode: 'plan' },
      { at: 104, t: 'turn', id: 'a', line: 'p1' }, { at: 105, t: 'step', n: 1 }, { at: 106, t: 'block', i: 0, kind: 'thinking' }, { at: 107, t: 'block', i: 1, kind: 'text' }, { at: 108, t: 'text', i: 1, s: 'Hi' }, { at: 109, t: 'row', n: 1, i: 0, id: 'u1' }, { at: 110, t: 'retry', n: 2 }, { at: 111, t: 'end', ms: 5 }
    ]);
  });

  it('how long a turn took, where it is its file’s number: one prompt’s, answered, and heard from its beginning', () => {
    const turn: FromBridge = { t: 'turn', id: 'a', line: null }, known: FromBridge = { ...turn, line: 'p1' }, over = (how: string): FromBridge => ({ t: 'end', how, ms: 1200 });
    const took = (...said: FromBridge[]) => told(...said).flatMap((e) => (e.t === 'end' ? [e.ms ?? null] : []));
    expect(took(turn, known, over('answer'), { t: 'turn', id: 'b', line: 'p2' }, over('answer'))).toEqual([1200, 1200]);
    expect(took(known, over('aborted'), { t: 'turn', id: 'b', line: 'p2' }, over('error'))).toEqual([null, null]);
    // Its file counts from the message that went in on its way.
    expect(took(known, { t: 'turn', id: 'a', line: 'q1' }, { t: 'turn', id: 'a', line: 'q1' }, over('answer'))).toEqual([null]);
    expect(took({ t: 'now', status: 'busy', turn: { id: 'a', line: 'q1' }, step: null }, over('answer'))).toEqual([null]);
  });

  it('a prompt that is back in Claude Code’s box, with nothing said to it: stopped at once', () => {
    const turn: FromBridge = { t: 'turn', id: 'a', line: 'p1' }, stopped: FromBridge = { t: 'end', how: 'aborted', ms: 5 }, back: FromBridge = { t: 'box', by: 'engine' };
    const undone = (...said: FromBridge[]) => told(...said).flatMap((e) => (e.t === 'undone' ? [e.line] : []));
    expect(told(turn, stopped, back).at(-1)).toEqual({ at: 102, t: 'undone', line: 'p1' });
    expect(undone(turn, { t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Hi' }, stopped, { t: 'box', by: 'clear' }, back, back)).toEqual(['p1']);
    // Of the messages that went in together it is the last one that it goes by.
    expect(undone(turn, { t: 'turn', id: 'a', line: 'q1' }, stopped, back)).toEqual(['q1']);
    // Something of the answer stays, or it wasn't a stop; the box has something else.
    const row: FromBridge[] = [{ t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'text' }, { t: 'row', n: 1, i: 0, id: 'u1' }];
    expect(undone(turn, ...row, stopped, back)).toEqual([]);
    expect(undone(turn, ...row, { t: 'turn', id: 'a', line: 'q1' }, stopped, back)).toEqual([]);
    expect(undone(turn, { t: 'end', how: 'answer', ms: 5 }, back)).toEqual([]);
    expect(undone(turn, stopped, { t: 'box', by: 'history' }, { t: 'turn', id: 'b', line: 'p2' }, back)).toEqual([]);
    expect(undone(back, turn, back, { t: 'turn', id: 'b', line: null }, stopped, back)).toEqual([]);
    // The line to it was cut meanwhile: what came of it before isn't known.
    expect(undone(turn, { t: 'now', status: 'busy', turn: { id: 'a', line: 'p1' }, step: null }, stopped, back)).toEqual([]);
  });

  it('a line that comes back tells it all from where it is, and the session goes on from there', () => {
    const live = (events: readonly LiveEvent[]) => events.reduce(reduceLive, NOT_LIVE);
    const without = (s: LiveState) => ({ ...s, turn: { ...s.turn, at: 0 }, retry: s.retry && { ...s.retry, at: 0 }, step: s.step && { ...s.step, at: 0 }, blocks: s.blocks.map((b) => ({ ...b, from: 0, to: b.to === null ? null : 0, step: b.step.n, item: b.item && { ...b.item, at: 0, ms: 0 } })) });
    const command = '{"command":"npm test","descr';
    const before: FromBridge[] = [
      { t: 'now', status: 'busy', mode: 'default', turn: { id: 'a', line: 'p1' }, step: null }, { t: 'step', n: 4 }, { t: 'block', i: 0, kind: 'thinking' }, { t: 'row', n: 4, i: 0, id: 'u1' },
      { t: 'block', i: 1, kind: 'text' }, { t: 'text', i: 1, s: 'I run ' }, { t: 'text', i: 1, s: 'them.' }, { t: 'row', n: 4, i: 1, id: 'u2' }, { t: 'block', i: 2, kind: 'tool', tool: 'Bash', id: 'c1' }, { t: 'text', i: 2, s: command }
    ];
    const again: FromBridge = { t: 'now', status: 'busy', mode: 'default', turn: { id: 'a', line: 'p1' }, step: { n: 4, blocks: [{ i: 0, kind: 'thinking', s: '', row: 'u1' }, { i: 1, kind: 'text', s: 'I run them.', row: 'u2' }, { i: 2, kind: 'tool', tool: 'Bash', id: 'c1', s: command }] } };
    const after: FromBridge[] = [{ t: 'text', i: 2, s: 'iption":"Run the tests"}' }, { t: 'row', n: 4, i: 2, id: 'u3' }];
    for (const rest of [[], after]) {
      const one = live(told(...before, ...rest)), other = live(told(...before.slice(0, 5), again, ...rest));
      expect(without(other)).toEqual(without(one));
    }
    expect(calls(told(...before, again, ...after)).at(-1)).toMatchObject({ title: 'Run the tests' });
    // Calls that have come back.
    expect(told({ t: 'done', id: 'c1' })).toEqual([{ at: 100, t: 'done', id: 'c1' }]);
    const run: FromBridge[] = [...before, ...after], back = (o: object): FromBridge => ({ ...again, step: { n: 4, blocks: [{ i: 2, kind: 'tool', tool: 'Bash', id: 'c1', s: `${command}iption":"Run the tests"}`, row: 'u3', ...o }] } } as FromBridge);
    expect([live(told(...run)), live(told(...run, { t: 'done', id: 'c1' })), live(told(back({}))), live(told(back({ done: true })))].map((s) => s.blocks.at(-1)!.done !== null)).toEqual([false, true, false, true]);
    // An answer asked for again, with nothing of it yet.
    expect(live(told({ t: 'now', status: 'busy', turn: { id: 'a', line: null }, step: { n: 2, blocks: [] }, retry: 1 }))).toMatchObject({ mode: null, step: { n: 2 }, retry: { n: 1 }, blocks: [] });
    // One too long to be told again: nothing of it, until the next one.
    const t = new Telling();
    for (const m of call('Bash', '{"command":')) t.push(m, 0);
    const events = [{ t: 'now', status: 'busy', turn: { id: 'a', line: null }, step: null }, { t: 'text', i: 0, s: '"x"}' }, { t: 'row', n: 1, i: 0, id: 'u' }, { t: 'step', n: 2 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: 'Here' }] satisfies FromBridge[];
    expect(calls(events.flatMap((m, i) => t.push(m, i)))).toEqual([]);
    expect(live(events.flatMap((m, i) => t.push(m, i))).blocks).toMatchObject([{ item: { md: 'Here' } }]);
  });
});

describe('a call, by what it was given so far', () => {
  it('has the row the transcript will have, once each thing it was given is whole', () => {
    const input = { command: 'npm test -- "a, b" {c}', description: 'Run the tests', timeout: 5000 };
    for (const size of [1, 7, 1000]) {
      const seen = calls(told(...call('Bash', ...inPieces(input, size))));
      expect(seen[0]).toMatchObject({ title: null, what: { t: 'run', command: '' } });
      expect(seen.at(-1)).toEqual({ title: 'Run the tests', what: (callRow({ tool: 'Bash', id: 'c1', input, at: 0 }) as { what: unknown }).what });
      // Never half a command.
      expect(seen.every((c) => ['', input.command].includes((c as { what: { command: string } }).what.command))).toBe(true);
      expect(seen.length).toBe(size === 1000 ? 2 : 4);
    }
    // Two at a time, each its own.
    const two = told({ t: 'step', n: 1 }, { t: 'block', i: 0, kind: 'tool', tool: 'Read', id: 'c1' }, { t: 'text', i: 0, s: '{"file_path":"/a.ts"}' }, { t: 'block', i: 1, kind: 'tool', tool: 'Read', id: 'c2' }, { t: 'text', i: 1, s: '{"file_path":"/b.ts"}' });
    expect(two.flatMap((e) => (e.t === 'call' && e.item?.k === 'tool' && e.item.what.t === 'read' ? [[e.i, e.id, e.item.id, e.item.what.path]] : []))).toEqual([[0, 'c1', 'c1', ''], [0, 'c1', 'c1', '/a.ts'], [1, 'c2', 'c2', ''], [1, 'c2', 'c2', '/b.ts']]);
    // The next answer has blocks of its own by the same numbers.
    expect(calls(told(...call('Bash', '{"command":"x",'), { t: 'step', n: 2 }, { t: 'block', i: 0, kind: 'text' }, { t: 'text', i: 0, s: '"y":1}' }))).toHaveLength(2);
  });

  it('an edit has nothing to show until what goes and what comes are both there', () => {
    const seen = calls(told(...call('Edit', '{"file_path":"/a.ts","old_string":"one",', '"new_string":"two"}'))).map((c) => (c as { what: { path: string; hunks: { lines: string[] }[] } }).what);
    expect(seen.map((w) => [w.path, w.hunks.flatMap((h) => h.lines)])).toEqual([['', []], ['/a.ts', []], ['/a.ts', ['-one', '+two']]]);
  });

  it('what has no row of its own, or none to show yet', () => {
    expect(calls(told(...call('TodoWrite', '{"todos":[]}')))).toEqual([null, null]);
    // A plan is read from its file: here there is none.
    expect(calls(told(...call('ExitPlanMode', '{}')))).toEqual([null]);
    expect(calls(told(...call('ExitPlanMode', '{"plan":"# Do it"}'))).at(-1)).toMatchObject({ k: 'plan', md: '# Do it' });
    // Questions are a row once they are all there.
    expect(calls(told(...call('AskUserQuestion', '{"questions":[{"question":"Which?","options":[{"label":"A"}]}', ']}')))).toEqual([null, expect.objectContaining({ k: 'question' })]);
    // An agent written to by its number: the transcript says who it is.
    expect(calls(told(...call('SendMessage', '{"to":"a0123456789abcdef","message":"And?"}')))).toEqual([null, null]);
    expect(calls(told(...call('SendMessage', '{"to":"reviewer","message":"And?"}'))).at(-1)).toMatchObject({ what: { t: 'message', to: 'reviewer' } });
  });
});

describe('the words of a call, while they are written', () => {
  const parts = (events: readonly LiveEvent[]) => events.flatMap((e) => (e.t === 'part' ? [[e.field, e.s] as const] : []));
  /** All that was told of each text. */
  const whole = (events: readonly LiveEvent[]) => parts(events).reduce<Record<string, string>>((all, [field, s]) => ({ ...all, [field]: (all[field] ?? '') + s }), {});

  it('come as they are written, before the text is whole', () => {
    const [begins, ...rest] = told(...call('Write', '{"file_path":"/a.ts","con', 'tent":"one\\ntw', 'o"', ',"x":1}')).slice(1);
    expect(begins).toMatchObject({ t: 'call', item: { what: { path: '' } } });
    expect(rest.map((e) => (e.t === 'part' ? [e.at, e.i, e.field, e.s] : [e.at, e.t]))).toEqual([[102, 0, 'file_path', '/a.ts'], [102, 'call'], [103, 0, 'content', 'one\ntw'], [104, 0, 'content', 'o'], [105, 'call']]);
  });

  it('are the signs that were meant, wherever a piece ends', () => {
    const input = { file_path: '/shop/tiers.ts', content: 'const a = "x\\n";\n\tif (b) {}\r\n// è 👋 \u2028 \\u0041 \b\f/\n', 'an "odd" name': ':{,"', empty: '' };
    const { empty: _, ...said } = input;
    for (const size of [1, 2, 3, 5, 7, 100]) {
      const events = told(...call('Write', ...inPieces(input, size)));
      expect(whole(events), `${size} at a time`).toEqual(said);
    }
    const odd = '{ "content" : "\\u00e8 \\/ \\ud83d\\udc4b \\"" }';
    for (const size of [1, 4, 6, 9]) {
      const events = told(...call('Write', ...odd.match(new RegExp(`[^]{1,${size}}`, 'g'))!));
      expect(whole(events)).toEqual({ content: 'è / 👋 "' });
      // Never half of a sign.
      expect(parts(events).filter(([, s]) => /\p{Surrogate}/u.test(s))).toEqual([]);
    }
  });

  it('only its own texts: not those in a list or an object, nor what is no text', () => {
    expect(whole(told(...call('MultiEdit', '{"edits":[{"old_string":"a"}],"n":12,"ok":true,"path":"/x","deep":{"content":"no"},"last":"z"', '}')))).toEqual({ path: '/x', last: 'z' });
    expect(whole(told(...call('Write', '["a","b"', ']')))).toEqual({});
    expect(whole(told(...call('Write', '{"a":nope,"content":"x"', '}')))).toEqual({});
  });

  it('nothing of one that comes all at once: it is whole, and nobody saw it written', () => {
    expect(parts(told(...call('Write', '{"file_path":"/a.ts","content":"one"}')))).toEqual([]);
    expect(parts(told(...call('Write', '', ' ', '{"file_path":"/a.ts","content":"one"} ')))).toEqual([]);
    expect(whole(told(...call('Write', '{', '"file_path":"/a.ts","content":"one"}')))).toEqual({ file_path: '/a.ts', content: 'one' });
  });
});

describe('an object still being written, field by field', () => {
  const read = (...pieces: string[]) => { const f = new Fields(), news = pieces.map((p) => f.push(p)); return [f.read, news]; };

  it('each when it is whole, whatever is in it', () => {
    const all = { a: 'x', 'b "c"': '{ "d": [1, 2], }', e: [{ f: ',' }, []], g: { h: { i: '}' } }, j: -1.5e3, k: null, l: true, m: 'è 👍 \\ \n', n: '' };
    for (const text of [JSON.stringify(all), JSON.stringify(all, null, 2)]) for (const size of [1, 2, 3, 5, 11, 4000]) expect(read(...text.match(new RegExp(`[^]{1,${size}}`, 'g'))!)[0]).toEqual(all);
    expect(read('{"a":"x"', ',"b":[1', ',2]', ',', '"c":1', '}')).toEqual([{ a: 'x', b: [1, 2], c: 1 }, [false, true, false, true, false, true]]);
    expect(read('{', '}')).toEqual([{}, [false, false]]);
    expect(read(' \n{ "a" : 1 } ', '{"b":2}')).toEqual([{ a: 1 }, [true, false]]);
  });

  it('what can’t be read ends it: what was read stays', () => {
    expect(read('{"a":1,"b":nope,"c":3}')).toEqual([{ a: 1 }, [true]]);
    expect(read('[1,2]')).toEqual([{}, [false]]);
    expect(read('"x"', '{"a":1}')).toEqual([{}, [false, false]]);
    const [f] = read('{"__proto__":{"command":"x"},"a":1}');
    expect([Object.getPrototypeOf(f), (f as { command?: string }).command]).toEqual([Object.prototype, undefined]);
  });

  it('a long one takes no longer for each piece', () => {
    const f = new Fields(), at = performance.now();
    f.push('{"content":"');
    for (let i = 0; i < 100_000; i++) f.push('const x = 1; ');
    f.push('"}');
    expect((f.read.content as string).length).toBe(1_300_000);
    expect(performance.now() - at).toBeLessThan(1000);
  });
});
