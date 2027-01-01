import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Changed } from '@shared/chat/did';
import { markedOf, marksOf, type ChatMark } from '@shared/chat/marks';
import { applied } from '@shared/chat/patch';
import type { ChatPage, ChatTurn } from '@shared/chat/types';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { ChatFile } from './file';
import { ChatReads, type ChatAsk } from './reads';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-marks-')); });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

const SAMPLES = 'tests/fixtures/chat';
const samples = readdirSync(SAMPLES).filter((f) => f.endsWith('.jsonl'));
const who = { root: '/Users/me/shop', home: '/Users/me' };
const open = (file: string, limits?: ConstructorParameters<typeof ChatFile>[0]['limits']) => new ChatFile({ file, ...who, ...(limits ? { limits } : {}) });
/** The turns of a file once all of it was read, what its agents did included. */
async function whole(file: string, changed: Changed[] = []): Promise<ChatTurn[]> {
  const f = open(file), pages: ChatPage[] = [await f.tail(1e6)];
  while (pages[0]!.older) pages.unshift((await f.before(pages[0]!.turns[0]!.id, 1e6))!);
  for (let turns = pages.flatMap((p) => p.turns); ;) {
    const g = await f.grown(changed);
    if ('again' in g) throw new Error('read again');
    turns = applied(turns, g.patches);
    if (!g.more) return turns;
  }
}
/** What the turns of the pages read did elsewhere is read as well. */
const rest = async (f: ChatFile) => { for (;;) { const g = await f.grown(); if ('again' in g || !g.more) return; } };
/** Its marks with only its last page read, looked on for until there is nothing left to look at; and in how many times. */
async function marks(f: ChatFile): Promise<{ marks: ChatMark[]; rounds: number; found: string[][] }> {
  const found: string[][] = [];
  for (let { more } = await f.marked(); more;) { const now = await f.changes(); found.push(now.changed); more = now.more; }
  return { marks: marksOf((await f.marked()).turns), rounds: found.length, found };
}

const START = Date.parse('2026-11-25T10:00:00.000Z'), time = (s: number) => new Date(START + s * 1000).toISOString();
const line = (o: object) => `${JSON.stringify(o)}\n`;
const asks = (id: string, s: number, parentUuid?: string | null, more: object = {}) => line({ type: 'user', uuid: id, ...(parentUuid === undefined ? {} : { parentUuid }), timestamp: time(s), origin: { kind: 'human' }, message: { role: 'user', content: `Asks ${id}` }, ...more });
const calls = (id: string, name: string, input: object, s: number, more: object = {}) => line({ type: 'assistant', uuid: `u${id}`, timestamp: time(s), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${id}`, name, input }] }, ...more });
const gave = (id: string, toolUseResult: object, s: number, o: { failed?: true; more?: object } = {}) => line({ type: 'user', uuid: `r${id}`, timestamp: time(s), message: { role: 'user', content: [{ tool_use_id: `toolu_${id}`, type: 'tool_result', content: 'ok', ...(o.failed ? { is_error: true } : {}) }] }, toolUseResult, cwd: '/Users/me/shop', ...o.more });
const edits = (id: string, path: string, s: number, o: { failed?: true; more?: object } = {}) => calls(id, 'Edit', { file_path: path.startsWith('/') ? path : `/Users/me/shop/${path}` }, s, o.more) + gave(id, { structuredPatch: [{ lines: ['+x'] }] }, s, o);
const reads = (id: string, s: number, size = 10) => calls(id, 'Read', { file_path: '/Users/me/shop/a.ts' }, s) + gave(id, { file: { content: 'x'.repeat(size) } }, s);
const runs = (id: string, command: string, diff: object, s: number) => calls(id, 'Bash', { command }, s) + gave(id, { stdout: '', stderr: '', bashEditDiff: diff }, s);
const sends = (id: string, agent: string, s: number) => calls(id, 'Agent', { description: `Do ${id}` }, s) + gave(id, { isAsync: true, status: 'async_launched', agentId: agent }, s);
const writesTo = (id: string, agent: string, s: number) => calls(id, 'SendMessage', { to: agent, message: 'And?' }, s) + gave(id, { success: true, resumedAgentId: agent }, s);
const fails = (id: string, s: number) => line({ type: 'assistant', uuid: id, timestamp: time(s), message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'API Error: 529 Overloaded' }] }, error: 'overloaded', isApiErrorMessage: true });
const says = (id: string, s: number) => line({ type: 'assistant', uuid: id, timestamp: time(s), message: { role: 'assistant', content: [{ type: 'text', text: 'Yes.' }] } });
const notice = (id: string, s: number) => line({ type: 'user', uuid: id, timestamp: time(s), message: { role: 'user', content: '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command "x" completed (exit code 0)</summary>\n</task-notification>' } });
const ends = (id: string, s: number) => line({ type: 'system', subtype: 'turn_duration', uuid: `e${id}`, durationMs: 1000, timestamp: time(s) });
/** What there is at the end, for the turns before it to be far from there. */
const last = (s = 900) => asks('last', s) + ends('last', s);
const agent = (id: string, text: string) => { const folder = join(dir, 't', 'subagents'); mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, `agent-${id}.jsonl`), text); };
const file = (...text: string[]) => { const p = join(dir, 't.jsonl'); writeFileSync(p, text.join('')); return p; };
const green = (all: ChatMark[]) => all.filter((m) => m.changed).map((m) => m.id);

describe('the marks of a conversation of which only the last page was read', () => {
  test.each(samples)('%s: those of its turns when all of it is', async (name) => {
    const path = join(SAMPLES, name), all = marksOf((await whole(path)).map(markedOf));
    for (const [turns, chunk, round] of [[1, 97, 300], [1, undefined, undefined], [3, 512, 2000]] as const) {
      const f = open(path, { ...(chunk ? { chunk } : {}), ...(round ? { round } : {}) });
      await f.tail(turns);
      await rest(f);
      expect((await marks(f)).marks, `${turns} at a time, ${chunk} bytes`).toEqual(all);
    }
  });

  test('green where Claude changed a file for sure: not one it couldn’t, nor its own papers, nor what another may have', async () => {
    const path = file(
      asks('edit', 0), edits('a', 'a.ts', 1), ends('edit', 2),
      asks('failed', 10), edits('b', 'b.ts', 11, { failed: true }), ends('failed', 12),
      asks('reads', 20), reads('c', 21), ends('reads', 22),
      asks('papers', 30), edits('d', '/private/tmp/try.ts', 31), edits('e', '/Users/me/.claude/plans/x.md', 32), ends('papers', 33),
      asks('command', 40), runs('f', 'sed -i "" s/a/b/ c.ts', { changedFiles: ['/Users/me/shop/c.ts'] }, 41), ends('command', 42),
      asks('doubt', 50), runs('g', 'npm run gen', { changedFiles: ['/Users/me/shop/d.ts'] }, 51), ends('doubt', 52),
      // Sure, then not: another was at work on it as well.
      asks('both', 60), runs('h', 'sed -i "" s/a/b/ c.ts', { changedFiles: ['/Users/me/shop/c.ts'] }, 61), runs('i', 'npm run gen', { changedFiles: ['/Users/me/shop/c.ts'] }, 62), ends('both', 63),
      // Lines of another conversation of Claude's, in this one's file.
      asks('beside', 70), edits('j', 'e.ts', 71, { more: { isSidechain: true } }), ends('beside', 72),
      last()
    );
    const all = marksOf((await whole(path)).map(markedOf)), f = open(path);
    await f.tail(1);
    expect((await marks(f)).marks).toEqual(all);
    expect(green(all)).toEqual(['edit', 'command']);
  });

  test('what its agents changed, theirs, and one written to again: of whom wrote', async () => {
    agent('a1', reads('x', 1) + edits('y', 'a.ts', 2) + edits('z', 'b.ts', 41));
    agent('a2', reads('w', 11) + sends('v', 'a3', 12)); agent('a3', edits('u', 'c.ts', 13)); agent('a4', reads('t', 21));
    // What a name that is none of an agent's would lead to.
    writeFileSync(join(dir, 't', 'x.jsonl'), edits('q', 'd.ts', 22));
    const path = file(asks('sent', 0), sends('a', 'a1', 1), ends('sent', 5), asks('two', 10), sends('b', 'a2', 11), ends('two', 15), asks('none', 20), sends('c', 'a4', 21), sends('d', 'a/../../x', 21), sends('n', 'nobody', 21), ends('none', 25),
      asks('again', 40), writesTo('e', 'a1', 40), ends('again', 45), last());
    const all = marksOf((await whole(path)).map(markedOf));
    expect(green(all)).toEqual(['sent', 'two', 'again']);
    for (const limits of [{}, { round: 100, chunk: 200 }]) { const f = open(path, limits); await f.tail(1); expect((await marks(f)).marks).toEqual(all); }
    // Written to again where nothing was read yet: what it did since isn't of the one who sent it.
    agent('a1', reads('x', 1) + edits('z', 'b.ts', 41));
    const f = open(path); await f.tail(1);
    expect(green((await marks(f)).marks)).toEqual(['two', 'again']);
  });

  test('of a prompt is what goes on after it with nobody typing, too; not what the person went back from', async () => {
    const path = file(asks('one', 0, null), says('s1', 1), ends('one', 2), notice('n1', 5), edits('a', 'a.ts', 6), ends('n1', 7),
      asks('two', 10, 'en1'), edits('b', 'b.ts', 11), ends('two', 12), asks('three', 20, 'en1'), edits('c', 'c.ts', 21), ends('three', 22), last(30));
    const all = marksOf((await whole(path)).map(markedOf)), f = open(path);
    expect(all.map((m) => [m.id, !!m.changed])).toEqual([['one', true], ['three', true], ['last', false]]);
    await f.tail(1);
    const its = await marks(f);
    expect([its.marks, its.found.flat()]).toEqual([all, ['three', 'one']]);
    // Then back to before the last page.
    appendFileSync(path, asks('back', 40, 'en1') + ends('back', 41));
    await f.grown();
    expect(marksOf((await f.marked()).turns).map((m) => m.id)).toEqual(['one', 'back']);
    // Known from its last page alone: there is nothing to look at in them.
    const g = open(path);
    await g.tail(1);
    const now = await marks(g);
    expect([now.marks.map((m) => m.id), now.found.flat()]).toEqual([['one', 'back'], ['one']]);
  });

  test('one that Claude couldn’t answer; not when it went on after all', async () => {
    const path = file(asks('no', 0), fails('f1', 1), ends('no', 2), asks('after', 10), fails('f2', 11), says('s2', 12), ends('after', 13), asks('later', 20), fails('f3', 21), ends('later', 22), notice('n1', 25), says('s3', 26), ends('n1', 27),
      asks('still', 30), says('s4', 31), fails('f4', 32), notice('n2', 35),
      // Words of Claude Code's own that are no failure; a result that names the model of one comes after it.
      asks('quiet', 40), line({ type: 'assistant', uuid: 's5', timestamp: time(41), message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'No response requested.' }] } }), ends('quiet', 42),
      asks('late', 50), calls('g', 'Grep', { pattern: 'model' }, 51), fails('f5', 52), line({ type: 'user', uuid: 'rg', timestamp: time(53), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_g', content: 'x' }], found: { "model": '<synthetic>' } }, toolUseResult: {} }), ends('late', 54),
      asks('on', 60), calls('h', 'Grep', { pattern: 'model' }, 61), fails('f6', 62), line({ type: 'user', uuid: 'rh', timestamp: time(63), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_h', content: 'x' }], found: { model: '<synthetic>' } }, toolUseResult: {} }), says('s6', 64), ends('on', 65),
      last());
    const all = marksOf((await whole(path)).map(markedOf)), f = open(path, { chunk: 300 });
    expect(all.filter((m) => m.failed).map((m) => m.id)).toEqual(['no', 'still', 'late']);
    await f.tail(1);
    expect((await marks(f)).marks).toEqual(all);
  });

  test('files somebody saw change while its commands ran: of the prompt at work then, whenever that is told', async () => {
    const path = file(asks('none', -3), ends('none', -2), asks('one', 0), says('s1', 1), ends('one', 2), asks('two', 10), says('s2', 11), ends('two', 12), asks('three', 20), says('s3', 21), ends('three', 22), last(30));
    const saw = (s: number, o: object = {}): Changed => ({ path: `/Users/me/shop/f${s}.ts`, at: START + s * 1000, ...o }), changed = [saw(-5), saw(1), saw(11, { unsure: true }), saw(21), saw(31)];
    const f = open(path); await f.tail(1);
    expect(green((await marks(f)).marks)).toEqual([]);
    await f.grown(changed);
    // At the next question, whichever it is; and once.
    expect(green(marksOf((await f.marked()).turns))).toEqual(['one', 'three', 'last']);
    expect((await f.changes()).changed).toEqual([]);
    const h = open(path); await h.tail(1); await marks(h); await h.grown(changed);
    expect((await h.changes()).changed.sort()).toEqual(['one', 'three']);
    expect((await h.changes()).changed).toEqual([]);
    expect(marksOf((await f.marked()).turns)).toEqual(marksOf((await whole(path, changed)).map(markedOf)));
    // Told before anything is asked, or with its page read already.
    const g = open(path); await g.tail(1); await g.before('last', 1); await g.grown(changed);
    expect(green((await marks(g)).marks)).toEqual(['one', 'three', 'last']);
  });

  test('a prompt whose turn goes on into the last page is the page’s to tell of', async () => {
    const path = file(asks('one', 0), ends('one', 1), asks('long', 10), edits('a', 'a.ts', 11), Array.from({ length: 40 }, (_, i) => reads(`${i}`, 12, 200)).join(''));
    const f = open(path, { hard: 4000, chunk: 512 }), { turns } = await f.tail(1);
    expect(turns[0]).toMatchObject({ part: 'last', of: 'long', end: null });
    expect(green((await marks(f)).marks)).toEqual([]);
    appendFileSync(path, ends('long', 20));
    await rest(f);
    expect((await marks(f)).marks).toEqual([{ id: 'one', at: START, words: 'Asks one' }, { id: 'long', at: START + 10_000, words: 'Asks long', changed: true }]);
  });
});

describe('looking for them', () => {
  test('the latest first, a little at a time, each only as far as its first change; nothing twice, and nothing that can’t matter', async () => {
    const path = file(Array.from({ length: 6 }, (_, i) => asks(`p${i}`, i * 10) + reads(`r${i}`, i * 10 + 1, 600) + edits(`x${i}`, 'a.ts', i * 10 + 2) + edits(`y${i}`, 'b.ts', i * 10 + 3) + ends(`p${i}`, i * 10 + 4)).join(''), last());
    const f = open(path, { chunk: 100, round: 900 }); await f.tail(1);
    const parse = vi.spyOn(JSON, 'parse');
    expect(await f.marked()).toMatchObject({ more: true });
    const all = await marks(f), read = parse.mock.calls.map(([text]) => String(text));
    expect(all.found.flat()).toEqual(['p5', 'p4', 'p3', 'p2', 'p1', 'p0']);
    expect(all.rounds).toBeGreaterThan(3);
    expect(green(all.marks)).toHaveLength(6);
    expect(read.filter((t) => t.includes('"tool_use_id":"toolu_r'))).toEqual([]);
    expect(read.filter((t) => t.includes('toolu_y'))).toEqual([]);
    parse.mockClear();
    expect(await marks(f)).toEqual({ marks: all.marks, rounds: 0, found: [] });
    expect(parse).not.toHaveBeenCalled();
  });

  test('nor is an agent’s work, once a change is sure: its own after its first one, any of it after one of Claude’s', async () => {
    agent('a1', edits('v', 'a.ts', 2) + edits('w', 'b.ts', 3)); agent('a2', edits('z', 'c.ts', 13));
    const path = file(asks('one', 0), sends('a', 'a1', 1), ends('one', 5), asks('two', 10), sends('b', 'a2', 11), edits('c', 'd.ts', 12), ends('two', 15), last()), f = open(path);
    await f.tail(1);
    const parse = vi.spyOn(JSON, 'parse'), all = await marks(f), read = parse.mock.calls.map(([text]) => String(text)).join('\n');
    expect(green(all.marks)).toEqual(['one', 'two']);
    expect(['v', 'w', 'z'].map((id) => read.includes(`toolu_${id}`))).toEqual([true, false, false]);
  });

  test('of a long one: its 300 prompts, their first words and when', async () => {
    const path = join(dir, 't.jsonl'), prompts = bigTranscript(path, { turns: 300, bytes: 3e6 }), f = open(path);
    await f.tail(40);
    const all = await marks(f);
    expect(all.marks.map((m) => m.words)).toEqual(prompts.map((p) => p.length > 80 ? `${p.slice(0, 79)}…` : p));
    expect(green(all.marks)).toHaveLength(300);
    expect(all.marks).toEqual(marksOf((await whole(path)).map(markedOf)));
  });
});

describe('asked for in a terminal', () => {
  const NOW = START + 1000_000;
  const cleared = (id: string, s: number) => line({ parentUuid: null, type: 'user', uuid: id, timestamp: time(s), message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>' } });
  const put = (name: string, ...text: string[]) => { const p = join(dir, `${name}.jsonl`); writeFileSync(p, text.join('')); return p; };
  const many = (name: string, count: number, s: number) => Array.from({ length: count }, (_, i) => asks(`${name}${i}`, s + i) + (i % 2 ? edits(`${name}${i}`, 'a.ts', s + i) : '') + ends(`${name}${i}`, s + i)).join('');
  /** Every answer, up to the one that says there is nothing more. */
  const answers = async (r: ChatReads, next?: string) => {
    const all = [await r.answer('t1', { ask: 'marks', ...(next === undefined ? {} : { next }) } as Extract<ChatAsk, { ask: 'marks' }>)];
    while (all.at(-1)!.next !== null) all.push(await r.answer('t1', { ask: 'marks', next: all.at(-1)!.next! }));
    return all;
  };

  test('the prompts of all its files at once, those that changed files as they are found', async () => {
    const r = new ChatReads(() => NOW), a = put('a', many('A', 90, 0)), b = put('b', cleared('c', 990));
    await r.answer('t1', { ask: 'open', path: a, ...who });
    await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
    appendFileSync(b, many('B', 70, 991));
    await r.answer('t1', { ask: 'grown', path: b });
    const [first, ...rest] = await answers(r), odd = (name: string, from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i).filter((i) => i % 2).map((i) => `${name}${i}`);
    expect(first!.marks!.map((m) => m.id)).toEqual([...Array.from({ length: 90 }, (_, i) => `A${i}`), ...Array.from({ length: 70 }, (_, i) => `B${i}`)]);
    // Those of the last page are known already.
    expect(green(first!.marks!)).toEqual([...odd('A', 50, 90), ...odd('B', 0, 70)]);
    expect(first!.changed).toEqual([]);
    expect(rest.map((m) => m.marks)).toEqual(rest.map(() => null));
    expect(rest.flatMap((m) => m.changed).sort()).toEqual(odd('A', 0, 50).sort());
    // Asked again it is all there; and whoever has part of it is told the rest.
    const [again, ...none] = await answers(r);
    expect([green(again!.marks!), none]).toEqual([[...odd('A', 0, 90), ...odd('B', 0, 70)], []]);
    expect(await r.answer('t1', { ask: 'marks', next: first!.next! })).toEqual({ marks: null, changed: rest.flatMap((m) => m.changed), next: null });
  });

  test('one of its files at a time, for as long as there is more to look at in it; each is told once', async () => {
    const r = new ChatReads(() => NOW), a = put('a', many('A', 60, 0)), b = put('b', cleared('c', 990), many('B', 5, 991));
    await r.answer('t1', { ask: 'open', path: a, ...who });
    await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
    const first = await r.answer('t1', { ask: 'marks' }), looks = vi.spyOn(ChatFile.prototype, 'changes').mockResolvedValueOnce({ changed: ['B0'], more: true });
    const next = await r.answer('t1', { ask: 'marks', next: first.next! });
    expect([next.changed, looks.mock.contexts.map((f) => (f as ChatFile).path)]).toEqual([['B0'], [b]]);
    const [rest] = await answers(r, next.next!);
    expect([rest!.changed.length, rest!.changed.includes('B0'), rest!.next]).toEqual([10, false, null]);
  });

  test('a conversation read anew knows nothing of what was asked of the one before: all of it is told again', async () => {
    const r = new ChatReads(() => NOW), a = put('a', many('A', 60, 0));
    await r.answer('t1', { ask: 'open', path: a, ...who });
    const { next } = await r.answer('t1', { ask: 'marks' });
    await r.answer('t1', { ask: 'open', path: a, ...who });
    const [first] = await answers(r, next!);
    expect(first!.marks).toHaveLength(60);
    expect((await r.answer('t1', { ask: 'marks', next: 'nonsense' })).marks).toHaveLength(60);
  });
});
