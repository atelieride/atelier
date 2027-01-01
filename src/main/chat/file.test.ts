import { appendFileSync, constants, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { open as openFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Answered } from '@shared/chat/asks';
import { ChatModel } from '@shared/chat/model';
import { applied } from '@shared/chat/patch';
import type { Queued } from '@shared/chat/queue';
import type { ChatPage, ChatPatch, ChatTurn } from '@shared/chat/types';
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

describe('calls answered from the chat', () => {
  const call = (n: number, text = 'made') => use(`toolu_${n}`, `u${n}`, 'Bash', { command: `make ${n}` }) + result(`toolu_${n}`, `r${n}`, text, { stdout: text, stderr: '', interrupted: false });
  const turn = (n: number) => prompt(`p${n}`, `Go ${n}`, n > 1 ? `r${n - 1}` : null) + call(n);
  const yes = (page: { turns: ChatTurn[] } | null) => page?.turns.flatMap((t) => t.items.map((i) => (i.k === 'tool' ? i.decision?.yes ?? null : i.k)));
  const by = (n: number, a?: Answered['a']): Answered => ({ call: `toolu_${n}`, ...(a ? { a } : {}), from: a ? 'chat' : 'phone', at: n });

  test('are said to be on the last page, on the ones before it, and whole', async () => {
    const file = join(dir, 'a.jsonl');
    writeFileSync(file, turn(1) + turn(2) + turn(3) + turn(4));
    const f = new ChatFile({ file, ...who, answered: [by(1, 'once'), by(2), by(3, 'session')] }), last = await f.tail(2);
    expect([yes(last), yes(await f.before(last.turns[0]!.id, 2))]).toEqual([['session', null], ['once', null]]);
    expect([await f.whole('toolu_3'), await f.whole('toolu_4')]).toMatchObject([{ decision: { by: 'you', yes: 'session' } }, { decision: null }]);
  });

  test('and as soon as it is known, on whichever page: each once', async () => {
    const file = join(dir, 'a.jsonl');
    writeFileSync(file, turn(1) + turn(2) + turn(3) + use('toolu_4', 'u4', 'Bash', { command: 'make 4' }));
    const f = open(file), last = await f.tail(2), hears = async (...all: Answered[]) => { const g = await f.grown([], null, null, all); return 'patches' in g ? g.patches.map((p) => [p.turn.id, ...p.items.map((i) => (i.k === 'tool' ? `${i.id} ${i.status} ${i.decision?.yes}` : i.k))]) : g; };
    await f.before(last.turns[0]!.id, 2);
    expect(await hears(by(1, 'once'), by(4, 'always'))).toEqual([['p1', 'toolu_1 ok once'], ['p3', 'toolu_4 running always']]);
    expect(await hears(by(1, 'once'), by(4, 'always'))).toEqual([]);
    // What came of it comes later, and says nothing of who let it go.
    appendFileSync(file, result('toolu_4', 'r4', 'made', { stdout: 'made', stderr: '', interrupted: false }) + use('toolu_5', 'u5', 'Bash', { command: 'make 5' }));
    expect(await hears(by(4, 'always'), by(5, 'once'))).toEqual([['p3', 'toolu_4 ok always', 'toolu_5 running once']]);
  });
});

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
    // By the line each began with.
    expect(turns.map((t) => t.of ?? t.id)).toEqual(turns.map((t) => (t.prompt?.text === 'Go' ? 'p1' : 'q1')));
    // Typed at 12 s, taken up after what Claude was at, over at 39.
    expect(turns.at(-1)).toMatchObject({ at: Date.parse(at(12)), end: { ms: 61_000 } });
    expect(atOnce(file).at(-1)).toMatchObject({ at: Date.parse(at(12)), end: { ms: 61_000 } });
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

  test('a file saved again by an editor that marks its beginning', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, `\ufeff${talk('One', 'Two')}`);
    const f = open(file);
    expect(texts(await f.tail(1))).toEqual(['Two']);
    expect(texts(await f.before('p2', 1))).toEqual(['One']);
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

  test('a list that goes on with new tasks alone has those made before it too, on every page', async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(file, three.slice(0, three.indexOf(prompt('p3', 'Go on', 'e2'))) + prompt('p3', 'One more', 'e2') + task(6, 'TaskCreate', { subject: 'Ship it' }, { task: { id: '4', subject: 'Ship it' } }) + over('e3'));
    const f = open(file), last = await f.tail(1), before = await f.before('p3', 1);
    expect([told(last.turns), told(before!.turns)]).toEqual([['B pending', 'C pending', 'Ship it pending'], ['A completed', 'B pending', 'C pending']]);
    // Nothing named on the page, then it grows.
    writeFileSync(file, three.slice(0, three.indexOf(prompt('p3', 'Go on', 'e2'))) + prompt('p3', 'And now', 'e2'));
    const g = open(file);
    expect(told((await g.tail(1)).turns)).toEqual([]);
    appendFileSync(file, task(6, 'TaskCreate', { subject: 'Ship it' }, { task: { id: '4', subject: 'Ship it' } }));
    const grown = await g.grown();
    expect('patches' in grown && told(grown.patches)).toEqual(['B pending', 'C pending', 'Ship it pending']);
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

describe('what turns did where other lines tell it', () => {
  const time = (s: number) => new Date(Date.parse('2026-11-25T10:00:00.000Z') + s * 1000).toISOString();
  const calls = (id: string, name: string, input: object, s: number) => line({ type: 'assistant', uuid: `u${id}`, timestamp: time(s), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${id}`, name, input }] } });
  const gave = (id: string, toolUseResult: object, s: number) => line({ type: 'user', uuid: `r${id}`, timestamp: time(s), message: { role: 'user', content: [{ tool_use_id: `toolu_${id}`, type: 'tool_result', content: 'ok' }] }, toolUseResult });
  const edits = (id: string, path: string, s: number) => calls(id, 'Edit', { file_path: `/Users/me/shop/${path}` }, s) + gave(id, { structuredPatch: [{ lines: ['+x'] }] }, s);
  const sends = (id: string, agent: string, s: number) => calls(id, 'Agent', { description: `Do ${id}` }, s) + gave(id, { isAsync: true, status: 'async_launched', agentId: agent }, s);
  const writesTo = (id: string, agent: string, s: number) => calls(id, 'SendMessage', { to: agent, message: 'And?' }, s) + gave(id, { success: true, resumedAgentId: agent }, s);
  const asks = (id: string, text: string, s: number) => line({ type: 'user', uuid: id, timestamp: time(s), origin: { kind: 'human' }, message: { role: 'user', content: text } });
  const ends = (id: string, s: number) => line({ type: 'system', subtype: 'turn_duration', uuid: id, durationMs: 1000, timestamp: time(s) });
  /** The transcript of an agent sent by the conversation in `t.jsonl`. */
  const agent = (id: string, text: string) => { const folder = join(dir, 't', 'subagents'), p = join(folder, `agent-${id}.jsonl`); mkdirSync(folder, { recursive: true }); writeFileSync(p, text); return p; };
  const files = (turns: readonly { did?: ChatTurn['did'] }[]) => turns.map((t) => t.did?.files.map((f) => `${f.path.replace('/Users/me/shop/', '')} +${f.added}`).sort());
  /** Reads until there is nothing left to. */
  const rest = async (f: ChatFile) => {
    const patches: ChatPatch[] = [];
    for (let rounds = 1; ; rounds++) {
      const g = await f.grown();
      if ('again' in g) throw new Error('read again');
      patches.push(...g.patches);
      if (!g.more) return { rounds, patches };
    }
  };

  test("the agents a turn sent, theirs, and what one did once written to again: a moment after the turns themselves", async () => {
    const f = open(join(SAMPLES, 'work.jsonl'));
    const { turns } = await f.tail(50);
    expect(files(turns)).toEqual([['src/cart.ts +2'], undefined, undefined, undefined]);
    const { rounds, patches } = await rest(f), now = applied(turns, patches);
    expect(files(now)).toEqual([['NOTES.md +3', 'src/cart.test.ts +3', 'src/cart.ts +2'], undefined, ['src/cart.test.ts +1'], undefined]);
    // The notes came after the tests.
    expect(now.map((t) => t.did?.tests)).toEqual([{ ok: true, passed: 3, stale: true }, undefined, { ok: true, passed: 4 }, undefined]);
    expect([rounds, (await f.tail(50)).turns]).toEqual([1, now]);
    expect(await f.grown()).toEqual({ patches: [] });
  });

  test('the same whatever the pages, and however little is read at a time', async () => {
    const file = join(SAMPLES, 'work.jsonl'), whole = open(file);
    await whole.tail(50); await rest(whole);
    const all = (await whole.tail(50)).turns;
    for (const [turns, round, chunk] of [[1, 1e6, 4096], [1, 2000, 97], [2, 300, 512]] as const) {
      const f = open(file, { round, chunk });
      const pages = await allPages(f, turns);
      const { rounds, patches } = await rest(f);
      if (round < 1e6) expect(rounds).toBeGreaterThan(3);
      expect(applied(pages.flatMap((p) => p.turns), patches).map((t) => t.did)).toEqual(all.map((t) => t.did));
    }
    // The one written to again is read first, when the turn that sent it isn't there yet.
    const f = open(file), last = await f.tail(2);
    const now = applied(last.turns, (await rest(f)).patches), before = await f.before(last.turns[0]!.id, 5);
    expect(files(now)).toEqual([['src/cart.test.ts +1'], undefined]);
    expect(files(applied(before!.turns, (await rest(f)).patches))).toEqual([['NOTES.md +3', 'src/cart.test.ts +3', 'src/cart.ts +2'], undefined]);
  });

  test('since when nobody is at work on it: a turn nothing closed is over with its session, and that is told once', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, asks('p1', 'Go', 0) + sends('a', 'a1', 1));
    const f = open(file), last = (await f.tail(5)).turns.at(-1)!, since = async (at: number | null) => { const g = await f.grown([], null, at); return 'patches' in g ? g.patches.map((p) => [p.turn.end?.how, ...p.items.map((i) => ('status' in i ? i.status : i.k))]) : 'again'; };
    expect([last.end, await since(null), await since(last.at!)]).toEqual([null, [], []]);
    // What was written meanwhile is read first.
    appendFileSync(file, asks('p2', 'And that', 9));
    expect(await since(last.at! + 60_000)).toEqual([['done'], ['lost']]);
    expect(await since(last.at! + 60_000)).toEqual([]);
  });

  test('an agent at work: its steps as it makes them; what it changes, once its turn is over', async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, asks('p1', 'Go', 0) + sends('a', 'a1', 1));
    const f = open(file), { turns } = await f.tail(5);
    const row = async () => { const g = await f.grown(); return 'patches' in g ? g.patches.flatMap((p) => p.items).map((i) => (i.k === 'agent' ? `${i.status} ${i.steps}` : i.k)) : 'again'; };
    // Its file isn't there yet.
    expect([await row(), turns[0]!.items]).toMatchObject([[], [{ k: 'agent', steps: null }]]);
    const two = edits('y', 'b.ts', 4);
    const path = agent('a1', asks('s1', 'Do a', 1) + edits('x', 'a.ts', 3) + two.slice(0, 50));
    expect([await row(), await row()]).toEqual([['running 1'], []]);
    appendFileSync(path, two.slice(50));
    expect(await row()).toEqual(['running 2']);
    appendFileSync(file, ends('e1', 5));
    const over = await f.grown();
    expect('patches' in over && files(over.patches.map((p) => p.turn))).toEqual([['a.ts +1', 'b.ts +1']]);
    // It goes on after it.
    appendFileSync(path, edits('z', 'c.ts', 9));
    const more = await f.grown();
    expect('patches' in more && files(more.patches.map((p) => p.turn))).toEqual([['a.ts +1', 'b.ts +1', 'c.ts +1']]);
  });

  test('a turn too long for a page: at its end, all of it, whatever is read of it', async () => {
    const file = join(dir, 't.jsonl'), n = 40;
    writeFileSync(file, asks('p0', 'Before', 0) + edits('b', 'before.ts', 1) + ends('e0', 2) + asks('p1', 'Go', 3) + sends('a', 'a1', 4)
      + Array.from({ length: n }, (_, i) => calls(`${i}`, 'Edit', { file_path: `/Users/me/shop/f${i}.ts` }, 5) + calls(`r${i}`, 'Read', { file_path: '/x' }, 5) + gave(`${i}`, { structuredPatch: [{ lines: ['+x'] }] }, 5) + gave(`r${i}`, { file: { content: 'x'.repeat(200) } }, 5)).join('')
      + ends('e1', 9) + asks('p2', 'After', 10));
    agent('a1', edits('x', 'agent.ts', 4));
    const all = ['agent.ts +1', ...Array.from({ length: n }, (_, i) => `f${i}.ts +1`)].sort();
    // The place where a page begins falls between a call and its result, or not.
    for (const hard of [3000, 3150, 3300, 3450, 3600]) {
      const f = open(file, { chunk: 512, hard, round: 5000 }), last = (await f.tail(1)).turns[0]!, page = await f.before(last.id, 1);
      expect([page!.turns.length, page!.turns[0]!.part]).toEqual([1, 'last']);
      expect(files(page!.turns)[0]!.length).toBeLessThan(n);
      const parse = vi.spyOn(JSON, 'parse'), { rounds, patches } = await rest(f);
      expect(files(applied(page!.turns, patches))).toEqual([all]);
      expect(rounds).toBeGreaterThan(4);
      // Of what tools gave back, only what can matter is taken apart.
      expect(parse.mock.calls.filter(([text]) => text.includes('"tool_use_id":"toolu_r'))).toEqual([]);
      parse.mockRestore();
      // The parts before it say nothing of their own.
      const older = [await f.before(page!.turns[0]!.id, 1)];
      while (older[0]!.older) older.unshift(await f.before(older[0]!.turns[0]!.id, 1));
      expect(files(applied(older.flatMap((p) => p!.turns), (await rest(f)).patches))).toEqual([['before.ts +1'], ...older.slice(1).map(() => undefined)]);
    }
  });

  test("only the transcripts of the conversation's own agents, never through a link", async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(join(dir, 'x.jsonl'), edits('x', 'x.ts', 2));
    writeFileSync(file, asks('p1', 'Go', 0) + sends('a', 'a/../../../x', 1) + sends('b', 'a1', 1) + sends('c', 'a2', 1) + ends('e1', 5));
    agent('a2', edits('y', 'y.ts', 2)); symlinkSync(join(dir, 'x.jsonl'), join(dir, 't', 'subagents', 'agent-a1.jsonl'));
    const f = open(file), { turns } = await f.tail(5);
    expect(files(applied(turns, (await rest(f)).patches))).toEqual([['y.ts +1']]);
  });

  test("one that has written nothing for long isn't at work: it is looked at no more", async () => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, asks('p1', 'Go', 0) + sends('a', 'a1', 1) + sends('b', 'b1', 1) + ends('e1', 5));
    const [old, late] = [agent('a1', edits('x', 'x.ts', 2)), agent('b1', edits('y', 'y.ts', 2))], hours = (n: number) => new Date(Date.now() - n * 3600_000);
    utimesSync(old, hours(2), hours(2)); utimesSync(late, hours(0.5), hours(0.5));
    const f = open(file), { turns } = await f.tail(5), now = applied(turns, (await rest(f)).patches);
    expect(files(now)).toEqual([['x.ts +1', 'y.ts +1']]);
    for (const p of [old, late]) appendFileSync(p, edits(p === old ? 'x2' : 'y2', p === old ? 'x2.ts' : 'y2.ts', 3));
    expect(files(applied(now, (await rest(f)).patches))).toEqual([['x.ts +1', 'y.ts +1', 'y2.ts +1']]);
  });

  test('files somebody saw change while its commands ran: each of the turn at work then, on whatever page, and kept', async () => {
    const file = join(dir, 't.jsonl'), saw = (path: string, s: number) => ({ path: `/Users/me/shop/${path}`, at: Date.parse(time(s)) });
    writeFileSync(file, [1, 2, 3].map((i) => asks(`p${i}`, `P${i}`, i * 10) + ends(`e${i}`, i * 10 + 5)).join(''));
    const f = open(file), last = await f.tail(1), now = async (o: Parameters<ChatFile['grown']>[0]) => { const g = await f.grown(o); return 'patches' in g ? files(g.patches.map((p) => p.turn)) : 'again'; };
    expect(files(last.turns)).toEqual([undefined]);
    expect([await now([saw('c.ts', 31), saw('b.ts', 21), saw('a.ts', 11)]), await now([saw('c.ts', 31), saw('b.ts', 21)]), await now([])]).toEqual([[['c.ts +null']], [], []]);
    const two = await f.before('p3', 1), one = await f.before('p2', 1);
    expect([files(two!.turns), files(one!.turns)]).toEqual([[['b.ts +null']], [['a.ts +null']]]);
    expect(files((await f.tail(3)).turns)).toEqual([['c.ts +null']]);
    // With all of them there it is still of the one at work.
    expect(await now([saw('d.ts', 32)])).toEqual([['c.ts +null', 'd.ts +null']]);
  });

  test('the last turn first, when there is much to read', async () => {
    const file = join(dir, 't.jsonl');
    writeFileSync(file, asks('p1', 'One', 0) + sends('a', 'a1', 1) + ends('e1', 5) + asks('p2', 'Two', 10) + sends('b', 'b1', 11) + ends('e2', 15));
    agent('a1', edits('x', 'x.ts', 2)); agent('b1', edits('y', 'y.ts', 12));
    const f = open(file, { round: 100 }); await f.tail(5);
    const [first, second] = [await f.grown(), await f.grown()];
    expect([first, second]).toMatchObject([{ more: true, patches: [{ turn: { prompt: { text: 'Two' } } }] }, { patches: [{ turn: { prompt: { text: 'One' } } }] }]);
  });
});

describe('a turn read in parts is the one read at once', () => {
  const time = (s: number) => new Date(Date.parse('2026-11-25T10:00:00.000Z') + s * 1000).toISOString();
  let n = 0;
  const at = (s: number, o: object) => line({ uuid: `w${++n}`, timestamp: time(s), ...o });
  const asks = (s: number, content: string) => at(s, { type: 'user', origin: { kind: 'human' }, message: { role: 'user', content } });
  const joins = (s: number, prompt: string, kind = 'human') => at(s, { type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: kind === 'human' ? 'prompt' : kind, origin: { kind } } });
  const does = (s: number, block: object, message: object = {}) => at(s, { type: 'assistant', message: { role: 'assistant', content: [block], ...message } });
  const writes = (s: number, text: string) => does(s, { type: 'text', text }), thinks = (s: number) => does(s, { type: 'thinking', thinking: 'Hm.' }), runs = (s: number, id: string, command: string) => does(s, { type: 'tool_use', id, name: 'Bash', input: { command } });
  const gives = (s: number, id: string, toolUseResult: object) => at(s, { type: 'user', message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: 'ok' }] }, toolUseResult });
  const ends = (s: number, durationMs: number) => at(s, { type: 'system', subtype: 'turn_duration', durationMs });
  /** Each turn, its parts put together: how it ended, what it did, how long Claude thought. */
  const story = (turns: readonly ChatTurn[]) => {
    const whole = new Map<string, ChatTurn>();
    for (const t of turns) { const was = whole.get(t.of ?? t.id); whole.set(t.of ?? t.id, was ? { ...t, items: [...was.items, ...t.items] } : t); }
    return [...whole.values()].map((t) => [t.prompt?.text, t.end, t.did, t.items.map((i) => (i.k === 'text' ? i.md : i.k === 'thinking' ? i.ms : i.k))]);
  };
  const inParts = async (file: string, hard: number) => {
    const f = open(file, { chunk: 200, hard }), pages = await allPages(f, 1);
    let turns = pages.flatMap((p) => p.turns);
    for (let more = true; more;) { const g = await f.grown(); if ('again' in g) throw new Error('read again'); turns = applied(turns, g.patches); more = g.more === true; }
    return turns;
  };

  test.each<[string, string[], unknown[]]>([
    ['tests in the background that are told by their task alone', [
      asks(0, 'Go'), writes(2, 'I run them.'), runs(3, 'toolu_1', 'npm test'), gives(4, 'toolu_1', { stdout: '', stderr: '', backgroundTaskId: 'b1' }), writes(5, 'Meanwhile.'),
      joins(10, '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>Background command "x" completed (exit code 0)</summary>\n</task-notification>', 'task-notification'), writes(12, 'They pass.'), thinks(15), ends(17, 17_000)
    ], [['Go', { ms: 17_000 }, { tests: { ok: true } }, ['I run them.', 'tool', 'Meanwhile.', 'note', 'They pass.', 3000]]]],
    ['a prompt typed while Claude worked: from when it was taken up', [
      asks(0, 'Go'), writes(2, 'I look.'), runs(3, 'toolu_1', 'ls'), gives(9, 'toolu_1', { stdout: 'x', stderr: '' }), joins(6, 'And this'), writes(12, 'That too.'), thinks(15), writes(16, 'Done.'), ends(19, 19_000), asks(30, 'Next'), writes(31, 'Yes.'), ends(31, 1000)
    ], [['Go', { ms: 9000, how: 'next' }, undefined, ['I look.', 'tool']], ['And this', { ms: 10_000 }, undefined, ['That too.', 3000, 'Done.']], ['Next', { ms: 1000 }, undefined, ['Yes.']]]],
    ['one typed after the last thing Claude had done: from when it was typed', [
      asks(0, 'Go'), writes(2, 'I look.'), thinks(4), joins(8, 'And this'), writes(12, 'That too.'), thinks(15), writes(16, 'Done.'), ends(19, 19_000), asks(30, 'Next'), writes(31, 'Yes.'), ends(31, 1000)
    ], [['Go', { ms: 4000, how: 'next' }, undefined, ['I look.', 2000]], ['And this', { ms: 11_000 }, undefined, ['That too.', 3000, 'Done.']], ['Next', { ms: 1000 }, undefined, ['Yes.']]]],
    ['a turn that took less than from its first line to its last, by Claude Code\'s own count', [
      asks(0, 'Go'), writes(2, 'I look.'), runs(3, 'toolu_1', 'ls'), gives(9, 'toolu_1', { stdout: 'x', stderr: '' }), writes(12, 'Here it is.'), thinks(15), ends(19, 14_000)
    ], [['Go', { ms: 14_000 }, undefined, ['I look.', 'tool', 'Here it is.', 3000]]]],
    ['one that was cut short with its session', [
      asks(0, 'Go'), writes(2, 'I look.'), thinks(5), runs(8, 'toolu_1', 'ls'), does(20, { type: 'text', text: 'No response requested.' }, { model: '<synthetic>' }), asks(30, 'Next'), writes(31, 'Yes.'), ends(31, 1000)
    ], [['Go', { ms: 8000, how: 'lost' }, undefined, ['I look.', 3000, 'tool']], ['Next', { ms: 1000 }, undefined, ['Yes.']]]]
  ])('%s', async (_, lines, whole) => {
    const file = join(dir, 't.jsonl'); writeFileSync(file, lines.join(''));
    const once = story(atOnce(file)), size = Buffer.byteLength(lines.join(''));
    expect(once).toMatchObject(whole);
    let parts = 0;
    for (let hard = 100; hard < size; hard += 60) { const turns = await inParts(file, hard); parts = Math.max(parts, turns.length); expect(story(turns), `parts of ${hard}`).toEqual(once); }
    expect(parts).toBeGreaterThan(whole.length + 2);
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

  test('prompts that go on from lines nobody finds: each page looks for all of its own together, once', async () => {
    const file = join(dir, 't.jsonl'), any = await openFile(SAMPLES), read = vi.spyOn(Object.getPrototypeOf(any) as typeof any, 'read');
    await any.close();
    /** How much of the file is read for its last page and the one before, in files. */
    const reads = async (from: (i: number) => string) => {
      writeFileSync(file, Array.from({ length: 90 }, (_, i) => prompt(`p${i}`, `P${i}`, from(i)) + says(`a${i}`, 'x'.repeat(2000))).join(''));
      const f = open(file), all: number[] = [];
      for (let page = await f.tail(40); all.length < 2; page = (await f.before(page.turns[0]!.id, 40))!) {
        expect(page.turns.map((t) => t.left)).toEqual(Array.from({ length: 40 }, () => undefined));
        all.push((read.mock.calls as unknown[][]).reduce((n, [, , length]) => n + Number(length), 0) / statSync(file).size);
        read.mockClear();
      }
      return all;
    };
    const known = await reads((i) => `a${i - 1}`), lost = await reads((i) => `gone${i}`);
    read.mockRestore();
    expect(known[0]).toBeGreaterThan(0.4);
    for (const n of [0, 1]) expect(lost[n]).toBeLessThan(known[n]! + 1.1);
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

  test('two whose numbers are too long to be told apart once rounded, as those of Windows are, are two', async () => {
    const a = join(dir, 'a.jsonl'), b = join(dir, 'b.jsonl');
    writeFileSync(a, talk('One'));
    writeFileSync(b, talk('One', 'Two'));
    const any = await openFile(a), { stat: real } = any, stat = vi.spyOn(Object.getPrototypeOf(any) as FileHandle, 'stat');
    // Without O_NOFOLLOW opening one looks at it too, beside its path: that look sees what there is.
    let looks = 0;
    try {
      stat.mockImplementation(async function (this: FileHandle, o?: { bigint?: boolean }) {
        const is = await real.call(this, { bigint: true });
        if (!constants.O_NOFOLLOW && looks++ % 2 === 0) return is;
        const ino = (1n << 60n) + (is.size === statSync(a, { bigint: true }).size ? 1n : 2n);
        return o?.bigint ? { ino, dev: is.dev, size: is.size } : { ino: Number(ino), dev: Number(is.dev), size: Number(is.size) };
      } as unknown as FileHandle['stat']);
      const f = open(a);
      await f.tail(9);
      expect(await f.grown()).toEqual({ patches: [] });
      f.path = b;
      expect(await f.grown()).toEqual({ again: true });
    } finally { stat.mockRestore(); await any.close(); }
  });
});

describe('Claude Code’s own line', () => {
  const row = (operation: string, content?: string) => line({ type: 'queue-operation', operation, timestamp: '2026-11-25T10:00:06.000Z', sessionId: 's', ...(content === undefined ? {} : { content }) });
  const told = (l: Queued[] | null | undefined) => l?.map((m) => (m.gone ? '-' : '') + (m.text ?? '/'));

  test('what waits in it, and what leaves it with the turn it becomes', async () => {
    const file = join(dir, 'a.jsonl'), start = talk('One') + prompt('p2', 'Two', 'e1');
    writeFileSync(file, start + row('enqueue', 'Three') + row('enqueue'));
    const f = open(file), page = await f.tail(40);
    expect(texts(page)).toEqual(['One', 'Two']);
    expect(f.inLine()).toEqual([{ id: String(start.length), text: 'Three', at: Date.parse('2026-11-25T10:00:06.000Z') }, expect.objectContaining({ text: null })]);
    expect(f.inLine()).toBeNull();
    // Nothing of it: it isn't said.
    appendFileSync(file, says('a2', 'To Two.', 'p2'));
    expect(await f.grown()).toEqual({ patches: [expect.anything()] });
    appendFileSync(file, row('dequeue') + over('e2') + prompt('p3', 'Three', 'e2'));
    const grown = await f.grown();
    if (!('patches' in grown)) throw new Error('another file');
    expect([grown.patches.map((p) => p.turn.id), told(grown.line)]).toEqual([['p2', 'p3'], ['-Three', '/']]);
  });

  test('is that of the last lines: earlier pages say nothing of it', async () => {
    const file = join(dir, 'a.jsonl');
    writeFileSync(file, prompt('p1', 'One') + row('enqueue', 'Never went') + says('a1', 'x'.repeat(3000), 'p1') + over('e1') + prompt('p2', 'Two', 'e1') + row('enqueue', 'Three') + says('a2', 'To Two.', 'p2'));
    const f = open(file, { chunk: 100 });
    expect(texts(await f.tail(1))).toEqual(['Two']);
    expect(told(f.inLine())).toEqual(['Three']);
    expect(texts(await f.before('p2', 1))).toEqual(['One']);
    expect(f.inLine()).toBeNull();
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
    // Of a command, in the line behind its own.
    const file = join(dir, 't.jsonl'), its = (uuid: string, content: unknown, more = {}) => line({ type: 'user', uuid, origin: { kind: 'human' }, message: { role: 'user', content }, ...more });
    writeFileSync(file, its('p1', '<command-message>tidy</command-message>\n<command-name>/tidy</command-name>\n<command-args>[Image #1]</command-args>') + its('m1', [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'Tidy it.' }], { isMeta: true }));
    const g = open(file), [image] = (await g.tail(1)).turns[0]!.prompt!.images;
    expect([image, await g.image(image!.id)]).toEqual([{ id: 'm1:0', mime: 'image/png', n: 1 }, { mime: 'image/png', data: 'AAAA' }]);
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

describe('what Claude waits for, as it asked for it', () => {
  const call = (message: string, id: string, input: object, name = 'Bash') => line({ type: 'assistant', uuid: `u${id}`, message: { id: message, role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
  const LONG = 'x'.repeat(200_000);

  test('the calls of its last answer with no result yet, whole and in their order', async () => {
    const file = join(dir, 't.jsonl'), f = open(file, { chunk: 1000 });
    writeFileSync(file, prompt('p1', 'Go') + call('m1', 'toolu_0', { command: 'lost' }) + call('m2', 'toolu_1', { command: LONG }) + call('m2', 'toolu_2', { command: 'b' })
      + call('m2', 'toolu_3', { file_path: '/a' }, 'Read') + result('toolu_2', 'r2', 'ok', 'ok'));
    await f.tail(1);
    expect(await f.calls()).toEqual([{ id: 'toolu_1', tool: 'Bash', input: { command: LONG } }, { id: 'toolu_3', tool: 'Read', input: { file_path: '/a' } }]);
    // What was written since is in it, but for a line still without its end.
    appendFileSync(file, result('toolu_1', 'r1', 'ok', 'ok') + call('m2', 'toolu_4', { command: 'd' }).trimEnd());
    expect((await f.calls()).map((c) => c.id)).toEqual(['toolu_3']);
    appendFileSync(file, '\n');
    expect((await f.calls()).map((c) => c.id)).toEqual(['toolu_3', 'toolu_4']);
  });

  test('none before anything was called, of a turn that is over, or of what isn’t a call', async () => {
    const file = join(dir, 't.jsonl'), f = open(file);
    writeFileSync(file, '');
    expect(await f.calls()).toEqual([]);
    writeFileSync(file, prompt('p1', 'Go') + call('m1', 'toolu_1', { command: 'a' }) + prompt('p2', 'Go on'));
    expect(await f.calls()).toEqual([]);
    appendFileSync(file, says('a1', 'So.') + line({ type: 'assistant', message: { id: 'm3', content: [{ type: 'tool_use', id: 3, name: 'Bash', input: {} }, { type: 'tool_use', id: 'x', name: 'Bash', input: [] }, null, { type: 'text', text: 'a' }] } }));
    expect(await f.calls()).toEqual([]);
  });

  test('of a file with much behind its last answer no more is read than for a page', async () => {
    const file = join(dir, 't.jsonl'), f = open(file, { hard: 100_000 });
    writeFileSync(file, prompt('p1', 'Go') + call('m1', 'toolu_1', { command: 'a' }) + line({ type: 'progress', text: LONG }) + call('m1', 'toolu_2', { command: 'b' }));
    expect((await f.calls()).map((c) => c.id)).toEqual(['toolu_2']);
  });
});
