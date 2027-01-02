import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ChatModel } from '@shared/chat/model';
import { applied } from '@shared/chat/patch';
import type { ChatItem, ChatPage, ChatPatch, ChatTurn } from '@shared/chat/types';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { ChatFile } from './file';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-far-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const SAMPLES = 'tests/fixtures/chat';
const samples = readdirSync(SAMPLES).filter((f) => f.endsWith('.jsonl'));
const who = { root: '/Users/me/shop', home: '/Users/me' };
const open = (file: string, limits?: ConstructorParameters<typeof ChatFile>[0]['limits']) => new ChatFile({ file, ...who, ...(limits ? { limits } : {}) });
/** The conversation read all at once, each line at its place in the file. */
const atOnce = (file: string): ChatTurn[] => {
  const m = new ChatModel(who);
  let pos = 0;
  for (const line of readFileSync(file, 'utf8').split('\n')) { if (line) m.push(JSON.parse(line), pos); pos += Buffer.byteLength(line) + 1; }
  return structuredClone(m.turns) as ChatTurn[];
};
/** A notice says by itself what the row it is about doesn't, when that is on another page. */
const alone = (turns: readonly ChatTurn[]) => turns.map((t) => ({ ...t, items: t.items.map((i) => (i.k === 'note' && i.note.t === 'background' ? { ...i, note: { ...i.note, call: null, text: i.note.agent ? null : i.note.text } } : i)) }));
const START = Date.parse('2026-11-25T10:00:00.000Z');
const time = (s: number) => new Date(START + s * 1000).toISOString();
const line = (o: object) => `${JSON.stringify(o)}\n`;
const asks = (uuid: string, text: string, s: number, parentUuid?: string | null) => line({ type: 'user', uuid, ...(parentUuid === undefined ? {} : { parentUuid }), timestamp: time(s), origin: { kind: 'human' }, message: { role: 'user', content: text } });
const says = (uuid: string, text: string, s: number) => line({ type: 'assistant', uuid, timestamp: time(s), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const calls = (id: string, name: string, input: object, s: number) => line({ type: 'assistant', uuid: `u${id}`, timestamp: time(s), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${id}`, name, input }] } });
const gave = (id: string, content: string, toolUseResult: object, s: number) => line({ type: 'user', uuid: `r${id}`, timestamp: time(s), message: { role: 'user', content: [{ tool_use_id: `toolu_${id}`, type: 'tool_result', content }] }, toolUseResult });
const ends = (uuid: string, s: number, parentUuid?: string) => line({ type: 'system', subtype: 'turn_duration', uuid, ...(parentUuid ? { parentUuid } : {}), durationMs: 5000, timestamp: time(s) });
const notice = (uuid: string, task: string, s: number, words = 'Background command "x" completed (exit code 0)', more = '') => line({ type: 'user', uuid, timestamp: time(s), message: { role: 'user', content: `<task-notification>\n<task-id>${task}</task-id>\n${more}<status>completed</status>\n<summary>${words}</summary>\n</task-notification>` } });
/** Turns of a line each: `t1` asks "Turn 1", ten seconds after `t0`. */
const turns = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => { const n = from + i; return asks(`t${n}`, `Turn ${n}`, n * 10, `e${n - 1}`) + says(`a${n}`, `To ${n}.`, n * 10 + 1) + ends(`e${n}`, n * 10 + 2, `a${n}`); }).join('');
const texts = (page: { turns: ChatTurn[] } | null) => page?.turns.map((t) => t.prompt?.text);
const named = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `Turn ${from + i}`);
const rows = (page: { turns: ChatTurn[] } | null) => page?.turns.flatMap((t) => t.items) ?? [];
const grown = async (f: ChatFile, had: ChatTurn[]) => {
  for (let turns = had; ;) {
    const g = await f.grown();
    if ('again' in g) throw new Error('read again');
    turns = applied(turns, g.patches);
    if (!g.more) return turns;
  }
};
/** The page a turn is on, read if it has to be. */
const reach = async (f: ChatFile, turn: string, row: string | null, n: number): Promise<ChatPage | null> => {
  const there = await f.seek(turn, row, n);
  return there === null ? null : f.around(there, row, n);
};
/** From a page on, up to the first turn and to the last. */
const allFrom = async (f: ChatFile, page: ChatPage, n: number): Promise<ChatPage[]> => {
  const pages = [page];
  for (let first = page; first.older; pages.unshift(first)) first = (await f.before(first.turns[0]!.id, n))!;
  for (let last = page; ; pages.push(last)) { last = (await f.after(last.turns.at(-1)!.id, n))!; if (last.turns.length === 0) return pages; }
};

describe('a turn far from the end', () => {
  test.each(samples)('%s: any of them comes as it is in the conversation read at once, with nothing read between it and the end; then all the rest, both ways', async (name) => {
    const file = join(SAMPLES, name), whole = atOnce(file);
    for (const [n, chunk] of [[2, 97], [2, undefined], [6, 4096]] as const) {
      for (const [i, turn] of whole.entries()) {
        const f = open(file, chunk ? { chunk } : undefined), what = `turn ${i}, ${n} at a time, ${chunk} bytes`;
        await f.tail(1);
        const page = await reach(f, turn.id, null, n), at = whole.findIndex((t) => t.id === page?.turns[0]!.id), its = page!.turns.length;
        expect(page!.turns.map((t) => t.id), what).toContain(turn.id);
        expect(its, what).toBeLessThanOrEqual(n);
        expect(alone(page!.turns), what).toEqual(alone(whole.slice(at, at + its)));
        expect(page!.older, what).toBe(at > 0);
        const pages = await allFrom(f, page!, n);
        expect(alone(pages.flatMap((p) => p.turns)), what).toEqual(alone(whole));
      }
    }
  });

  test('comes with the ones around it, and nothing else is read into turns; asked for again it is there', async () => {
    const file = join(dir, 'big.jsonl'), prompts = bigTranscript(file, { turns: 300, bytes: 6e6 }), whole = atOnce(file);
    const f = open(file);
    await f.tail(40);
    const push = vi.spyOn(ChatModel.prototype, 'push');
    const page = await reach(f, whole[100]!.id, null, 20);
    expect(texts(page)).toEqual(prompts.slice(90, 110));
    expect(page).toEqual({ turns: whole.slice(90, 110), older: true });
    // A turn of them has some twenty lines.
    expect(push.mock.calls.filter(([l]) => (l as { type?: string } | undefined)?.type === 'assistant').length).toBeLessThan(20 * 25);
    push.mockRestore();
    const parse = vi.spyOn(JSON, 'parse');
    expect(await reach(f, whole[100]!.id, null, 20)).toEqual(page);
    expect(parse).not.toHaveBeenCalled();
    // Nor is what there is before the last page looked through for the next one.
    expect(texts(await reach(f, whole[200]!.id, null, 20))).toEqual(prompts.slice(190, 210));
    expect(parse.mock.calls.length).toBeLessThan(20 * 25);
    parse.mockRestore();
    expect(texts(await f.after(whole[109]!.id, 20))).toEqual(prompts.slice(110, 130));
    expect(texts(await f.before(whole[90]!.id, 20))).toEqual(prompts.slice(70, 90));
    expect(await reach(f, 'nobody', null, 20)).toBeNull();
  });

  test('up to the pages read before, whichever way: no turn twice, none missing', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const f = open(file);
    expect(texts(await f.tail(4))).toEqual(named(37, 40));
    expect(texts(await reach(f, 't20', null, 6))).toEqual(named(17, 22));
    // Nine turns between the two, five before the first.
    expect(texts(await reach(f, 't10', null, 4))).toEqual(named(8, 11));
    expect(texts(await f.after('t11', 20))).toEqual(named(12, 16));
    expect(texts(await f.before('t17', 20))).toEqual(named(12, 16));
    expect(texts(await f.after('t16', 4))).toEqual(named(17, 20));
    expect(texts(await f.before('t37', 3))).toEqual(named(34, 36));
    expect(texts(await f.after('t22', 20))).toEqual(named(23, 33));
    expect(texts(await f.after('t33', 20))).toEqual(named(34, 36));
    expect(texts(await f.after('t36', 20))).toEqual(named(37, 40));
    expect(await f.after('t40', 20)).toMatchObject({ turns: [] });
    expect(texts(await reach(f, 't2', null, 4))).toEqual(named(1, 3));
    expect((await reach(f, 't2', null, 4))!.older).toBe(false);
    expect(await f.before('t1', 5)).toEqual({ turns: [], older: false });
    // One that is there but not asked for by its page's edge: as many around it as there are.
    expect(texts(await reach(f, 't38', null, 4))).toEqual(named(37, 39));
  });

  test('a page goes no further than the one before it, from its end or from the middle', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const f = open(file); await f.tail(4);
    expect(texts(await reach(f, 't8', null, 4))).toEqual(named(6, 9));
    expect(texts(await reach(f, 't12', null, 6))).toEqual(named(10, 14));
    expect(texts(await f.before('t37', 40))).toEqual(named(15, 36));
  });

  test('a page of long turns has fewer of them', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const f = open(file, { chunk: 512, soft: 3000 }); await f.tail(4);
    await reach(f, 't10', null, 4);
    const next = await f.after('t11', 20), n = next!.turns.length;
    expect(texts(next)).toEqual(named(12, 11 + n));
    expect([n > 3, n < 12]).toEqual([true, true]);
  });

  test('the row of another turn is not looked for past the one it was said to be of', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const f = open(file); await f.tail(4);
    expect(texts(await reach(f, 't5', 'a30', 4))).toEqual(named(3, 6));
  });

  test('turns nobody has read, asked for by the ones next to them: a window may have kept those from another time', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const fresh = async (turn: string) => { const f = open(file); await f.tail(4); return [f, await f.seek(turn, null, 6)] as const; };
    const [a, first] = await fresh('t15'); expect(texts(await a.before(first!, 6))).toEqual(named(12, 14));
    const [b, last] = await fresh('t15'); expect(texts(await b.after(last!, 6))).toEqual(named(16, 17));
    // Not without being looked for.
    const f = open(file); await f.tail(4);
    expect([await f.before('t15', 6), await f.after('t15', 6), await f.around('t15', null, 6)]).toEqual([null, null, null]);
  });

  test('back on screen: the turns from one on only when all of them are there', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const f = open(file); await f.tail(4); await f.before('t37', 4);
    expect(texts(await f.since('t34'))).toEqual(named(34, 40));
    await reach(f, 't20', null, 6);
    expect(await f.since('t20')).toBeNull();
    expect(texts(await f.since('t34'))).toEqual(named(34, 40));
    await f.after('t22', 20);
    expect(texts(await f.since('t20'))).toEqual(named(20, 40));
  });
});

describe('what the turns between it and the end say of it', () => {
  const begun = asks('t1', 'Turn 1', 10, null) + calls('b', 'Bash', { command: 'npm run watch', run_in_background: true }, 11) + gave('b', 'Command running in background with ID: b1', { stdout: '', stderr: '', backgroundTaskId: 'b1' }, 12)
    + calls('s', 'Bash', { command: 'npm start', run_in_background: true }, 13) + gave('s', 'Command running in background with ID: b2', { stdout: '', stderr: '', backgroundTaskId: 'b2' }, 14)
    + calls('g', 'Agent', { description: 'Look around', prompt: 'x' }, 15) + gave('g', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'a1' }, 16)
    + calls('w', 'Bash', { command: 'npm run dev', run_in_background: true }, 17) + gave('w', 'Command running in background with ID: b3', { stdout: '', stderr: '', backgroundTaskId: 'b3' }, 18) + ends('e1', 19);
  const how = (items: readonly ChatItem[]) => items.map((i) => (i.k === 'tool' && i.what.t === 'run' ? `${i.what.command} ${i.status}` : i.k === 'agent' ? `${i.what} ${i.status} ${i.report}` : i.k));

  test('what it began in the background is over once a later turn says so, and goes on when none does', async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(file, begun + turns(2, 9) + notice('n1', 'b1', 100, 'Background command "x" failed with exit code 3') + turns(11, 14)
      + asks('t15', 'Stop it', 150) + calls('k', 'TaskStop', { task_id: 'b2' }, 151) + gave('k', '{"message":"Successfully stopped task: b2 (npm start)","task_id":"b2"}', { message: 'Successfully stopped task: b2 (npm start)', task_id: 'b2', command: 'npm start' }, 152) + ends('e15', 153)
      + notice('n2', 'a1', 160, 'Agent "Look around" completed', '<tool-use-id>toolu_g</tool-use-id>\n') .replace('</task-notification>', '<result>Three doors.</result>\\n</task-notification>') + turns(17, 40));
    const whole = atOnce(file), f = open(file);
    await f.tail(4);
    const page = await reach(f, 't1', null, 4);
    expect(how(whole[0]!.items)).toEqual(['npm run watch error', 'npm start stopped', 'Look around ok Three doors.', 'npm run dev running']);
    expect(how(rows(page).slice(0, 4))).toEqual(how(whole[0]!.items));
    // And once those are read as well, it is as it was.
    const all = await allFrom(f, page!, 7);
    expect(how(all[0]!.turns[0]!.items)).toEqual(how(whole[0]!.items));
    expect(how((await grown(f, page!.turns))[0]!.items)).toEqual(how(whole[0]!.items));
  });

  test('of two ends the first one said is the one that counts, whichever was read first', async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(file, begun + turns(2, 9) + notice('n1', 'b1', 100, 'Background command "x" failed with exit code 3') + turns(11, 14) + notice('n2', 'b1', 150) + turns(16, 18));
    const whole = atOnce(file), f = open(file);
    let page = await f.tail(4);
    while (page.older) page = (await f.before(page.turns[0]!.id, 4))!;
    expect(how(whole[0]!.items)[0]).toBe('npm run watch error');
    expect(how(page.turns[0]!.items)[0]).toBe('npm run watch error');
  });

  test('what goes on in it ends now, with the turn at work', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, begun + turns(2, 40));
    const f = open(file); await f.tail(4);
    const page = await reach(f, 't1', null, 4);
    expect(how(rows(page))[0]).toBe('npm run watch running');
    appendFileSync(file, notice('n1', 'b1', 500));
    expect(how((await grown(f, page!.turns))[0]!.items)[0]).toBe('npm run watch ok');
  });

  test('the person went back to a prompt before it, from one after it', async () => {
    const file = join(dir, 't.jsonl');
    // From turn 20 back to turn 8: 9 to 19 are out. From 30 to the last but one.
    writeFileSync(file, turns(1, 19) + turns(20, 29).replace('"parentUuid":"e19"', '"parentUuid":"e8"') + turns(30, 40).replace('"parentUuid":"e29"', '"parentUuid":"e28"'));
    const whole = atOnce(file), left = (ts: readonly ChatTurn[]) => ts.filter((t) => t.left).map((t) => t.id);
    expect(left(whole)).toEqual([...Array.from({ length: 11 }, (_, i) => `t${9 + i}`), 't29']);
    const f = open(file); await f.tail(4);
    const page = await reach(f, 't10', null, 6);
    expect(texts(page)).toEqual(named(7, 12));
    expect(left(page!.turns)).toEqual(['t9', 't10', 't11', 't12']);
    expect(left((await reach(f, 't29', null, 4))!.turns)).toEqual(['t29']);
    expect(alone((await allFrom(f, page!, 6)).flatMap((p) => p.turns))).toEqual(alone(whole));
  });

  test('from far after it: the prompt it went back to goes on from words of Claude\'s, a hundred lines before', async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(file, turns(1, 60).replace('"parentUuid":"e49"', '"parentUuid":"a12"') + turns(61, 70));
    const f = open(file); await f.tail(4);
    const page = await reach(f, 't14', null, 6);
    expect(page!.turns.map((t) => [t.id, t.left])).toEqual([11, 12, 13, 14, 15, 16].map((n) => [`t${n}`, n > 12 ? true : undefined]));
    expect((await reach(f, 't50', null, 4))!.turns.map((t) => t.left)).toEqual([true, true, undefined, undefined]);
  });

  test('back to one before it, just now', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const f = open(file); await f.tail(4);
    const page = await reach(f, 't10', null, 6);
    appendFileSync(file, asks('n', 'Again', 500, 'e7'));
    expect((await grown(f, page!.turns)).map((t) => t.left)).toEqual([undefined, true, true, true, true, true, undefined]);
    // Nor are the ones between, read afterwards.
    expect((await f.after('t12', 3))!.turns.map((t) => t.left)).toEqual([true, true, true]);
  });

  test('a file that changed while a command ran is of the turn at work then, read or not', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, turns(1, 40));
    const f = open(file); await f.tail(4);
    const files = (ts: readonly ChatTurn[]) => ts.flatMap((t) => (t.did ? [`${t.id} ${t.did.files.map((x) => x.path.split('/').at(-1)).join()}`] : []));
    const page = await reach(f, 't10', null, 6), saw = (name: string, s: number) => ({ path: `/Users/me/shop/${name}.ts`, at: START + s * 1000 });
    const g = await f.grown([saw('ten', 101), saw('twenty', 201), saw('five', 51)]);
    expect('patches' in g && files(applied(page!.turns, g.patches))).toEqual(['t10 ten.ts']);
    expect(files((await f.after('t12', 20))!.turns)).toEqual(['t20 twenty.ts']);
    expect(files((await f.before('t7', 20))!.turns)).toEqual(['t5 five.ts']);
  });

  test('what an agent did once a later turn had written to it again is of that one', async () => {
    const file = join(dir, 't.jsonl');
    const edits = (id: string, path: string, s: number) => calls(id, 'Edit', { file_path: `/Users/me/shop/${path}` }, s) + gave(id, 'ok', { structuredPatch: [{ lines: ['+x'] }] }, s);
    writeFileSync(file, begun + turns(2, 9) + asks('t10', 'Turn 10', 100, 'e9') + calls('m', 'SendMessage', { to: 'a1', message: 'And?' }, 101) + gave('m', 'ok', { success: true, resumedAgentId: 'a1' }, 102) + ends('e10', 103) + turns(11, 40));
    mkdirSync(join(dir, 't', 'subagents'), { recursive: true });
    writeFileSync(join(dir, 't', 'subagents', 'agent-a1.jsonl'), edits('x', 'before.ts', 20) + edits('y', 'after.ts', 110));
    const files = (ts: readonly ChatTurn[]) => ts.flatMap((t) => (t.did ? [`${t.id} ${t.did.files.map((x) => x.path.split('/').at(-1)).join()}`] : []));
    const f = open(file); await f.tail(4);
    const page = await reach(f, 't1', null, 4);
    expect(files(await grown(f, page!.turns))).toEqual(['t1 before.ts']);
    const ten = await reach(f, 't10', null, 4);
    expect(files(await grown(f, ten!.turns))).toEqual(['t10 after.ts']);
  });
});

describe('where the turns of a conversation begin', () => {
  const at = (text: string, uuid: string) => Buffer.from(text).lastIndexOf('\n', Buffer.from(text).indexOf(`"uuid":"${uuid}"`)) + 1;
  const outline = async (text: string, last: number, limits?: Parameters<typeof open>[1], turn: string | null = null) => {
    const file = join(dir, 'o.jsonl'); writeFileSync(file, text);
    const f = open(file, limits); await f.tail(last);
    return f.outline(turn);
  };

  test('all of them, those of the last page and those before it, each where its line is', async () => {
    const text = turns(1, 30), ids = Array.from({ length: 30 }, (_, i) => `t${i + 1}`);
    for (const last of [1, 4, 40]) {
      const { turns: all, from, end } = await outline(text, last);
      expect(all).toEqual(ids.map((id) => ({ id, pos: at(text, id), gone: false, left: false })));
      expect([from, end]).toEqual([null, Buffer.byteLength(text)]);
    }
    // And where one of them does: on the last page, before it, nowhere.
    for (const [id, pos] of [['t29', at(text, 't29')], ['t3', at(text, 't3')], ['nobody', null]] as const) expect((await outline(text, 4, undefined, id)).from).toBe(pos);
  });

  test('one the last page has only the end of is there once', async () => {
    const step = (i: number) => calls(`${i}`, 'Bash', { command: `run ${i}` }, 100 + i) + gave(`${i}`, 'x'.repeat(200), { stdout: 'x'.repeat(200), stderr: '' }, 100 + i);
    const text = turns(1, 3) + asks('long', 'Go', 60, 'e3') + Array.from({ length: 60 }, (_, i) => step(i)).join('') + ends('e9', 300);
    const file = join(dir, 'o.jsonl'); writeFileSync(file, text);
    const f = open(file, { chunk: 512, hard: 6000 }), page = await f.tail(20);
    expect(page.turns.map((t) => [t.of ?? t.id, t.part])).toEqual([['long', 'last']]);
    expect((await f.outline(null)).turns).toEqual(['t1', 't2', 't3', 'long'].map((id) => ({ id, pos: at(text, id), gone: false, left: false })));
  });

  test('a prompt that went back to the field before anything came of it is nowhere on the page: on the last one, and before it', async () => {
    const text = turns(1, 5) + asks('back', 'Not this', 60, 'e5') + asks('again', 'Nor this', 61, 'e5') + says('b1', 'Hm.', 62) + asks('t6', 'Turn 6', 63, 'e5') + says('a6', 'To 6.', 64) + ends('e6', 65) + turns(7, 12) + asks('now', 'Just sent', 130, 'e12');
    for (const last of [1, 40]) {
      const { turns: all } = await outline(text, last);
      expect(all.filter((t) => t.gone).map((t) => t.id), `${last} at the end`).toEqual(['back']);
      // The person went on from before both, whatever came of them.
      expect(all.filter((t) => t.left).map((t) => t.id), `${last} at the end`).toEqual(['back', 'again']);
      expect(all.map((t) => t.id)).toEqual(['t1', 't2', 't3', 't4', 't5', 'back', 'again', 't6', 't7', 't8', 't9', 't10', 't11', 't12', 'now']);
    }
  });
});

describe('a turn too long to be read at once', () => {
  const N = 60, step = (i: number) => calls(`${i}`, 'Bash', { command: `run ${i}` }, 100 + i) + calls(`r${i}`, 'Read', { file_path: `/Users/me/shop/f${i}.ts` }, 100 + i)
    + gave(`${i}`, `out ${i} ${'x'.repeat(200)}`, { stdout: `out ${i} ${'x'.repeat(200)}`, stderr: '' }, 100 + i) + gave(`r${i}`, 'x', { file: { filePath: `/Users/me/shop/f${i}.ts`, content: 'x', numLines: 1, startLine: 1, totalLines: 1 } }, 100 + i);
  const long = turns(1, 5) + asks('long', 'Go', 60, 'e5') + Array.from({ length: N }, (_, i) => step(i)).join('') + ends('e6', 200) + turns(21, 60);
  const ids = (page: ChatPage | null) => rows(page).filter((i) => i.k === 'tool').map((i) => i.id);
  const every = Array.from({ length: N }, (_, i) => [`toolu_${i}`, `toolu_r${i}`]).flat();

  test('any row of it is reached with those around it, each with what it gave; then the others, both ways', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, long);
    for (const hard of [6000, 6300, 6600, 6900]) for (const row of [0, 17, 31, 59]) {
      const f = open(file, { chunk: 512, hard }), what = `row ${row}, ${hard} bytes`;
      await f.tail(3);
      const page = await reach(f, 'long', `toolu_${row}`, 10);
      expect(ids(page), what).toContain(`toolu_${row}`);
      expect(rows(page).filter((i) => 'status' in i && i.status !== 'ok'), what).toEqual([]);
      const pages = await allFrom(f, page!, 10), all = pages.flatMap((p) => p.turns);
      expect(pages.flatMap(ids), what).toEqual(every);
      expect(rows({ turns: all }).filter((i) => 'status' in i && i.status !== 'ok'), what).toEqual([]);
      const parts = all.filter((t) => t.prompt?.text === 'Go');
      expect(parts.map((t) => t.part), what).toEqual(['first', ...parts.slice(2).map(() => 'middle'), 'last']);
      expect(new Set(parts.map((t) => t.of ?? t.id)), what).toEqual(new Set(['long']));
      expect(parts.map((t) => t.end?.how), what).toEqual([...parts.slice(1).map(() => undefined), 'done']);
      expect(all.map((t) => t.prompt?.text).filter((t) => t !== 'Go'), what).toEqual([...named(1, 5), ...named(21, 60)]);
      // Read by now, each is where its part is.
      for (const other of [5, 45]) expect(ids(await f.around('long', `toolu_${other}`, 1)), what).toContain(`toolu_${other}`);
    }
  });

  test('no more of it than a page may hold, half before the row and half after', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, long);
    const f = open(file, { chunk: 512, hard: 15_000 }); await f.tail(3);
    const its = ids(await reach(f, 'long', 'toolu_30', 10)).filter((i) => !i.startsWith('toolu_r')).map((i) => Number(i.slice(6))), half = 7500 / Buffer.byteLength(step(30));
    expect([30 - its[0]!, its.at(-1)! - 30].map((n) => Math.abs(n - half) <= 1.5)).toEqual([true, true]);
  });

  test('one of two, each what it answers', async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(file, turns(1, 5) + asks('long', 'Go', 60, 'e5') + Array.from({ length: 30 }, (_, i) => step(i)).join('') + ends('e6', 130)
      + asks('other', 'Go on', 129, 'e6') + Array.from({ length: 30 }, (_, i) => step(30 + i)).join('') + ends('e7', 200) + turns(21, 60));
    const f = open(file, { chunk: 512, hard: 6000 }); await f.tail(3);
    const of = async (turn: string, row: string) => { const t = (await reach(f, turn, row, 10))!.turns.find((x) => x.items.some((i) => i.id === row)); return [t?.of, t?.prompt?.text]; };
    expect(await of('other', 'toolu_45')).toEqual(['other', 'Go on']);
    expect(await of('long', 'toolu_15')).toEqual(['long', 'Go']);
  });

  test('come to from before it: it goes on after the page that has its beginning', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, long);
    const f = open(file, { chunk: 512, hard: 6000 }); await f.tail(3);
    await reach(f, 'long', 'toolu_10', 10);
    const parts: ChatTurn[] = [];
    for (let page = await reach(f, 't2', null, 4); page!.turns.length > 0; page = await f.after(page!.turns.at(-1)!.id, 10)) parts.push(...page!.turns.filter((t) => t.prompt?.text === 'Go'));
    expect(parts.map((t) => [t.part, t.end?.how])).toEqual([['first', undefined], ...parts.slice(2).map(() => ['middle', undefined]), ['last', 'done']]);
    expect(parts.flatMap((t) => t.items.map((i) => i.id))).toEqual(every);
  });

  test('a file that changed after the part that was read is of the one it goes on in', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, long);
    const f = open(file, { chunk: 512, hard: 6000 }); await f.tail(3);
    const page = await reach(f, 'long', 'toolu_10', 10);
    await f.grown([{ path: '/Users/me/shop/late.ts', at: START + 155_000 }]);
    const all = (await allFrom(f, page!, 10)).flatMap((p) => p.turns);
    expect(all.flatMap((t) => (t.did ? [[t.of, t.part, t.did.files.map((x) => x.path.split('/').at(-1))]] : []))).toEqual([['long', 'last', ['late.ts']]]);
  });

  test('a row that shares its line with others', async () => {
    const file = join(dir, 't.jsonl');
    const both = line({ type: 'assistant', uuid: 'both', timestamp: time(140), message: { role: 'assistant', content: [{ type: 'text', text: 'One.' }, { type: 'text', text: 'Two.' }] } });
    writeFileSync(file, long.replace(step(40), both + step(40)));
    const f = open(file, { chunk: 512, hard: 6000 }); await f.tail(3);
    expect(rows(await reach(f, 'long', 'both:1', 10)).map((i) => i.id)).toContain('both:1');
  });

  test('its beginning when no row is said, and a row that isn\'t drawn is as good as its turn', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, long);
    const f = open(file, { chunk: 512, hard: 6000 }); await f.tail(3);
    const page = await reach(f, 'long', null, 10);
    expect(page!.turns.at(-1)).toMatchObject({ id: 'long', part: 'first', prompt: { text: 'Go' } });
    const g = open(file, { chunk: 512, hard: 6000 }); await g.tail(3);
    const its = await reach(g, 'long', 'nothing-of-it', 10);
    expect(its!.turns.some((t) => t.id === 'long')).toBe(true);
    // Asked for again it is there: no page is read over it.
    const parse = vi.spyOn(JSON, 'parse');
    expect(await reach(g, 'long', 'nothing-of-it', 10)).toEqual(its);
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
    expect((await allFrom(g, its!, 10)).flatMap(ids)).toEqual(every);
  });

  test('a part known by the name another reading gave it', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, long);
    const a = open(file, { chunk: 512, hard: 6000 });
    let page = await a.tail(3);
    while (page.turns.at(-1)!.part !== 'last') page = (await a.before(page.turns[0]!.id, 3))!;
    const part = page.turns.at(-1)!;
    expect(part.of).toBe('long');
    const f = open(file, { chunk: 512, hard: 6900 }); await f.tail(3);
    const there = await f.seek(part.id, null, 5), now = await f.around(there!, null, 5);
    expect(now!.turns.some((t) => t.of === 'long' && t.items.some((i) => i.id === part.items[0]!.id))).toBe(true);
  });

  test('what it did, once, wherever it is read from', async () => {
    const file = join(dir, 't.jsonl');
    const edit = (i: number) => calls(`${i}`, 'Edit', { file_path: `/Users/me/shop/f${i}.ts` }, 100) + gave(`${i}`, 'ok', { structuredPatch: [{ lines: ['+x'] }], y: 'y'.repeat(200) }, 100);
    writeFileSync(file, turns(1, 5) + asks('long', 'Go', 60, 'e5') + Array.from({ length: N }, (_, i) => edit(i)).join('') + ends('e6', 200) + turns(21, 60));
    const f = open(file, { chunk: 512, hard: 5000 }); await f.tail(3);
    const page = await reach(f, 'long', 'toolu_30', 10);
    const pages: ChatPatch[] = [], all = (await allFrom(f, page!, 10)).flatMap((p) => p.turns);
    for (let more = true; more;) { const g = await f.grown(); if ('again' in g) throw new Error('read again'); pages.push(...g.patches); more = g.more === true; }
    expect(applied(all, pages).filter((t) => t.did).map((t) => [t.of ?? t.id, t.did!.files.length])).toEqual([['long', N]]);
  });
});
