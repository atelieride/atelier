import { appendFileSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ChatModel } from '@shared/chat/model';
import { applied } from '@shared/chat/patch';
import type { ChatPage, ChatTurn } from '@shared/chat/types';
import { bigTranscript } from '../../../tests/support/big-transcript';
import { ChatFile } from './file';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'chat-file-')); });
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
/** Page after page, up to the first one. */
const allPages = async (f: ChatFile, turns: number) => {
  const pages: ChatPage[] = [await f.tail(turns)];
  while (pages[0]!.older) {
    const page = await f.before(pages[0]!.turns[0]!.id, turns);
    if (!page) throw new Error('no page');
    pages.unshift(page);
  }
  return pages;
};
/** A notice says by itself what the row it is about doesn't, when that is on another page. */
const alone = (turns: ChatTurn[]) => turns.map((t) => ({ ...t, items: t.items.map((i) => (i.k === 'note' && i.note.t === 'background' ? { ...i, note: { ...i.note, call: null, text: i.note.agent ? null : i.note.text } } : i)) }));
const line = (o: object) => `${JSON.stringify(o)}\n`;
const prompt = (uuid: string, text: string, parentUuid: string | null = null) => line({ type: 'user', uuid, parentUuid, timestamp: '2026-11-25T10:00:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: text } });
const use = (id: string, uuid: string, name: string, input: object) => line({ type: 'assistant', uuid, timestamp: '2026-11-25T10:00:06.000Z', message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id: string, uuid: string, content: unknown, toolUseResult: unknown) => line({ type: 'user', uuid, timestamp: '2026-11-25T10:00:07.000Z', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content }] }, toolUseResult });
const says = (uuid: string, text: string, parentUuid: string | null = null) => line({ type: 'assistant', uuid, parentUuid, timestamp: '2026-11-25T10:00:05.000Z', message: { role: 'assistant', content: [{ type: 'text', text }] } });
const over = (uuid: string) => line({ type: 'system', subtype: 'turn_duration', uuid, durationMs: 5000, timestamp: '2026-11-25T10:00:05.000Z' });
const talk = (...turns: string[]) => turns.map((t, i) => prompt(`p${i + 1}`, t, i ? `e${i}` : null) + says(`a${i + 1}`, `To ${t}.`, `p${i + 1}`) + over(`e${i + 1}`)).join('');
const texts = (page: { turns: ChatTurn[] } | null) => page?.turns.map((t) => t.prompt?.text);

describe('a transcript read from its end', () => {
  test.each(samples)('%s: its pages put together are the conversation read at once, however small what is read at a time', async (name) => {
    const file = join(SAMPLES, name), whole = atOnce(file);
    for (const chunk of [97, 4096, undefined]) for (const turns of [1, 2, 50]) {
      const pages = await allPages(open(file, chunk ? { chunk } : undefined), turns);
      const what = `${chunk} bytes, ${turns} turns`;
      if (turns === 50) { expect(pages, what).toHaveLength(1); expect(pages[0]!.turns, what).toEqual(whole); continue; }
      expect(alone(pages.flatMap((p) => p.turns)), what).toEqual(alone(whole));
      if (turns === 1 && whole.filter((t) => t.prompt).length > 1) expect(pages.length, what).toBeGreaterThan(1);
    }
  });

  test('the last turns of a long one, and the ones before them: each page starts with a prompt, none comes twice', async () => {
    const file = join(dir, 'big.jsonl'), prompts = bigTranscript(file, { turns: 300, bytes: 6e6 });
    const f = open(file);
    const last = await f.tail(40);
    expect(texts(last)).toEqual(prompts.slice(-40));
    expect(last.older).toBe(true);
    const before = await f.before(last.turns[0]!.id, 20);
    expect(texts(before)).toEqual(prompts.slice(-60, -40));
    expect(before!.turns).toEqual(atOnce(file).slice(-60, -40));
    // Asked again, by another window: the same one.
    expect(await f.before(last.turns[0]!.id, 20)).toEqual(before);
    expect(await f.before('nobody', 20)).toBeNull();
  });

  test('asked again once it has grown: as many turns as asked, and the ones before them from what was read', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, talk('One', 'Two', 'Three'));
    const f = open(file);
    expect(texts(await f.tail(2))).toEqual(['Two', 'Three']);
    appendFileSync(file, talk('Four', 'Five', 'Six').replaceAll(/"([pae])(\d)"/g, '"$1$2x"'));
    await f.grown();
    const now = await f.tail(2);
    expect([texts(now), now.older]).toEqual([['Five', 'Six'], true]);
    const before = await f.before(now.turns[0]!.id, 2);
    expect([texts(before), before!.older]).toEqual([['Three', 'Four'], true]);
    const more = await f.before(before!.turns[0]!.id, 2), first = await f.before(more!.turns[0]!.id, 2);
    expect([texts(more), more!.older, texts(first), first!.older]).toEqual([['Two'], true, ['One'], false]);
    // A window that has them all still finds where its own begin.
    expect(await f.before('p2', 2)).toEqual(first);
  });

  test('nothing older is promised when what comes before is no turn', async () => {
    const file = join(dir, 't.jsonl');
    const settings = line({ type: 'mode', mode: 'normal' }) + line({ type: 'permission-mode', permissionMode: 'default' });
    writeFileSync(file, settings + talk('One', 'Two'));
    expect(await open(file).tail(2)).toMatchObject({ older: false, turns: [{ prompt: { text: 'One' } }, { prompt: { text: 'Two' } }] });
    expect((await open(file).tail(1)).older).toBe(true);
    writeFileSync(file, settings);
    expect(await open(file).tail(5)).toEqual({ turns: [], older: false });
    writeFileSync(file, '');
    expect(await open(file).tail(5)).toEqual({ turns: [], older: false });
  });

  test('a turn too long to read at once comes in parts, none of its rows missing or twice', async () => {
    const file = join(dir, 't.jsonl');
    const steps = Array.from({ length: 60 }, (_, i) => says(`s${i}`, `Step ${i} ${'x'.repeat(400)}`, i ? `s${i - 1}` : 'p1') + line({ type: 'call-started', toolUseId: `toolu_x${i}` })).join('');
    writeFileSync(file, `${prompt('p0', 'Before')}${says('b0', 'Yes.')}${prompt('p1', 'Go')}${steps}${over('e1')}`);
    const pages = await allPages(open(file, { chunk: 512, hard: 8000 }), 5);
    expect(pages.length).toBeGreaterThan(3);
    const turns = pages.flatMap((p) => p.turns);
    expect(turns.map((t) => [t.prompt?.text, t.part, t.end?.how])).toEqual([['Before', undefined, 'done'], ['Go', 'first', undefined], ...Array.from({ length: turns.length - 3 }, () => ['Go', 'middle', undefined]), ['Go', 'last', 'done']]);
    expect(turns.slice(1).flatMap((t) => t.items.map((i) => i.id))).toEqual(Array.from({ length: 60 }, (_, i) => `s${i}`));
    expect(new Set(turns.map((t) => t.id)).size).toBe(turns.length);
    expect(new Set(turns.slice(1).map((t) => t.at)).size).toBe(1);
    // What the file ends with is a turn cut short, and the ones before it are whole: they come first, by themselves.
    writeFileSync(file, `${prompt('p1', 'Go')}${steps}${over('e1')}${talk('One', 'Two').replaceAll('"p', '"q')}`);
    expect(texts(await open(file, { chunk: 512, hard: 8000 }).tail(5))).toEqual(['One', 'Two']);
  });

  test('a call and its result on two parts of a turn: one row, with all it gave', async () => {
    const file = join(dir, 't.jsonl'), out = (i: number) => `out ${i} ${'y'.repeat(300)}`;
    const call = (i: number) => use(`toolu_${i}`, `u${i}`, 'Bash', { command: `run ${i}` }), ran = (i: number) => result(`toolu_${i}`, `r${i}`, out(i), { stdout: out(i), stderr: '' });
    // Two at a time: a part can begin with the second.
    writeFileSync(file, `${prompt('p1', 'Go')}${Array.from({ length: 15 }, (_, i) => call(2 * i) + call(2 * i + 1) + ran(2 * i) + ran(2 * i + 1)).join('')}${over('e1')}`);
    for (const hard of [3000, 3300, 3600, 3900]) {
      const f = open(file, { chunk: 512, hard });
      const turns = (await allPages(f, 5)).flatMap((p) => p.turns);
      expect(turns.length).toBeGreaterThan(3);
      expect(turns.flatMap((t) => t.items).map((i) => (i.k === 'tool' && i.what.t === 'run' ? [i.id, i.status, i.what.out?.text] : i))).toEqual(Array.from({ length: 30 }, (_, i) => [`toolu_${i}`, 'ok', out(i)]));
      for (let i = 0; i < 30; i++) expect(await f.whole(`toolu_${i}`)).toMatchObject({ status: 'ok', what: { out: { text: out(i) } } });
    }
  });

  test('a prompt typed while Claude worked on another, each too long for a page: the parts of each say which they are of', async () => {
    const file = join(dir, 't.jsonl');
    const at = (s: number) => new Date(Date.parse('2026-11-25T10:00:00.000Z') + s * 1000).toISOString();
    const step = (name: string, i: number, s: number) => line({ type: 'assistant', uuid: `${name}${i}`, timestamp: at(s), message: { role: 'assistant', content: [{ type: 'text', text: `${name} ${i} ${'x'.repeat(400)}` }] } });
    writeFileSync(file, `${prompt('p1', 'Go')}${Array.from({ length: 30 }, (_, i) => step('a', i, 10 + i)).join('')}${line({ type: 'attachment', uuid: 'q1', timestamp: at(12), attachment: { type: 'queued_command', prompt: 'And then', commandMode: 'prompt', origin: { kind: 'human' } } })}`
      + `${Array.from({ length: 30 }, (_, i) => step('b', i, 50 + i)).join('')}${line({ type: 'system', subtype: 'turn_duration', uuid: 'e1', durationMs: 100_000, timestamp: at(100) })}`);
    const pages = await allPages(open(file, { chunk: 512, hard: 5000 }), 5), turns = pages.flatMap((p) => p.turns);
    const parts = turns.map((t) => `${t.prompt?.text} ${t.part} ${t.end?.how ?? '-'}`);
    expect([...new Set(parts)]).toEqual(['Go first -', 'Go middle -', 'Go last next', 'And then first -', 'And then middle -', 'And then last done']);
    expect(turns.flatMap((t) => t.items.map((i) => i.id))).toEqual([...Array.from({ length: 30 }, (_, i) => `a${i}`), ...Array.from({ length: 30 }, (_, i) => `b${i}`)]);
    // Typed at 12 s, taken up at 50.
    expect(turns.at(-1)).toMatchObject({ at: Date.parse(at(12)), end: { ms: 50_000 } });
  });

  test('what a part answers is found however its line is written', async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(file, line({ parentUuid: null, cwd: `/Users/me/${'deep/'.repeat(120)}`, type: 'user', uuid: 'p1', timestamp: '2026-11-25T10:00:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: 'Go' } })
      + Array.from({ length: 30 }, (_, i) => says(`s${i}`, `Step ${i} ${'x'.repeat(400)}`)).join('') + over('e1'));
    expect((await open(file, { chunk: 512, hard: 5000 }).tail(5)).turns).toMatchObject([{ prompt: { text: 'Go' }, part: 'last' }]);
  });

  test('few turns when each is long: a page stops at a prompt once it has read enough', async () => {
    const file = join(dir, 'big.jsonl'); bigTranscript(file, { turns: 30, bytes: 3e6 });
    const page = await open(file, { soft: 250_000 }).tail(30);
    expect(page.turns.length).toBeGreaterThan(1);
    expect(page.turns.length).toBeLessThan(8);
    expect(page.older).toBe(true);
  });

  test('a character across two reads, a line longer than one, blank and broken lines', async () => {
    const file = join(dir, 't.jsonl'), long = '☕ caffè 🧁 '.repeat(300);
    writeFileSync(file, `${prompt('p1', 'Uno')}\n{"type":"user","mess\n${says('a1', long)}${over('e1')}${prompt('p2', 'Due ☕')}`);
    for (const chunk of [3, 5, 7, 64]) {
      const page = await open(file, { chunk }).tail(9);
      expect(page.turns.map((t) => [t.prompt?.text, t.items.map((i) => (i.k === 'text' ? i.md : ''))])).toEqual([['Uno', [long]], ['Due ☕', []]]);
    }
  });

  test('never through a link', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, talk('One')); symlinkSync(file, join(dir, 'link.jsonl'));
    await expect(open(join(dir, 'link.jsonl')).tail(1)).rejects.toMatchObject({ code: 'ELOOP' });
    await expect(open(join(dir, 'none.jsonl')).tail(1)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('what a page says of things begun before it', () => {
  const task = (n: number, name: string, input: object, r: object) => use(`toolu_t${n}`, `t${n}`, name, input) + result(`toolu_t${n}`, `r${n}`, 'ok', r);
  const agent = 'a146f79db008a2653';
  const three = prompt('p1', 'Plan it') + ['A', 'B', 'C'].map((subject, i) => task(i + 1, 'TaskCreate', { subject }, { task: { id: String(i + 1), subject } })).join('')
    + use('toolu_a', 'ta', 'Agent', { description: 'Build it', prompt: 'x' }) + result('toolu_a', 'ra', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: agent }) + over('e1')
    + prompt('p2', 'Start', 'e1') + task(4, 'TaskUpdate', { taskId: '1', status: 'completed' }, { success: true }) + over('e2')
    + prompt('p3', 'Go on', 'e2') + task(5, 'TaskUpdate', { taskId: '2', status: 'in_progress' }, { success: true }) + use('toolu_m', 'tm', 'SendMessage', { to: agent, message: 'And?' });
  const told = (turns: readonly { items: readonly ChatTurn['items'][number][] }[]) => turns.flatMap((t) => t.items).flatMap((i) => (i.k === 'todos' ? i.items.map((x) => `${x.text} ${x.status}`) : i.k === 'tool' && i.what.t === 'message' ? [`to ${i.what.to}`] : []));

  test('the tasks of its list and the agents it writes to have their names, on every page', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, three);
    const f = open(file);
    const last = await f.tail(1), before = await f.before('p3', 1);
    expect(told(last.turns)).toEqual(['B in_progress', 'C pending', 'to Build it']);
    // Done in this very turn: it is there to be seen.
    expect(told(before!.turns)).toEqual(['A completed', 'B pending', 'C pending']);
  });

  test('with much before it the page comes first, and the names a moment later', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, three);
    const f = open(file, { names: 10 });
    expect(told((await f.tail(1)).turns)).toEqual(['Task #2 in_progress', `to ${agent}`]);
    const grown = await f.grown();
    expect('patches' in grown && told(grown.patches)).toEqual(['B in_progress', 'C pending', 'to Build it']);
    expect(await f.grown()).toEqual({ patches: [] });
  });

  test('one named only once the page has grown', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, three.slice(0, three.indexOf(prompt('p3', 'Go on', 'e2'))) + prompt('p4', 'And now', 'e2'));
    const f = open(file);
    expect(told((await f.tail(1)).turns)).toEqual([]);
    appendFileSync(file, task(6, 'TaskUpdate', { taskId: '3', status: 'completed' }, { success: true }));
    const grown = await f.grown();
    expect('patches' in grown && told(grown.patches)).toEqual(['B pending', 'C completed']);
  });
});

describe('a transcript that grows', () => {
  test.each(samples)('%s: what is added, however it is cut, changes the turns into the conversation read at once', async (name) => {
    const bytes = readFileSync(join(SAMPLES, name)), file = join(dir, name);
    for (const [step, chunk] of [[331, 100], [5003, 700], [5003, undefined]] as const) {
      writeFileSync(file, bytes.subarray(0, step));
      const f = open(file, chunk ? { chunk } : undefined);
      let { turns } = await f.tail(50);
      for (let at = step; at < bytes.length; at += step) {
        appendFileSync(file, bytes.subarray(at, at + step));
        const grown = await f.grown();
        if ('again' in grown) throw new Error('read again');
        turns = applied(turns, grown.patches);
      }
      expect(turns, `${step} bytes at a time, ${chunk ?? 'many'} read`).toEqual(atOnce(file));
      expect(await f.grown()).toEqual({ patches: [] });
    }
  });

  test('a line still being written waits for its end, and comes once', async () => {
    const file = join(dir, 't.jsonl'), next = prompt('p2', 'Two ☕', 'e1');
    writeFileSync(file, talk('One') + next.slice(0, 60));
    const f = open(file);
    expect(texts(await f.tail(9))).toEqual(['One']);
    expect(await f.grown()).toEqual({ patches: [] });
    appendFileSync(file, next.slice(60));
    const grown = await f.grown();
    expect('patches' in grown && grown.patches.map((p) => p.turn.prompt?.text)).toEqual(['Two ☕']);
    expect(await f.grown()).toEqual({ patches: [] });
  });

  test('what changes on an older page comes with the rest: only a turn that is new says so', async () => {
    const lines = readFileSync(join(SAMPLES, 'agent.jsonl'), 'utf8').split('\n').filter(Boolean);
    const told = lines.findIndex((l) => l.includes('<task-notification>') && l.includes('"type":"user"'));
    const file = join(dir, 't.jsonl');
    writeFileSync(file, `${lines.slice(0, told).join('\n')}\n${prompt('px', 'Meanwhile')}${says('ax', 'Yes.')}`);
    const f = open(file);
    const page = await f.tail(1);
    expect(texts(page)).toEqual(['Meanwhile']);
    const older = await f.before(page.turns[0]!.id, 1);
    expect(older!.turns[0]!.items).toMatchObject([{ k: 'text' }, { k: 'agent', status: 'running' }, { k: 'text' }]);
    // Asked again by another window: read once, and what changes in it is told once.
    expect(await f.before(page.turns[0]!.id, 1)).toEqual(older);
    const had = structuredClone([page, older]);
    appendFileSync(file, `${lines[told]}\n`);
    const grown = await f.grown();
    if ('again' in grown) throw new Error('read again');
    expect(grown.patches.map((p) => [p.turn.id === older!.turns[0]!.id, p.turn.prompt?.text, p.begins])).toEqual([[true, older!.turns[0]!.prompt!.text, undefined], [false, 'Meanwhile', undefined], [false, undefined, true]]);
    expect(grown.patches[0]!.items).toMatchObject([{ k: 'agent', status: 'ok', steps: 1 }]);
    // What was handed out is the caller's.
    expect([page, older]).toEqual(had);
  });

  test('back to a prompt of an older page: what came after it is out of the conversation, on every page', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, talk('One', 'Two', 'Three', 'Four'));
    const f = open(file);
    const page = await f.tail(1);
    const three = await f.before(page.turns[0]!.id, 1);
    await f.before(page.turns[0]!.id, 1);
    appendFileSync(file, prompt('p5', 'Five', 'e1'));
    const grown = await f.grown();
    if ('again' in grown) throw new Error('read again');
    expect(grown.patches.map((p) => [p.turn.prompt?.text, p.turn.left])).toEqual([['Three', true], ['Four', true], ['Five', undefined]]);
    // One read later knows it from the start.
    const rest = await f.before(three!.turns[0]!.id, 5);
    expect(rest!.turns.map((t) => [t.prompt?.text, t.left])).toEqual([['One', undefined], ['Two', true]]);
    // Back to one of a page already read.
    appendFileSync(file, prompt('p6', 'Six', 'a1'));
    const again = await f.grown();
    expect('patches' in again && again.patches.map((p) => [p.turn.prompt?.text, p.turn.left])).toEqual([['Five', true], ['Six', undefined]]);
  });

  test('back to the very first prompt: nothing said until then is in the conversation, on the pages read and on the next ones', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, talk('One', 'Two', 'Three'));
    const f = open(file);
    const page = await f.tail(1), two = await f.before(page.turns[0]!.id, 1);
    appendFileSync(file, prompt('p4', 'One, again'));
    const grown = await f.grown();
    if ('again' in grown) throw new Error('read again');
    expect(grown.patches.map((p) => [p.turn.prompt?.text, p.turn.left])).toEqual([['Two', true], ['Three', true], ['One, again', undefined]]);
    expect((await f.before(two!.turns[0]!.id, 5))!.turns).toMatchObject([{ prompt: { text: 'One' }, left: true }]);
    // Read later, from the end.
    const later = open(file);
    expect((await later.tail(1)).turns).toMatchObject([{ prompt: { text: 'One, again' } }]);
    expect((await later.before('p4', 5))!.turns.map((t) => t.left)).toEqual([true, true, true]);
  });

  test('asked for twice at once, what was added comes once', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, talk('One'));
    const f = open(file);
    await f.tail(9);
    appendFileSync(file, prompt('p2', 'Two', 'e1'));
    const both = await Promise.all([f.grown(), f.grown()]);
    expect(both.map((g) => ('patches' in g ? g.patches.map((p) => p.turn.prompt?.text) : g))).toEqual([['Two'], []]);
    appendFileSync(file, prompt('p3', 'Three', 'p2'));
    expect(texts((await Promise.all([f.grown(), f.tail(9)]))[1])).toEqual(['One', 'Two', 'Three']);
    const g = open(file);
    const [page, before] = await Promise.all([g.tail(1), g.before('p3', 1)]);
    expect([texts(page), texts(before)]).toEqual([['Three'], ['Two']]);
  });

  test('one with no turn yet: the first comes as a change, and nothing is before it', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, line({ type: 'mode', mode: 'normal' }));
    const f = open(file);
    expect(await f.tail(9)).toEqual({ turns: [], older: false });
    appendFileSync(file, talk('One'));
    const grown = await f.grown();
    expect('patches' in grown && grown.patches.map((p) => p.turn.id)).toEqual(['p1']);
    expect(await f.before('p1', 9)).toEqual({ turns: [], older: false });
  });

  test('a file replaced, shortened or written again is read again from nothing', async () => {
    const file = join(dir, 't.jsonl');
    const after = async (change: () => void) => { writeFileSync(file, talk('One', 'Two')); const f = open(file); await f.tail(9); change(); return f.grown(); };
    expect(await after(() => truncateSync(file, 40))).toEqual({ again: true });
    expect(await after(() => { writeFileSync(`${file}.new`, talk('One', 'Two', 'Three')); renameSync(`${file}.new`, file); })).toEqual({ again: true });
    expect(await after(() => writeFileSync(file, talk('Something else, and longer than before', 'One', 'Two', 'Three')))).toEqual({ again: true });
    expect(await after(() => rmSync(file))).toEqual({ again: true });
  });
});

describe('a row asked for whole', () => {
  test('the output, the diff and what a tool was given, with nothing cut; from an older page too', async () => {
    const out = Array.from({ length: 900 }, (_, i) => `line ${i} ☕`).join('\n'), lines = Array.from({ length: 700 }, (_, i) => `+line ${i}`);
    const file = join(dir, 't.jsonl');
    writeFileSync(file, prompt('p1', 'Go') + use('toolu_1', 'u1', 'Bash', { command: 'x' }) + result('toolu_1', 'r1', out, { stdout: out, stderr: '' })
      + use('toolu_2', 'u2', 'Write', { file_path: '/Users/me/shop/a.ts', content: 'x' }) + result('toolu_2', 'r2', 'ok', { type: 'update', structuredPatch: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 700, lines }] }) + prompt('p2', 'Then'));
    const f = open(file);
    const page = await f.tail(1);
    await f.before(page.turns[0]!.id, 1);
    expect(await f.whole('toolu_1')).toMatchObject({ id: 'toolu_1', k: 'tool', status: 'ok', what: { t: 'run', out: { text: out, lines: 900, cut: false } } });
    expect(await f.whole('toolu_2')).toMatchObject({ what: { t: 'edit', cut: false, added: 700, hunks: [{ lines }] } });
    expect(await f.whole('toolu_9')).toBeNull();
  });

  test('one whose line is longer than what is read at a time', async () => {
    const out = 'z'.repeat(300_000), file = join(dir, 't.jsonl');
    writeFileSync(file, prompt('p1', 'Go') + use('toolu_1', 'u1', 'Bash', { command: 'x' }) + result('toolu_1', 'r1', out, { stdout: out, stderr: '' }) + says('a1', 'Done.'));
    const f = open(file);
    expect((await f.tail(1)).turns[0]!.items[0]).toMatchObject({ what: { out: { cut: true } } });
    expect(await f.whole('toolu_1')).toMatchObject({ what: { out: { text: out, cut: false } } });
  });

  test('a picture of a prompt, by its line and its place in it; nothing that isn\'t one', async () => {
    const f = open(join(SAMPLES, 'pictures.jsonl'));
    const { turns } = await f.tail(50);
    const images = turns.flatMap((t) => t.prompt?.images ?? []);
    expect(images).toHaveLength(2);
    for (const { id } of images) {
      const image = await f.image(id);
      expect(image?.mime).toBe('image/png');
      expect(Buffer.from(image!.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
    }
    const [uuid] = images[0]!.id.split(':');
    expect([await f.image(`${uuid}:0`), await f.image(`${uuid}:9`), await f.image('nobody:1'), await f.image('x')]).toEqual([null, null, null, null]);
  });

  test('a picture too big to show, or of a kind a page doesn\'t draw', async () => {
    const file = join(dir, 't.jsonl');
    const picture = (media_type: string, data: string) => ({ type: 'image', source: { type: 'base64', media_type, data } });
    writeFileSync(file, line({ type: 'user', uuid: 'p1', origin: { kind: 'human' }, message: { role: 'user', content: [picture('image/png', 'A'.repeat(3000)), picture('image/svg+xml', 'AAAA'), picture('image/png', '"><script>')] } }));
    const f = open(file, { image: 2000 });
    await f.tail(1);
    expect([await f.image('p1:0'), await f.image('p1:1'), await f.image('p1:2')]).toEqual([null, null, null]);
    const g = open(file);
    await g.tail(1);
    expect(await g.image('p1:0')).toEqual({ mime: 'image/png', data: 'A'.repeat(3000) });
    expect(await g.image('p1:2')).toBeNull();
  });
});
