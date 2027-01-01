import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { ChatItem, ChatPage } from '@shared/chat/types';
import { ChatReads } from './reads';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-reads-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const who = { root: '/Users/me/shop', home: '/Users/me' };
const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const at = (s: number) => new Date(NOW + s * 1000).toISOString();
const line = (o: object) => `${JSON.stringify(o)}\n`;
let n = 0;
const said = (text: string, s = -100) => line({ type: 'user', uuid: `p-${text}`, parentUuid: `x${++n}`, timestamp: at(s), origin: { kind: 'human' }, message: { role: 'user', content: text } })
  + line({ type: 'assistant', uuid: `a-${text}`, timestamp: at(s + 1), message: { role: 'assistant', content: [{ type: 'text', text: `To ${text}.` }] } })
  + line({ type: 'system', subtype: 'turn_duration', uuid: `e-${text}`, durationMs: 1000, timestamp: at(s + 1) });
const cleared = (s: number) => line({ type: 'mode', mode: 'normal' }) + line({ parentUuid: null, type: 'user', isMeta: true, uuid: `c1${s}`, timestamp: at(s), message: { role: 'user', content: '<local-command-caveat>x</local-command-caveat>' } })
  + line({ parentUuid: `c1${s}`, type: 'user', uuid: `c2${s}`, timestamp: at(s), message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>' } });
const file = (name: string, text: string) => { const p = join(dir, `${name}.jsonl`); writeFileSync(p, text); return p; };
const reads = () => new ChatReads(() => NOW);
/** Each prompt, and "cleared" for the line between two conversations. */
const texts = (page: ChatPage | null) => page?.turns.map((t) => t.prompt?.text ?? (t.items[0]?.k === 'note' ? t.items[0].note.t : null));

describe("a terminal's conversation, as its reader has it", () => {
  test('the last turns, as many times as asked; then what is added, once', async () => {
    const path = file('a', said('One') + said('Two')), r = reads();
    expect(await r.answer('t1', { ask: 'open', path, ...who })).toEqual({ goesOn: null, line: [] });
    expect(texts(await r.answer('t1', { ask: 'last' }))).toEqual(['One', 'Two']);
    appendFileSync(path, said('Three'));
    const grown = await r.answer('t1', { ask: 'grown', path });
    expect('patches' in grown && grown.patches.map((p) => p.turn.id)).toEqual(['p-Three']);
    expect(await r.answer('t1', { ask: 'grown', path })).toEqual({ patches: [] });
    expect(texts(await r.answer('t1', { ask: 'last' }))).toEqual(['One', 'Two', 'Three']);
  });

  test('Claude Code’s own line: all of it when the file is opened, also when nothing is there, then when it changes', async () => {
    const row = (operation: string, content: string) => line({ type: 'queue-operation', operation, timestamp: at(-1), sessionId: 's', content });
    const path = file('a', said('One') + row('enqueue', 'Two')), none = file('none', said('One')), r = reads();
    expect(await r.answer('t0', { ask: 'open', path: none, ...who })).toEqual({ goesOn: null, line: [] });
    expect(await r.answer('t0', { ask: 'grown', path: none })).toEqual({ patches: [] });
    expect(await r.answer('t1', { ask: 'open', path, ...who })).toMatchObject({ goesOn: null, line: [{ text: 'Two' }] });
    expect(await r.answer('t1', { ask: 'grown', path })).toEqual({ patches: [] });
    appendFileSync(path, row('remove', 'Two'));
    expect(await r.answer('t1', { ask: 'grown', path })).toMatchObject({ patches: [], line: [{ text: 'Two', gone: 'in' }] });
    // Claude rests, and it is still there: it never went in.
    appendFileSync(path, row('enqueue', 'Three'));
    expect(await r.answer('t1', { ask: 'grown', path, rested: NOW })).toMatchObject({ patches: [], line: [{ text: 'Three', gone: 'never' }] });
    // After /clear another file tells it.
    appendFileSync(path, row('enqueue', 'Three'));
    await r.answer('t1', { ask: 'grown', path });
    const b = file('b', cleared(-3) + row('enqueue', 'Four'));
    expect(await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 })).toMatchObject({ goesOn: [{}], line: [{ text: 'Four' }] });
    expect(await r.answer('t1', { ask: 'grown', path: b })).toEqual({ patches: [] });
  });

  test('the calls answered from the chat are said to be: those known when the file is opened, and those of every news', async () => {
    const use = (n: number) => line({ type: 'assistant', uuid: `u${n}`, timestamp: at(-50 + n), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${n}`, name: 'Bash', input: { command: 'make' } }] } });
    const path = file('a', said('One') + use(1) + use(2)), r = reads(), one = { call: 'toolu_1', a: 'once', from: 'chat', at: 1 } as const, two = { call: 'toolu_2', a: 'session', from: 'chat', at: 2 } as const;
    const rows = (turns: readonly { items: readonly ChatItem[] }[]) => turns.flatMap((t) => t.items.flatMap((i) => (i.k === 'tool' ? [`${i.id} ${i.decision?.yes ?? '-'}`] : [])));
    await r.answer('t1', { ask: 'open', path, ...who, answered: [one] });
    expect(rows((await r.answer('t1', { ask: 'last' })).turns)).toEqual(['toolu_1 once', 'toolu_2 -']);
    const grown = await r.answer('t1', { ask: 'grown', path, answered: [one, two] });
    expect('patches' in grown && rows(grown.patches)).toEqual(['toolu_2 session']);
    expect(rows((await r.answer('t1', { ask: 'last' })).turns)).toEqual(['toolu_1 once', 'toolu_2 session']);
  });

  test('a turn that nothing closed is cut short once nobody is at work on it, and that is told once', async () => {
    const path = file('a', said('One') + said('Two').split('\n').slice(0, 2).join('\n') + '\n'), r = reads(), grown = (rests?: number) => r.answer('t1', { ask: 'grown', path, ...(rests === undefined ? {} : { rests }) });
    await r.answer('t1', { ask: 'open', path, ...who });
    expect(await grown()).toEqual({ patches: [] });
    expect(await grown(NOW)).toMatchObject({ patches: [{ turn: { id: 'p-Two', end: { how: 'lost' } } }] });
    expect(await grown(NOW)).toEqual({ patches: [] });
    // When that is known as it is opened, its first page says it.
    await r.answer('t2', { ask: 'open', path, ...who, rests: NOW });
    expect((await r.answer('t2', { ask: 'last' })).turns.map((t) => t.end?.how)).toEqual(['done', 'lost']);
    expect(await r.answer('t2', { ask: 'grown', path, rests: NOW })).toEqual({ patches: [] });
  });

  test('older turns a page at a time; one row whole; a picture', async () => {
    const png = 'iVBORw0KGgo=';
    const path = file('a', Array.from({ length: 70 }, (_, i) => said(`P${i}`)).join('') + line({ type: 'user', uuid: 'pic', timestamp: at(-5), origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] } }));
    const r = reads();
    await r.answer('t1', { ask: 'open', path, ...who });
    const last = await r.answer('t1', { ask: 'last' });
    expect(last.turns).toHaveLength(40);
    const older = await r.answer('t1', { ask: 'older', before: last.turns[0]!.id });
    expect(texts(older)).toEqual(Array.from({ length: 20 }, (_, i) => `P${i + 11}`));
    expect(older!.older).toBe(true);
    expect(await r.answer('t1', { ask: 'older', before: 'nobody' })).toBeNull();
    expect(await r.answer('t1', { ask: 'whole', item: 'a-P60' })).toMatchObject({ k: 'text', md: 'To P60.' });
    expect(await r.answer('t1', { ask: 'whole', item: 'nobody' })).toBeNull();
    expect(await r.answer('t1', { ask: 'image', image: 'pic:1' })).toEqual({ mime: 'image/png', data: png });
    expect(await r.answer('t1', { ask: 'image', image: 'nobody:1' })).toBeNull();
  });

  test('the calls Claude waits for: those of the file being written', async () => {
    const call = (id: string) => line({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: id } }] } }), r = reads();
    await expect(r.answer('t1', { ask: 'calls' })).rejects.toThrow();
    await r.answer('t1', { ask: 'open', path: file('a', said('One') + call('a1')), ...who });
    expect(await r.answer('t1', { ask: 'calls' })).toEqual([{ id: 'a1', tool: 'Bash', input: { command: 'a1' } }]);
    await r.answer('t1', { ask: 'open', path: file('b', cleared(-3) + call('b1')), ...who, after: NOW - 9000 });
    expect((await r.answer('t1', { ask: 'calls' })).map((c) => c.id)).toEqual(['b1']);
  });

  test('the turns from one on, for a window that has them on screen: across the pages read, and the files', async () => {
    const a = file('a', Array.from({ length: 90 }, (_, i) => said(`A${i}`)).join('')), r = reads();
    await r.answer('t1', { ask: 'open', path: a, ...who });
    const last = await r.answer('t1', { ask: 'last', from: 'p-A60' });
    expect([texts(last)!.at(0), last.turns.length, last.older]).toEqual(['A60', 30, true]);
    const older = await r.answer('t1', { ask: 'older', before: 'p-A50' });
    expect(texts(older)!.at(0)).toBe('A30');
    const from = await r.answer('t1', { ask: 'last', from: 'p-A35' });
    expect(texts(from)).toEqual(Array.from({ length: 55 }, (_, i) => `A${i + 35}`));
    expect(from.older).toBe(true);
    await r.answer('t1', { ask: 'open', path: file('b', cleared(-3) + said('B', -1)), ...who, after: NOW - 9000 });
    expect(texts(await r.answer('t1', { ask: 'last', from: 'p-A88' }))).toEqual(['A88', 'A89', 'clear', 'B']);
    expect(await r.answer('t1', { ask: 'last', from: 'c2-3' })).toMatchObject({ turns: [{ prompt: null }, { prompt: { text: 'B' } }], older: true });
    // One never read, or too many of them: the last ones alone.
    expect(texts(await r.answer('t1', { ask: 'last', from: 'p-A3' }))).toEqual(['clear', 'B']);
    appendFileSync(join(dir, 'b.jsonl'), Array.from({ length: 300 }, (_, i) => said(`C${i}`)).join(''));
    await r.answer('t1', { ask: 'grown', path: join(dir, 'b.jsonl') });
    expect((await r.answer('t1', { ask: 'last', from: 'p-A88' })).turns).toHaveLength(40);
  });

  test('/clear: the new file goes on from the one before it, whose turns stay above', async () => {
    const a = file('a', Array.from({ length: 50 }, (_, i) => said(`A${i}`)).join('')), r = reads();
    await r.answer('t1', { ask: 'open', path: a, ...who });
    const b = file('b', cleared(-3));
    const { goesOn } = await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
    expect(goesOn).toMatchObject([{ begins: true, turn: { id: 'c2-3', prompt: null }, items: [{ k: 'note', note: { t: 'clear' } }] }]);
    appendFileSync(b, said('B', -1));
    const grown = await r.answer('t1', { ask: 'grown', path: b });
    expect('patches' in grown && grown.patches.at(-1)).toMatchObject({ turn: { prompt: { text: 'B' } }, items: [{ md: 'To B.' }] });
    // A window that comes now, going back from what is last to what was said before.
    const last = await r.answer('t1', { ask: 'last' });
    expect(texts(last)).toEqual(['clear', 'B']);
    expect(last.older).toBe(true);
    const before = await r.answer('t1', { ask: 'older', before: last.turns[0]!.id });
    expect(texts(before)).toEqual(Array.from({ length: 40 }, (_, i) => `A${i + 10}`));
    const first = await r.answer('t1', { ask: 'older', before: before!.turns[0]!.id });
    expect(texts(first)).toEqual(Array.from({ length: 10 }, (_, i) => `A${i}`));
    expect(first!.older).toBe(false);
    expect(await r.answer('t1', { ask: 'older', before: first!.turns[0]!.id })).toEqual({ turns: [], older: false });
    // What is asked about a row before it is found in its own file.
    expect(await r.answer('t1', { ask: 'whole', item: 'a-A12' })).toMatchObject({ md: 'To A12.' });
    expect(await r.answer('t1', { ask: 'whole', item: 'a-B' })).toMatchObject({ md: 'To B.' });
  });

  test('a long one after /clear: its first page still says there is more before it', async () => {
    const r = reads();
    await r.answer('t1', { ask: 'open', path: file('a', said('A')), ...who });
    const b = file('b', cleared(-3));
    await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
    appendFileSync(b, Array.from({ length: 45 }, (_, i) => said(`B${i}`, -1)).join(''));
    const later = reads();
    await later.answer('t1', { ask: 'open', path: join(dir, 'a.jsonl'), ...who });
    // Opened when it is that long already, it is one that was resumed.
    expect(await later.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 })).toEqual({ goesOn: null, line: [] });
    await r.answer('t1', { ask: 'grown', path: b });
    const last = await r.answer('t1', { ask: 'last' });
    expect([texts(last)![0], last.turns.length, last.older]).toEqual(['B5', 40, true]);
    const first = await r.answer('t1', { ask: 'older', before: last.turns[0]!.id });
    expect([texts(first), first!.older]).toEqual([['clear', 'B0', 'B1', 'B2', 'B3', 'B4'], true]);
    expect(await r.answer('t1', { ask: 'older', before: first!.turns[0]!.id })).toMatchObject({ turns: [{ prompt: { text: 'A' } }], older: false });
  });

  test('cleared twice in a row, nothing said in between', async () => {
    const r = reads();
    await r.answer('t1', { ask: 'open', path: file('a', said('A')), ...who });
    await r.answer('t1', { ask: 'open', path: file('b', cleared(-9)), ...who, after: NOW - 20_000 });
    await r.answer('t1', { ask: 'open', path: file('c', cleared(-3)), ...who, after: NOW - 9000 });
    const last = await r.answer('t1', { ask: 'last' });
    const b = await r.answer('t1', { ask: 'older', before: last.turns[0]!.id }), a = await r.answer('t1', { ask: 'older', before: b!.turns[0]!.id });
    expect([texts(last), texts(b), texts(a)]).toEqual([['clear'], ['clear'], ['A']]);
    expect([last.older, b!.older, a!.older]).toEqual([true, true, false]);
  });

  describe('what its turns did', () => {
    const call = (id: string, name: string, input: object, toolUseResult: object, s: number) => line({ type: 'assistant', uuid: `u${id}`, timestamp: at(s), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${id}`, name, input }] } })
      + line({ type: 'user', uuid: `r${id}`, timestamp: at(s), message: { role: 'user', content: [{ tool_use_id: `toolu_${id}`, type: 'tool_result', content: 'ok' }] }, toolUseResult });
    const edits = (id: string, path: string, s: number) => call(id, 'Edit', { file_path: path }, { structuredPatch: [{ lines: ['+x'] }] }, s);
    const over = (id: string, s: number) => line({ type: 'system', subtype: 'turn_duration', uuid: id, durationMs: 1000, timestamp: at(s) });
    const files = (g: Awaited<ReturnType<typeof grown>>) => ('patches' in g ? g.patches.map((p) => [p.turn.prompt?.text ?? null, ...p.turn.did?.files.map((f) => f.path.split('/').at(-1)) ?? []]) : [['read again']]);
    const grown = (r: ChatReads, path: string, changed?: { path: string; at: number }[]) => r.answer('t1', { ask: 'grown', path, ...(changed ? { changed } : {}) });
    const seen = (path: string, s: number) => ({ path: `/Users/me/shop/${path}`, at: NOW + s * 1000 });

    test("after /clear, an agent sent before it is followed as before; what somebody else says there isn't heard", async () => {
      const a = file('a', said('A').replace(line({ type: 'system', subtype: 'turn_duration', uuid: 'e-A', durationMs: 1000, timestamp: at(-99) }), '') + call('1', 'Agent', { description: 'Look' }, { isAsync: true, status: 'async_launched', agentId: 'a1' }, -99) + over('e1', -98)), r = reads();
      const folder = join(dir, 'a', 'subagents'), agent = join(folder, 'agent-a1.jsonl');
      mkdirSync(folder, { recursive: true }); writeFileSync(agent, edits('x', '/Users/me/shop/x.ts', -97));
      await r.answer('t1', { ask: 'open', path: a, ...who });
      expect(files(await grown(r, a))).toEqual([['A', 'x.ts']]);
      const b = file('b', cleared(-3));
      await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
      appendFileSync(agent, edits('y', '/Users/me/shop/y.ts', -2)); appendFileSync(a, said('Resumed elsewhere', -1)); appendFileSync(b, said('B', -1));
      expect(files(await grown(r, b))).toEqual([['A', 'x.ts', 'y.ts'], [null], ['B']]);
      // Its transcript is gone, the new one is there.
      rmSync(a); appendFileSync(b, said('B2', 0));
      expect(files(await grown(r, b))).toEqual([['B2']]);
    });

    test('files seen to change go to the last of its files, and there is more to read as long as one of them has it', async () => {
      const a = file('a', said('A') + call('1', 'Agent', { description: 'Look' }, { isAsync: true, status: 'async_launched', agentId: 'a1' }, -98) + over('e1', -97)), r = reads();
      const folder = join(dir, 'a', 'subagents');
      mkdirSync(folder, { recursive: true });
      const long = line({ type: 'assistant', uuid: 'l', timestamp: at(-97), message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(3e6) }] } });
      writeFileSync(join(folder, 'agent-a1.jsonl'), long.repeat(3) + edits('x', '/Users/me/shop/x.ts', -97));
      await r.answer('t1', { ask: 'open', path: a, ...who });
      const b = file('b', cleared(-3) + said('B', -2));
      await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
      const all = [await grown(r, b, [seen('b.ts', -1)])];
      for (let last = all[0]!; 'more' in last && last.more;) all.push(last = await grown(r, b));
      expect(all.length).toBeGreaterThan(1);
      // Its steps so far, then what it changed.
      expect([files(all[0]!), all.slice(1).flatMap(files)]).toEqual([[['A'], ['B', 'b.ts']], [['A', 'x.ts']]]);
      expect(await grown(r, b)).toEqual({ patches: [] });
    });

    test("a project reached through a link: its files are the person's, wherever it is", async () => {
      const real = join(dir, 'shop'), link = join(dir, 'link'); mkdirSync(real); symlinkSync(real, link);
      const path = file('a', said('A').split('\n').slice(0, 2).join('\n') + '\n' + edits('x', `${realpathSync(real)}/x.ts`, -90) + edits('y', '/private/tmp/y.ts', -90) + over('e1', -89)), r = reads();
      await r.answer('t1', { ask: 'open', path, root: link, home: null });
      expect((await r.answer('t1', { ask: 'last' })).turns[0]!.did!.files.map((f) => f.path)).toEqual([`${realpathSync(real)}/x.ts`]);
    });
  });

  test('another conversation takes the place of the one before: one never cleared, and one cleared at another time', async () => {
    const a = file('a', said('A')), r = reads();
    for (const [path, after] of [
      [file('b', said('B')), NOW - 9000],                       // resumed, or a new claude
      [file('c', cleared(-3000) + said('C')), NOW - 9000],      // resumed: it began with /clear, long before
      [file('d', cleared(-300) + said('D')), NOW - 4_000_000],  // the same, and the one before it was at rest since even longer
      [file('e', cleared(-3) + said('E')), undefined],          // nothing says a session was there just before
      [file('f', said('F', -2)), NOW - 9000],                   // begun just now, and not by /clear
      [file('g', cleared(-30) + said('G', -20)), NOW - 5000]    // cleared in another terminal, before the one here was left
    ] as const) {
      await r.answer('t1', { ask: 'open', path: a, ...who });
      expect(await r.answer('t1', { ask: 'open', path, ...who, ...(after ? { after } : {}) })).toEqual({ goesOn: null, line: [] });
      const last = await r.answer('t1', { ask: 'last' });
      expect(last.older).toBe(false);
      expect(texts(last)!.filter((t) => t !== 'clear')).toEqual([path.at(-7)!.toUpperCase()]);
    }
  });

  test("a file that isn't there, or can't be read, says so, and what was open stays", async () => {
    const a = file('a', said('A')), r = reads();
    await expect(r.answer('t1', { ask: 'open', path: join(dir, 'none.jsonl'), ...who })).rejects.toMatchObject({ code: 'ENOENT' });
    symlinkSync(a, join(dir, 'link.jsonl'));
    await expect(r.answer('t1', { ask: 'open', path: join(dir, 'link.jsonl'), ...who })).rejects.toThrow();
    // Nothing is open yet.
    await expect(r.answer('t1', { ask: 'last' })).rejects.toThrow();
    await r.answer('t1', { ask: 'open', path: a, ...who });
    await expect(r.answer('t1', { ask: 'open', path: join(dir, 'none.jsonl'), ...who, after: NOW })).rejects.toThrow();
    expect(texts(await r.answer('t1', { ask: 'last' }))).toEqual(['A']);
  });

  test('moved into the folder of a worktree it is the same file; written anew it is another', async () => {
    const a = file('a', said('A')), r = reads(), moved = join(dir, 'moved.jsonl');
    await r.answer('t1', { ask: 'open', path: a, ...who });
    renameSync(a, moved);
    expect(await r.answer('t1', { ask: 'grown', path: a })).toEqual({ again: true });
    appendFileSync(moved, said('B'));
    expect(await r.answer('t1', { ask: 'grown', path: moved })).toMatchObject({ patches: [{ turn: { id: 'p-B' } }] });
    copyFileSync(moved, a);
    expect(await r.answer('t1', { ask: 'grown', path: a })).toEqual({ again: true });
  });

  test('each terminal has its own; one let go is read no more; questions about one are answered in their order', async () => {
    const r = reads();
    await Promise.all([r.answer('t1', { ask: 'open', path: file('a', said('A')), ...who }), r.answer('t2', { ask: 'open', path: file('b', said('B')), ...who })]);
    const done: string[] = [];
    await Promise.all([
      r.answer('t1', { ask: 'open', path: file('c', Array.from({ length: 60 }, (_, i) => said(`C${i}`)).join('')), ...who }).then(() => done.push('open')),
      r.answer('t1', { ask: 'last' }).then((p) => done.push(`last ${p.turns.length}`)),
      r.answer('t1', { ask: 'whole', item: 'a-C59' }).then((i) => done.push(`whole ${i?.id}`))
    ]);
    expect(done).toEqual(['open', 'last 40', 'whole a-C59']);
    expect(texts(await r.answer('t2', { ask: 'last' }))).toEqual(['B']);
    expect(await r.answer('t1', { ask: 'close' })).toBeNull();
    await expect(r.answer('t1', { ask: 'last' })).rejects.toThrow();
    expect(texts(await r.answer('t2', { ask: 'last' }))).toEqual(['B']);
  });
});
