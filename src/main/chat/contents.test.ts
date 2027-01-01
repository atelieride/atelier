import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ChatModel } from '@shared/chat/model';
import { contentsOf } from './contents';
import { placesOf } from './lines';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-contents-')); });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

const START = Date.parse('2026-11-25T10:00:00.000Z'), time = (s: number) => new Date(START + s * 1000).toISOString();
const line = (o: object) => `${JSON.stringify(o)}\n`;
const asks = (n: number, parentUuid?: string | null) => line({ type: 'user', uuid: `t${n}`, ...(parentUuid === undefined ? {} : { parentUuid }), timestamp: time(n * 10), origin: { kind: 'human' }, message: { role: 'user', content: `Turn ${n}` } });
const says = (n: number) => line({ type: 'assistant', uuid: `a${n}`, parentUuid: `t${n}`, timestamp: time(n * 10 + 1), message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } });
const calls = (id: string, name: string, input: object) => line({ type: 'assistant', uuid: `u${id}`, timestamp: time(500), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${id}`, name, input }] } });
const gave = (id: string, toolUseResult: object) => line({ type: 'user', uuid: `r${id}`, timestamp: time(501), message: { role: 'user', content: [{ tool_use_id: `toolu_${id}`, type: 'tool_result', content: 'ok' }] }, toolUseResult });
const turn = (n: number, parent = n > 1 ? `a${n - 1}` : null) => asks(n, parent) + says(n);

/** What a file holds up to a line that says `END`; `far`: what was looked for further back than the last few lines. */
async function look(text: string) {
  const file = join(dir, 'a.jsonl'), end = Buffer.byteLength(text), far: string[][] = [];
  writeFileSync(file, `${text}${line({ type: 'mode', mode: 'END' })}`);
  expect(statSync(file).size).toBeGreaterThan(end);
  const fh = await open(file), parse = vi.spyOn(JSON, 'parse');
  try {
    const all = await contentsOf(fh, end, { root: '/Users/me/shop', home: '/Users/me', chunk: 300, placesOf: (ids) => { far.push([...ids.keys()]); return placesOf(fh, ids, 300); } });
    return { ...all, far, parsed: parse.mock.calls.length, at: (id: string) => Buffer.from(text).lastIndexOf('\n', Buffer.from(text).indexOf(`"uuid":"${id}"`)) + 1 };
  } finally { await fh.close(); }
}

test('where each turn begins, one whose line has no id too; what Claude did is not even parsed', async () => {
  const work = Array.from({ length: 20 }, (_, i) => calls(`w${i}`, 'Bash', { command: 'ls' }) + gave(`w${i}`, { stdout: 'a', stderr: '' })).join('');
  const text = turn(1) + work + turn(2) + line({ type: 'user', timestamp: time(25), origin: { kind: 'human' }, message: { role: 'user', content: 'No id' } }) + work + turn(3, 'rw19');
  const { turns, out, ends, again, at, parsed } = await look(text);
  const none = turns[2]!;
  expect(turns).toEqual([{ id: 't1', pos: 0 }, { id: 't2', pos: at('t2') }, { id: `@${none.pos}`, pos: none.pos }, { id: 't3', pos: at('t3') }]);
  expect(text.slice(none.pos).startsWith('{"type":"user","timestamp"')).toBe(true);
  expect([out, ends, again]).toEqual([[], [], []]);
  expect(parsed).toBe(4);
});

test('what ends something begun long before: a notice, a task stopped, an agent written to; not what every call gave', async () => {
  const notice = line({ type: 'user', uuid: 'n1', timestamp: time(30), message: { role: 'user', content: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command "x" completed (exit code 0)</summary>\n</task-notification>' } });
  const { ends, again, at, parsed } = await look(turn(1) + calls('a', 'Bash', { command: 'ls' }) + gave('a', { stdout: 'a', stderr: '' }) + notice
    + calls('b', 'TaskStop', { task_id: 'b2' }) + gave('b', { task_id: 'b2', command: 'npm start' }) + calls('c', 'SendMessage', { to: 'a1', message: 'And?' }) + gave('c', { success: true, resumedAgentId: 'a1' }) + turn(2));
  expect(ends.map((e) => e.pos)).toEqual([at('n1'), at('rb')]);
  expect(again).toEqual([{ agent: 'a1', at: START + 500_000 }]);
  // Two prompts, the notice, and the two calls with what they gave.
  expect(parsed).toBe(7);
});

test('what the person went back from, in one piece however many turns it is, wherever they went back to', async () => {
  const many = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => turn(from + i)).join('');
  const near = await look(many(1, 9) + turn(10, 'a5') + many(11, 12) + turn(13, 'a11') + turn(14));
  expect(near.out).toEqual([{ after: near.at('t6') - 1, before: near.at('t10') }, { after: near.at('t12') - 1, before: near.at('t13') }]);
  expect(near.far).toEqual([]);
  const far = await look(many(1, 90) + turn(91, 'a5') + turn(92));
  expect(far.out).toEqual([{ after: far.at('t6') - 1, before: far.at('t91') }]);
  expect(far.far).toEqual([['a5']]);
  // To the very beginning, and from a line that isn't there.
  const anew = await look(many(1, 3) + asks(4, null) + says(4) + turn(5));
  expect([anew.out, anew.far]).toEqual([[{ after: -1, before: anew.at('t4') }], []]);
  expect((await look(many(1, 3) + turn(4, 'nobody'))).out).toEqual([]);
});

test('its turns are those of the pages, whatever ended each of them, and what followed', async () => {
  const names = readdirSync('tests/fixtures/chat').filter((f) => f.endsWith('.jsonl')), samples = names.map((f) => readFileSync(join('tests/fixtures/chat', f), 'utf8'));
  // One after the other too: what a conversation begins with then comes after the end of another.
  for (const [n, text] of [...samples, samples.join(''), samples.toReversed().join('')].entries()) {
    const model = new ChatModel({ root: '/Users/me/shop', home: '/Users/me' }), { turns } = await look(text);
    let pos = 0;
    for (const l of text.split('\n')) { if (l) model.push(JSON.parse(l), pos); pos += Buffer.byteLength(l) + 1; }
    expect(turns.map((t) => [t.id, t.alone ?? false]), names[n]).toEqual(model.turns.map((t) => [t.id, t.items.length === 0]));
  }
});

test('a prompt nothing came of', async () => {
  const note = line({ type: 'system', subtype: 'local_command', uuid: 'c1', timestamp: time(41), content: '<command-name>/cost</command-name>' }), { turns } = await look(asks(1, null) + asks(2, null) + says(2) + turn(3) + asks(4, 'a3')
    + note + turn(5) + asks(6, 'a5') + calls('w', 'Bash', { command: 'ls' }) + asks(7, 'a5') + asks(8, 'a5'));
  expect(turns.filter((t) => t.alone).map((t) => t.id)).toEqual(['t1', 't7', 't8']);
  // What Claude said before any prompt is a turn of its own.
  const { turns: first, at } = await look(says(0) + asks(1, 'a0'));
  expect(first).toEqual([{ id: 'a0', pos: 0 }, { id: 't1', pos: at('t1'), alone: true }]);
});

test('Claude goes on after the end of a turn: what its calls give then ends nothing, and what Claude Code says in its place is no work', async () => {
  const end = line({ type: 'system', subtype: 'turn_duration', uuid: 'e1', durationMs: 5000, timestamp: time(15) });
  const { ends, turns } = await look(turn(1) + end + gave('a', { stdout: 'a', stderr: '' }) + calls('b', 'Bash', { command: 'ls' }) + gave('b', { stdout: 'a', stderr: '' }) + turn(2));
  expect(ends).toEqual([]);
  expect(turns.map((t) => t.id)).toEqual(['t1', 't2']);
  // Its kind far into the line, where it isn't looked for.
  const itself = JSON.stringify({ message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'No response requested.' }] }, slug: 'x'.repeat(400), type: 'assistant', uuid: 's1', timestamp: time(41) });
  expect((await look(turn(3, null) + asks(4, 'a3') + `${itself}\n` + turn(5))).turns.map((t) => t.alone ?? false)).toEqual([false, true, false]);
});

test('a hundred prompts that go on from lines nobody finds: they are looked for together, once', async () => {
  const lost = Array.from({ length: 100 }, (_, i) => turn(i + 1, `gone${i}`)).join('');
  const { far, out, turns, at } = await look(lost + turn(101, 'a50') + turn(102, 'gone5'));
  expect([far.length, far[0]!.length, far[0]!.at(-1)]).toEqual([1, 101, 'a50']);
  expect(out).toEqual([{ after: at('t51') - 1, before: at('t101') }]);
  expect(turns).toHaveLength(102);
});

test('a line written twice: a prompt goes on from the last one before it', async () => {
  const text = turn(1) + turn(2) + turn(3) + says(1) + Array.from({ length: 40 }, (_, i) => turn(i + 4)).join(''), { out, far, at } = await look(text + turn(50, 'a1') + says(1));
  expect(far).toEqual([['a1']]);
  expect(out).toEqual([{ after: at('t4') - 1, before: at('t50') }]);
});
