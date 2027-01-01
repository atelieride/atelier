import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChatSearch, Found } from '@shared/chat/find';
import type { ChatPage } from '@shared/chat/types';
import { ChatReads } from './reads';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-reads-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const who = { root: '/Users/me/shop', home: '/Users/me' };
const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const at = (s: number) => new Date(NOW + s * 1000).toISOString();
const line = (o: object) => `${JSON.stringify(o)}\n`;
const said = (text: string, s = -100) => line({ type: 'user', uuid: `p-${text}`, timestamp: at(s), origin: { kind: 'human' }, message: { role: 'user', content: text } })
  + line({ type: 'assistant', uuid: `a-${text}`, timestamp: at(s + 1), message: { role: 'assistant', content: [{ type: 'text', text: `To ${text}.` }] } })
  + line({ type: 'system', subtype: 'turn_duration', uuid: `e-${text}`, durationMs: 1000, timestamp: at(s + 1) });
const many = (name: string, count: number, s?: number) => Array.from({ length: count }, (_, i) => said(`${name}${i}`, s)).join('');
const cleared = (s: number) => line({ type: 'mode', mode: 'normal' })
  + line({ parentUuid: null, type: 'user', uuid: `clear${s}`, timestamp: at(s), message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>' } });
const file = (name: string, text: string) => { const p = join(dir, `${name}.jsonl`); writeFileSync(p, text); return p; };
const reads = () => new ChatReads(() => NOW);
/** Each prompt, and "clear" for the line between two conversations. */
const texts = (page: ChatPage | null) => page?.turns.map((t) => t.prompt?.text ?? (t.items[0]?.k === 'note' ? t.items[0].note.t : null));
const named = (name: string, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${name}${from + i}`);

describe('a turn far from the end of a conversation', () => {
  test('comes with those around it; the ones after them come a page at a time, up to the last', async () => {
    const r = reads();
    await r.answer('t1', { ask: 'open', path: file('a', many('A', 150)), ...who });
    const page = await r.answer('t1', { ask: 'around', turn: 'p-A50' });
    expect([texts(page), page!.older]).toEqual([named('A', 40, 59), true]);
    expect(texts(await r.answer('t1', { ask: 'newer', after: 'p-A59' }))).toEqual(named('A', 60, 79));
    expect(texts(await r.answer('t1', { ask: 'older', before: 'p-A40' }))).toEqual(named('A', 20, 39));
    // From there the last forty are twenty turns away, and then those.
    await r.answer('t1', { ask: 'newer', after: 'p-A79' });
    const next = await r.answer('t1', { ask: 'newer', after: 'p-A99' });
    expect(texts(next)).toEqual(named('A', 100, 109));
    expect(texts(await r.answer('t1', { ask: 'newer', after: 'p-A109' }))).toEqual(named('A', 110, 129));
    expect(await r.answer('t1', { ask: 'newer', after: 'p-A149' })).toMatchObject({ turns: [] });
    expect(texts(await r.answer('t1', { ask: 'around', turn: 'p-A145', row: 'a-A145' }))).toEqual(named('A', 135, 149));
    expect(await r.answer('t1', { ask: 'around', turn: 'nobody' })).toBeNull();
    expect(await r.answer('t1', { ask: 'newer', after: 'nobody' })).toBeNull();
  });

  test('in what was said before /clear, however long what came after it is; and on into it', async () => {
    const r = reads(), b = file('b', cleared(-3));
    await r.answer('t1', { ask: 'open', path: file('a', many('A', 90)), ...who });
    await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
    appendFileSync(b, many('B', 70, -1));
    await r.answer('t1', { ask: 'grown', path: b });
    const page = await r.answer('t1', { ask: 'around', turn: 'p-A10' });
    expect([texts(page), page!.older]).toEqual([named('A', 0, 19), false]);
    expect(texts(await r.answer('t1', { ask: 'around', turn: 'p-A85' }))).toEqual(named('A', 75, 89));
    const next = await r.answer('t1', { ask: 'newer', after: 'p-A89' });
    expect([texts(next), next!.older]).toEqual([['clear', ...named('B', 0, 18)], true]);
    expect((await r.answer('t1', { ask: 'around', turn: 'p-B3' }))!.older).toBe(true);
    expect(texts(await r.answer('t1', { ask: 'around', turn: 'p-B30' }))).toEqual(named('B', 20, 39));
  });

  test('goes on from turns this reader never read: a window may have kept them, and come back', async () => {
    const path = file('a', many('A', 150)), fresh = async () => { const r = reads(); await r.answer('t1', { ask: 'open', path, ...who }); return r; };
    expect(texts(await (await fresh()).answer('t1', { ask: 'older', before: 'p-A40' }))!.at(-1)).toBe('A39');
    expect(texts(await (await fresh()).answer('t1', { ask: 'newer', after: 'p-A59' }))![0]).toBe('A60');
  });

  test('in one too long for a page, the part of it that has the row, whatever was read of it; and on from a part nobody read here', async () => {
    const call = (i: number) => line({ type: 'assistant', uuid: `u${i}`, timestamp: at(-90), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${i}`, name: 'Bash', input: { command: `run ${i}` } }] } })
      + line({ type: 'user', uuid: `r${i}`, timestamp: at(-90), message: { role: 'user', content: [{ tool_use_id: `toolu_${i}`, type: 'tool_result', content: 'ok' }] }, toolUseResult: { stdout: 'x'.repeat(100_000), stderr: '' } });
    const path = file('a', `${many('A', 3)}${said('long').split('\n')[0]}\n${Array.from({ length: 420 }, (_, i) => call(i)).join('')}${many('B', 60)}`);
    const has = (page: ChatPage | null) => { const ids = page!.turns.flatMap((t) => t.items.map((i) => i.id)).filter((i) => i.startsWith('toolu')).map((i) => Number(i.slice(6))); return (n: number) => ids.includes(n); };
    const r = reads();
    await r.answer('t1', { ask: 'open', path, ...who });
    expect([50, 300].map(has(await r.answer('t1', { ask: 'around', turn: 'p-long' })))).toEqual([true, false]);
    const page = await r.answer('t1', { ask: 'around', turn: 'p-long', row: 'toolu_300' });
    expect([50, 300].map(has(page))).toEqual([false, true]);
    expect([50, 300].map(has(await r.answer('t1', { ask: 'around', turn: 'p-long', row: 'toolu_60' })))).toEqual([true, false]);
    // A line of it that has no row of its own is as good as the ones next to it.
    expect([50, 300].map(has(await r.answer('t1', { ask: 'around', turn: 'p-long', row: 'r301' })))).toEqual([false, true]);
    const other = reads(), part = page!.turns.at(-1)!;
    await other.answer('t1', { ask: 'open', path, ...who });
    expect(part.of).toBe('p-long');
    expect((await other.answer('t1', { ask: 'newer', after: part.id }))!.turns.length).toBeGreaterThan(0);
  });

  test('asked about what was read, no file is looked through', async () => {
    const r = reads(), b = file('b', cleared(-3));
    await r.answer('t1', { ask: 'open', path: file('a', many('A', 90)), ...who });
    await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
    appendFileSync(b, many('B', 70, -1));
    await r.answer('t1', { ask: 'grown', path: b });
    const some = await open(b), read = vi.spyOn(Object.getPrototypeOf(some) as typeof some, 'read');
    await some.close();
    expect(texts(await r.answer('t1', { ask: 'around', turn: 'p-A88' }))).toEqual(named('A', 78, 89));
    expect(texts(await r.answer('t1', { ask: 'newer', after: 'p-A60' }))).toEqual(named('A', 61, 80));
    expect(read).not.toHaveBeenCalled();
    await r.answer('t1', { ask: 'around', turn: 'p-A10' });
    expect(read).toHaveBeenCalled();
    read.mockRestore();
  });
});

describe('words looked for in a conversation', () => {
  const all = async (r: ChatReads, window: number, search: ChatSearch, most = 1000) => {
    const found: Found[] = [];
    while (found.length < most && !found.at(-1)?.done) found.push(await r.answer('t1', { ask: 'find', window, search }));
    return found;
  };
  const rows = (found: Found[]) => found.flatMap((f) => f.rows).map((r) => r.item ?? r.turn);
  const search = (id: string, words: string, o: Partial<ChatSearch> = {}): ChatSearch => ({ id, words, among: 'all', cut: [], ...o });

  test('in all that /clear left as well, up to the turns a window has, the last ones first', async () => {
    const r = reads(), b = file('b', cleared(-3));
    await r.answer('t1', { ask: 'open', path: file('a', many('A', 3)), ...who });
    await r.answer('t1', { ask: 'open', path: b, ...who, after: NOW - 9000 });
    appendFileSync(b, many('B', 3, -1));
    await r.answer('t1', { ask: 'grown', path: b });
    expect(rows(await all(r, 1, search('s1', 'to')))).toEqual(['a-B2', 'a-B1', 'a-B0', 'a-A2', 'a-A1', 'a-A0']);
    expect(rows(await all(r, 1, search('s2', 'to', { before: 'p-B1' })))).toEqual(['a-B0', 'a-A2', 'a-A1', 'a-A0']);
    expect(rows(await all(r, 1, search('s3', 'A1', { among: 'mine' })))).toEqual(['p-A1']);
  });

  test('a few at a time, on from where it was; the next search of a window stops the one before, and nobody else’s', async () => {
    const r = reads();
    await r.answer('t1', { ask: 'open', path: file('a', many('A', 9000)), ...who });
    const [one] = await all(r, 1, search('s1', 'to a'), 1), [other] = await all(r, 2, search('s1', 'to a'), 1);
    expect([one!.done, other]).toEqual([false, one]);
    const [two] = await all(r, 1, search('s1', 'to a'), 1);
    expect(two!.rows[0]!.at).toBeLessThan(one!.rows.at(-1)!.at);
    // Asked for with another name it begins again.
    const [again] = await all(r, 1, search('s2', 'to a'), 1);
    expect(again!.rows[0]).toEqual(one!.rows[0]);
    const rest = await all(r, 2, search('s1', 'to a'));
    expect(rest[0]!.rows[0]!.at).toBeLessThan(other!.rows.at(-1)!.at);
    expect(other!.rows.length + rows(rest).length).toBe(9000);
    // Gone through to its end, it is forgotten.
    expect((await all(r, 2, search('s1', 'to a'), 1))[0]).toEqual(one);
  });

  test('something else asked meanwhile is answered between two of its answers; a conversation that isn’t there has none', async () => {
    const r = reads(), path = file('a', many('A', 9000)), order: string[] = [];
    await r.answer('t1', { ask: 'open', path, ...who });
    const asked = (what: string, m: Parameters<ChatReads['answer']>[1]) => r.answer('t1', m).then(() => { order.push(what); });
    await Promise.all([asked('found', { ask: 'find', window: 1, search: search('s1', 'to a') }), asked('older', { ask: 'older', before: 'p-A8960' }), asked('found', { ask: 'find', window: 1, search: search('s1', 'to a') })]);
    expect(order).toEqual(['found', 'older', 'found']);
    await expect(r.answer('t2', { ask: 'find', window: 1, search: search('s1', 'to') })).rejects.toThrow('No conversation');
  });
});

test('a window that comes back to one of them has the last turns alone while there is something between that nobody read', async () => {
  const r = reads();
  await r.answer('t1', { ask: 'open', path: file('a', many('A', 90)), ...who });
  await r.answer('t1', { ask: 'around', turn: 'p-A10' });
  expect(texts(await r.answer('t1', { ask: 'last', from: 'p-A10' }))).toEqual(named('A', 50, 89));
  expect(texts(await r.answer('t1', { ask: 'newer', after: 'p-A19' }))).toEqual(named('A', 20, 39));
  await r.answer('t1', { ask: 'newer', after: 'p-A39' });
  expect(texts(await r.answer('t1', { ask: 'last', from: 'p-A10' }))).toEqual(named('A', 10, 89));
});
