import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Answered, Ask } from '@shared/chat/asks';
import type { FromBridge, Hello } from '@shared/chat/bridge';
import type { Changed } from '@shared/chat/did';
import { NOT_LIVE, reduceLive, type BridgeState, type LiveEvent, type LiveState } from '@shared/chat/live';
import type { Mentioned } from '@shared/chat/mentions';
import type { Pending } from '@shared/chat/pending';
import type { ChatEvent, ChatPatch, ChatTurn, ChatView } from '@shared/chat/types';
import type { TerminalInfo } from '@shared/protocol';
import { InThread } from '../../../tests/support/chat-thread';
import { ChatHub } from './hub';

const START = Date.parse('2026-11-25T12:00:00.000Z');
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'chat-hub-'));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], now: START });
});
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });
/** What a window is told is numbered, and it takes nothing with a number it has had: whatever a test does, each is higher than the one before. */
let twice: string[];
beforeEach(() => { twice = []; });
afterEach(() => { expect(twice).toEqual([]); });

const line = (o: object) => `${JSON.stringify(o)}\n`;
const at = () => new Date().toISOString();
const said = (text: string) => line({ type: 'user', uuid: `p-${text}`, parentUuid: 'x', timestamp: at(), origin: { kind: 'human' }, message: { role: 'user', content: text } })
  + line({ type: 'assistant', uuid: `a-${text}`, timestamp: at(), message: { role: 'assistant', content: [{ type: 'text', text: `To ${text}.` }] } })
  + line({ type: 'system', subtype: 'turn_duration', uuid: `e-${text}`, durationMs: 1000, timestamp: at() });
const cleared = () => line({ parentUuid: null, type: 'user', uuid: `clear-${Date.now()}`, timestamp: at(), message: { role: 'user', content: '<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>' } });
/** Claude Code's own line; no words: a command. */
const inLine = (operation: string, content?: string) => line({ type: 'queue-operation', operation, timestamp: at(), sessionId: 'a', ...(content === undefined ? {} : { content }) });
const png = 'iVBORw0KGgo=';
const picture = () => line({ type: 'user', uuid: 'pic', timestamp: at(), origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'text', text: 'Look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] } });
const texts = (turns: readonly { prompt: ChatTurn['prompt'] }[] | undefined) => turns?.map((t) => t.prompt?.text ?? null);

function setup(o: { on?: boolean; watch?: boolean } = {}) {
  const terminals = new Map<string, TerminalInfo>(), workers: InThread[] = [], told: [number, ChatEvent][] = [];
  const watches = new Map<string, () => void>(), watched: string[] = [], paths = new Map<string, string>();
  const numbers = new Map<string, number>();
  const setting = { on: o.on ?? true, lists: true }, changedFiles = new Map<string, Changed[]>();
  const without = new Map<string, Exclude<BridgeState, 'on'>>(), screens = new Map<string, string[]>(), looked: string[] = [], news: string[] = [];
  /** What waits in every terminal: `next`, once something more is read; with all that was. */
  const waits = { are: [] as Pending[], next: null as Pending[] | null, rested: null as number | null, rests: null as number | null, undone: null as string | null, read: [] as [(string | null)[] | undefined, string[] | null, ('afresh' | 'before')?][] };
  const asked = { are: [] as Ask[], shown: [] as string[] }, opened: string[] = [];
  /** Which calls of each session were answered from the chat. */
  const answered = new Map<string, readonly Answered[]>(), none: readonly Answered[] = [];
  const fileOf = (session: string) => paths.get(session) ?? join(dir, `${session}.jsonl`);
  const hub = new ChatHub({
    on: () => setting.on, lists: () => setting.lists, terminal: (id) => terminals.get(id), home: null,
    transcriptOf: (t) => (t.session ? fileOf(t.session.sessionId) : null),
    changed: (t) => changedFiles.get(t.session?.sessionId ?? '') ?? [],
    without: (id) => without.get(id) ?? 'away',
    heard: (id) => { news.push(`${id} ${hub.live(id).status}`); },
    opened: (id) => { opened.push(id); },
    rests: () => waits.rests,
    pending: {
      of: () => waits.are, rested: () => waits.rested, undone: () => waits.undone,
      read: (_, turns, line = null, how) => {
        const its: typeof waits.read[number] = [texts(turns.map((p) => p.turn)), line && line.map((q) => `${q.gone ?? ''} ${q.text}`.trim())];
        if (how) its.push(how);
        waits.read.push(its);
        const now = turns.length > 0 || line?.length ? waits.next : null;
        if (!now) return null;
        waits.next = null;
        return waits.are = now;
      }
    },
    asks: { of: () => asked.are, heard: (id) => { asked.shown.push(`${id} ${hub.shows(id)}`); } },
    answered: (session) => answered.get(session) ?? none,
    screen: (id) => { looked.push(id); const rows = screens.get(id); return rows ? Promise.resolve(rows) : Promise.reject(new Error('no screen')); },
    spawn: () => { const w = new InThread(); workers.push(w); return w; },
    watch: (file, onChange) => { if (o.watch === false) return () => {}; watched.push(file); watches.set(file, onChange); return () => { if (watches.get(file) === onChange) watches.delete(file); }; },
    emit: (wcId, e) => {
      if (e.e === 'mentioned') { told.push([wcId, e]); return; }
      const seq = e.e === 'view' ? e.view.seq : e.seq, before = numbers.get(`${wcId} ${e.terminalId}`) ?? 0;
      if (seq <= before) twice.push(`${e.e} ${seq} after ${before}`);
      numbers.set(`${wcId} ${e.terminalId}`, seq);
      told.push([wcId, structuredClone(e)]);
    }
  });
  /** Everything under way comes to an end; no time passes. */
  const settle = async () => { for (let quiet = 0; quiet < 3; quiet++) { await new Promise((r) => setImmediate(r)); if (workers.some((w) => w.busy > 0)) quiet = -1; } };
  const wait = async (ms: number) => { for (let left = ms; left > 0; left -= 50) { await vi.advanceTimersByTimeAsync(Math.min(50, left)); await settle(); } };
  /** atelierd's list: a terminal with a session (null: a shell). */
  const list = (id: string, session: string | null) => {
    const updatedAt = Date.now();
    terminals.set(id, { id, projectRoot: dir, cwd: dir, title: id, name: null, color: '#fff', foreground: 'claude', createdAt: 1, session: session ? { sessionId: session, state: 'running', title: null, activity: null, contextPct: null, unread: false, updatedAt } : null } as TerminalInfo);
    hub.terminals([...terminals.values()]);
  };
  const open = async (wcId: number, id: string) => { const v = hub.open(wcId, id); await settle(); return v; };
  /** What a window was told since the last time asked. */
  const heard = (wcId: number) => { const mine = told.filter(([w]) => w === wcId).map(([, e]) => e); for (let i = told.length - 1; i >= 0; i--) if (told[i]![0] === wcId) told.splice(i, 1); return mine; };
  const write = (session: string, text: string) => writeFileSync(fileOf(session), text), add = (session: string, text: string) => appendFileSync(fileOf(session), text);
  /** The system says a file changed. */
  const fire = async (session: string) => { watches.get(fileOf(session))?.(); await settle(); };
  const changed = async (session: string) => { await fire(session); await wait(50); };
  /** The terminal's bridge comes, or goes. */
  const bridge = (id: string, there: boolean) => { hub.bridge(id, there ? hello(id) : null); };
  return { hub, terminals, workers, watches, watched, paths, setting, changedFiles, without, screens, looked, news, opened, waits, asked, answered, fileOf, settle, wait, list, open, heard, write, add, fire, changed, bridge };
}
const hello = (terminal: string): Hello => ({ t: 'hello', v: 1, terminal, session: 'a', version: '2.1.358', can: [] });
const patches = (e: ChatEvent | undefined): ChatPatch[] => (e?.e === 'grown' ? e.patches : []);
const grew = (e: ChatEvent | undefined) => texts(patches(e).filter((p) => p.begins).map((p) => p.turn));

describe('a window follows the conversation of a terminal', () => {
  test('its last turns, then what is added; nothing else is told', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One') + said('Two'));
    const view = await c.open(1, 't1');
    expect(view).toMatchObject({ key: 'a', older: false });
    expect(texts(view!.turns)).toEqual(['One', 'Two']);
    await c.wait(5000);
    expect(c.heard(1)).toEqual([]);
    c.add('a', said('Three')); await c.changed('a');
    const [e, ...more] = c.heard(1);
    expect(more).toEqual([]);
    expect(e).toMatchObject({ terminalId: 't1', e: 'grown', key: 'a', seq: view!.seq + 1 });
    expect(grew(e)).toEqual(['Three']);
  });

  test('right after its view, what the last turns name from before them is looked for', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    expect(c.workers[0]!.asked.map((m) => m.ask)).toEqual(['open', 'last']);
    await c.wait(50);
    expect(c.workers[0]!.asked.map((m) => m.ask)).toEqual(['open', 'last', 'grown']);
  });

  test('no terminal, no session, or the setting off: nothing, and nothing starts', async () => {
    const c = setup({ on: false });
    c.list('t1', 'a'); c.write('a', said('One'));
    expect(await c.open(1, 't1')).toBeNull();
    c.setting.on = true; c.list('t2', null);
    expect([await c.open(1, 't2'), await c.open(1, 'nobody')]).toEqual([null, null]);
    expect([c.workers, c.opened]).toEqual([[], []]);
    c.list('t2', 'a');
    await c.open(1, 't2');
    expect(c.opened).toEqual(['t2']);
  });

  test('two windows: the file is read once, and both hear', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    c.add('a', said('Two')); await c.changed('a');
    const second = await c.open(2, 't1');
    expect(texts(second!.turns)).toEqual(['One', 'Two']);
    expect(c.workers).toHaveLength(1);
    expect(c.workers[0]!.count('open')).toBe(1);
    c.heard(1);
    c.add('a', said('Three')); await c.changed('a');
    const [one, two] = [c.heard(1), c.heard(2)];
    expect([one.map(grew), two.map(grew)]).toEqual([[['Three']], [['Three']]]);
    expect(two[0]).toMatchObject({ seq: second!.seq + 1 });
  });

  test('a window that comes while a change is being read has it in its view, and isn\'t told it again', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1'); await c.wait(100);
    c.add('a', said('Two'));
    c.watches.get(c.fileOf('a'))!();
    const second = await c.open(2, 't1');
    await c.wait(100);
    expect(texts(second!.turns)).toEqual(['One', 'Two']);
    expect(c.heard(2)).toEqual([]);
    const told = c.heard(1);
    expect(told.map(grew)).toEqual([['Two']]);
    expect(told[0]).toMatchObject({ seq: second!.seq });
  });

  test('a burst of changes is read twice, not once each', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    await c.wait(200);
    const before = c.workers[0]!.count('grown');
    for (let i = 0; i < 20; i++) { c.add('a', said(`B${i}`)); await c.fire('a'); }
    expect(c.workers[0]!.count('grown') - before).toBe(1);
    await c.wait(50);
    expect(c.workers[0]!.count('grown') - before).toBe(2);
    expect(c.heard(1).flatMap(grew)).toEqual(Array.from({ length: 20 }, (_, i) => `B${i}`));
  });

  test('news from atelierd is enough, and so is time', async () => {
    const c = setup({ watch: false });
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    await c.wait(100);
    c.add('a', said('Two')); c.list('t1', 'a'); await c.settle();
    expect(c.heard(1).map(grew)).toEqual([['Two']]);
    // The same list again says nothing new.
    const reads = c.workers[0]!.count('grown');
    await c.wait(100);
    c.hub.terminals([...c.terminals.values()]); await c.settle();
    expect(c.workers[0]!.count('grown')).toBe(reads);
    c.add('a', said('Three')); await c.wait(2000);
    expect(c.heard(1).map(grew)).toEqual([['Three']]);
  });
});

describe('what its turns did', () => {
  /** An agent sent, whose transcript is `mb` megabytes long. */
  const sends = (session: string, mb: number) => {
    const folder = join(dir, session, 'subagents'); mkdirSync(folder, { recursive: true });
    const text = line({ type: 'assistant', uuid: 'l', timestamp: at(), message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(1e6) }] } });
    writeFileSync(join(folder, `agent-${session}.jsonl`), text.repeat(mb));
    return line({ type: 'assistant', uuid: `u-${session}`, timestamp: at(), message: { role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${session}`, name: 'Agent', input: { description: 'Look' } }] } })
      + line({ type: 'user', uuid: `r-${session}`, timestamp: at(), message: { role: 'user', content: [{ tool_use_id: `toolu_${session}`, type: 'tool_result', content: 'ok' }] }, toolUseResult: { isAsync: true, status: 'async_launched', agentId: session } });
  };

  test('what is told elsewhere is read on at once, a little at a time; not when nobody looks', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One') + sends('a', 18));
    await c.open(1, 't1');
    await c.wait(500);
    const reads = c.workers[0]!.count('grown');
    expect(reads).toBeGreaterThan(2);
    await c.wait(1000);
    expect(c.workers[0]!.count('grown')).toBe(reads);
    const b = setup();
    b.list('t1', 'a'); await b.open(1, 't1'); b.hub.close(1);
    // Another session is taken up even so: its work waits for somebody to look.
    b.write('b', said('Two') + sends('b', 18)); b.list('t1', 'b'); await b.wait(500);
    expect(b.workers[0]!.count('grown')).toBeLessThan(3);
  });

  test('a page of older turns is followed by what they did elsewhere', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', Array.from({ length: 45 }, (_, i) => said(`P${i}`)).join(''));
    const view = await c.open(1, 't1');
    await c.wait(300);
    const reads = c.workers[0]!.count('grown');
    await c.hub.older(1, 't1', 'a', view!.turns[0]!.id); await c.wait(50);
    expect(c.workers[0]!.count('grown')).toBe(reads + 1);
  });

  test('a turn far from the end, and the ones after it: for a window that has the conversation, each followed by what they did elsewhere', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', Array.from({ length: 90 }, (_, i) => said(`P${i}`)).join(''));
    await c.open(1, 't1');
    await c.wait(300);
    const reads = () => c.workers[0]!.count('grown'), before = reads();
    const page = await c.hub.around(1, 't1', 'a', 'p-P20'); await c.wait(50);
    expect([texts(page!.turns), page!.older, reads()]).toEqual([Array.from({ length: 20 }, (_, i) => `P${10 + i}`), true, before + 1]);
    await c.wait(300);
    const next = await c.hub.newer(1, 't1', 'a', page!.turns.at(-1)!.id); await c.wait(50);
    expect([texts(next!.turns)?.[0], reads()]).toEqual(['P30', before + 2]);
    expect(texts((await c.hub.around(1, 't1', 'a', 'p-P20', 'a-P20'))!.turns)).toContain('P20');
    expect([await c.hub.around(1, 't1', 'a', 'nobody'), await c.hub.around(1, 't1', 'b', 'p-P20'), await c.hub.around(2, 't1', 'a', 'p-P20'), await c.hub.newer(2, 't1', 'a', 'p-P20')]).toEqual([null, null, null, null]);
  });

  test('words are looked for on behalf of a window that has the conversation, each window on its own; main reads none of it', async () => {
    const c = setup(), search = { id: 's1', words: 'to p', among: 'all' as const, cut: [] };
    c.list('t1', 'a'); c.write('a', Array.from({ length: 9000 }, (_, i) => said(`P${i}`)).join(''));
    await c.open(1, 't1'); await c.open(2, 't1');
    const one = await c.hub.find(1, 't1', 'a', search), other = await c.hub.find(2, 't1', 'a', search);
    expect([one!.done, one!.rows[0]!.item]).toEqual([false, 'a-P8999']);
    expect(other).toEqual(one);
    expect((await c.hub.find(1, 't1', 'a', search))!.rows[0]!.at).toBeLessThan(one!.rows.at(-1)!.at);
    expect([await c.hub.find(3, 't1', 'a', search), await c.hub.find(1, 't1', 'b', search), await c.hub.find(1, 't2', 'a', search)]).toEqual([null, null, null]);
    unlinkSync(join(dir, 'a.jsonl'));
    expect(await c.hub.find(1, 't1', 'a', { ...search, id: 's2' })).toBeNull();
  });

  test('files seen to change are passed on when there is news of them, and again to a thread that starts anew', async () => {
    const c = setup(), change = (path: string) => ({ path: `/Users/me/shop/${path}`, at: Date.now() });
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1'); await c.wait(3000);
    const passed = () => c.workers.at(-1)!.asked.flatMap((m) => (m.ask === 'grown' && m.changed ? [m.changed.map((x) => x.path.split('/').at(-1))] : []));
    expect(passed()).toEqual([]);
    c.changedFiles.set('a', [change('a.ts')]); await c.wait(6000);
    expect(passed()).toEqual([['a.ts']]);
    expect(c.heard(1)).toMatchObject([{ e: 'grown', patches: [{ turn: { did: { files: [{ path: '/Users/me/shop/a.ts' }] } }, items: [] }] }]);
    c.workers[0]!.die(); await c.wait(3000);
    expect([c.workers.length, passed()]).toEqual([2, [['a.ts']]]);
    // One not found there is no news either.
    c.changedFiles.set('a', []); await c.wait(3000);
    expect(passed()).toEqual([['a.ts'], []]);
  });
});

describe('the calls answered from the chat', () => {
  const one: Answered = { call: 'toolu_1', a: 'once', from: 'chat', at: START }, two: Answered = { call: 'toolu_2', a: 'no', from: 'chat', at: START };
  const call = (n: number) => line({ type: 'assistant', uuid: `u${n}`, timestamp: at(), message: { id: `m${n}`, role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${n}`, name: 'Bash', input: { command: 'make' } }] } });
  /** What the thread was told of them, with each thing it was asked. */
  const passed = (c: ReturnType<typeof setup>) => c.workers.at(-1)!.asked.flatMap((m) => ((m.ask === 'open' || m.ask === 'grown') && m.answered ? [[m.ask, ...m.answered.map((x) => x.call)]] : []));
  const rows = (e: ChatEvent | undefined) => patches(e).flatMap((p) => p.items.flatMap((i) => (i.k === 'tool' ? [`${i.id} ${i.decision?.yes ?? '-'}`] : [])));

  test('are said to be from the first page on; later ones as soon as they are answered, and once', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One') + call(1)); c.answered.set('a', [one]);
    const view = await c.open(1, 't1');
    expect(view!.turns.at(-1)!.items.at(-1)).toMatchObject({ id: 'toolu_1', decision: { by: 'you', yes: 'once' } });
    c.add('a', call(3)); await c.wait(5000);
    expect([passed(c), c.heard(1).map(rows)]).toEqual([[['open', 'toolu_1']], [['toolu_3 -']]]);
    // It is on its row at once: nothing is written before the command has run.
    c.answered.set('a', [one, { ...two, call: 'toolu_3', a: 'session' }]);
    c.hub.asked('t1', { n: 1, in: 'chat' });
    await c.wait(50);
    expect([passed(c), c.heard(1).map((e) => [e.e, ...rows(e)])]).toEqual([[['open', 'toolu_1'], ['grown', 'toolu_1', 'toolu_3']], [['asks'], ['grown', 'toolu_3 session']]]);
    // Answered elsewhere, the transcript tells.
    const reads = c.workers[0]!.count('grown');
    c.hub.asked('t1', { n: 2, in: 'terminal' }); c.hub.asked('t1');
    await c.wait(100);
    expect(c.workers[0]!.count('grown') - reads).toBe(0);
    await c.wait(5000);
    expect([c.workers[0]!.count('grown') - reads > 1, passed(c).length]).toEqual([true, 2]);
  });

  test('are the ones of its own session, and told again to a thread that starts anew', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One') + call(1)); c.answered.set('a', [one]); c.answered.set('b', [two]);
    await c.open(1, 't1'); await c.wait(3000);
    c.workers[0]!.die(); await c.wait(3000);
    expect([c.workers.length, passed(c)]).toEqual([2, [['open', 'toolu_1']]]);
    c.list('t1', 'b'); c.write('b', cleared() + said('Two') + call(2)); await c.wait(3000);
    expect(passed(c)).toEqual([['open', 'toolu_1'], ['open', 'toolu_2']]);
  });
});

describe('the messages that wait in a terminal', () => {
  const two: Pending = { key: 'k', text: 'Two', as: 'words', images: [], is: 'going' };

  test('are in a window’s view, and told with what was read that changed them', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.waits.are = [two];
    const view = await c.open(1, 't1');
    expect([view!.pending, c.waits.read]).toEqual([[two], [[[], [], 'afresh'], [['One'], null]]]);
    await c.wait(100);
    expect(c.heard(1)).toEqual([]);
    c.waits.read.length = 0;
    // Its row in Claude Code's line: no turn has anything new.
    c.add('a', inLine('enqueue', 'Two')); c.waits.next = [{ ...two, is: 'step' }]; await c.changed('a');
    expect([c.waits.read, c.heard(1)]).toEqual([[[[], ['Two']]], [{ terminalId: 't1', e: 'grown', key: 'a', seq: view!.seq + 1, patches: [], pending: [{ ...two, is: 'step' }] }]]);
    // It leaves the line and is in the conversation, at once.
    c.add('a', inLine('dequeue') + said('Two')); c.waits.next = []; await c.changed('a');
    const [e, ...more] = c.heard(1);
    expect([more, grew(e), e?.e === 'grown' && e.pending, c.waits.read.at(-1)]).toEqual([[], ['Two'], [], [['Two'], ['in Two']]]);
    c.add('a', said('Three')); await c.changed('a');
    expect(c.heard(1).map((x) => [grew(x), 'pending' in x])).toEqual([[['Three'], false]]);
  });

  test('that change by themselves are told after all that happened before', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.bridge('t1', true);
    c.hub.waits('t1');
    const { seq } = (await c.open(1, 't1'))!;
    await c.wait(100); c.heard(1);
    c.hub.said('t1', [{ t: 'state', status: 'busy' }]);
    c.waits.are = [two]; c.hub.waits('t1');
    expect(c.heard(1)).toMatchObject([{ e: 'live', seq: seq + 1 }, { terminalId: 't1', e: 'pending', key: 'a', seq: seq + 2, pending: [two] }]);
    c.waits.are = []; c.hub.waits('t1');
    expect((await c.open(2, 't1'))!).toMatchObject({ seq: seq + 3, pending: [] });
  });

  test('one that a new window’s turns show to be there already: the others hear of it', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.waits.are = [two];
    await c.open(1, 't1');
    await c.wait(100); c.heard(1);
    c.waits.next = [];
    expect((await c.open(2, 't1'))!.pending).toEqual([]);
    expect([c.heard(1), c.heard(2)]).toMatchObject([[{ e: 'pending', pending: [] }], []]);
  });

  test('the prompt that a stop took back is known from there when no bridge has told of one', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.waits.undone = 'p-One';
    expect((await c.open(1, 't1'))!.live.undone).toBe('p-One');
    c.bridge('t1', true);
    c.hub.said('t1', [{ t: 'turn', id: 'T', line: 'p-Two' }, { t: 'end', how: 'aborted', ms: 5 }, { t: 'box', by: 'engine' }]);
    expect((await c.open(2, 't1'))!.live.undone).toBe('p-Two');
  });

  test('one that began the conversation: the turn it became and what waits now are told at once, after all that happened before', async () => {
    const c = setup();
    c.list('t1', 'a'); c.bridge('t1', true); c.waits.are = [two];
    const { seq } = (await c.open(1, 't1'))!;
    await c.wait(100); c.heard(1);
    // Its file is there from the first message on; its bridge tells of it in the same moment.
    c.write('a', said('Two')); c.waits.next = [];
    c.hub.said('t1', [{ t: 'state', status: 'busy' }]);
    c.list('t1', 'a'); await c.settle();
    expect(c.heard(1)).toMatchObject([{ e: 'live', seq: seq + 1 }, { e: 'view', view: { seq: seq + 2, live: { status: 'busy' }, pending: [], turns: [{ prompt: { text: 'Two' } }] } }]);
  });

  test('since when Claude rests goes with the next read, and only then', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One') + inLine('enqueue', 'Never'));
    await c.open(1, 't1');
    await c.wait(100);
    const told = () => c.workers[0]!.asked.flatMap((m) => (m.ask === 'grown' ? ['rested' in m ? m.rested : '-'] : []));
    expect(told()).toEqual(['-']);
    c.waits.rested = Date.now() + 100; c.waits.next = []; await c.wait(2000);
    expect([told().slice(1), c.waits.read.at(-1), c.heard(1)]).toMatchObject([[START + 200], [[], ['never Never']], [{ e: 'grown', patches: [], pending: [] }]]);
  });

  test('since when nobody is at work on it goes with every read: a turn cut short with its session is told as that', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One') + said('Two').split('\n').slice(0, 2).join('\n') + '\n');
    expect((await c.open(1, 't1'))!.turns.map((t) => t.end?.how)).toEqual(['done', undefined]);
    await c.wait(2100);
    expect(c.heard(1)).toEqual([]);
    c.waits.rests = Date.now(); await c.wait(2000);
    expect(c.heard(1)).toMatchObject([{ e: 'grown', patches: [{ turn: { prompt: { text: 'Two' }, end: { how: 'lost' } }, items: [] }] }]);
    await c.wait(6000);
    expect(c.heard(1)).toEqual([]);
    // Known as its conversation is opened, it is on the first page.
    c.list('t2', 'b'); c.write('b', said('One').split('\n').slice(0, 2).join('\n') + '\n'); c.waits.rests = Date.now();
    expect((await c.open(1, 't2'))!.turns.map((t) => t.end?.how)).toEqual(['lost']);
  });

  test('what is in line in a session as it is opened: another conversation, or one that goes on', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One') + inLine('enqueue', 'Two')); c.waits.next = [two];
    expect((await c.open(1, 't1'))!.pending).toEqual([two]);
    await c.wait(3000); c.heard(1); c.waits.read.length = 0;
    c.write('b', cleared() + inLine('enqueue', 'Three')); c.waits.next = [{ ...two, text: 'Three' }];
    c.list('t1', 'b'); await c.settle();
    expect([c.waits.read, c.heard(1)]).toMatchObject([[[[], null, 'before'], [[null], ['Three'], 'afresh']], [{ e: 'grown', key: 'a', pending: [{ text: 'Three' }] }]]);
    c.write('c', said('C') + inLine('enqueue', 'Four')); c.waits.next = [{ ...two, text: 'Four' }];
    await c.wait(61_000); c.heard(1); c.waits.read.length = 0;
    c.list('t1', 'c'); await c.settle();
    expect([c.waits.read.slice(0, 2), c.heard(1)]).toMatchObject([[[[], null, 'before'], [[], ['Four'], 'afresh']], [{ e: 'view', view: { key: 'c', pending: [{ text: 'Four' }] } }]]);
  });
});

test('what Claude asks is in a window’s view, and told each time it is another, after all that happened before', async () => {
  const c = setup(), ask = (n: number): Ask => ({ n, at: START, who: null, by: 'line', k: 'something' });
  c.list('t1', 'a'); c.write('a', said('One')); c.bridge('t1', true);
  c.asked.are = [ask(1), ask(2)];
  // Nobody has its conversation open.
  c.hub.asked('t1');
  const { seq, asks } = (await c.open(1, 't1'))!;
  expect(asks).toEqual([ask(1), ask(2)]);
  await c.wait(100); c.heard(1);
  c.hub.said('t1', [{ t: 'state', status: 'busy' }]);
  c.asked.are = [ask(2)]; c.hub.asked('t1', { n: 1, in: 'terminal' });
  expect(c.heard(1)).toMatchObject([{ e: 'live', seq: seq + 1 }, { terminalId: 't1', e: 'asks', key: 'a', seq: seq + 2, asks: [ask(2)], was: { n: 1, in: 'terminal' } }]);
  c.asked.are = [ask(2), ask(3)]; c.hub.asked('t1');
  expect(c.heard(1)).toEqual([{ terminalId: 't1', e: 'asks', key: 'a', seq: seq + 3, asks: [ask(2), ask(3)] }]);
  expect(await c.open(2, 't1')).toMatchObject({ seq: seq + 3, asks: [ask(2), ask(3)] });
});

test('what a terminal asks is looked for while a window shows its conversation, among the calls Claude made', async () => {
  const c = setup(), call = `${JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'make' } }] } })}\n`;
  c.list('t1', 'a'); c.write('a', said('One') + call);
  expect([c.hub.shows('t1'), await c.hub.calls('t1'), c.asked.shown, c.workers.length]).toEqual([false, [], [], 0]);
  await c.open(1, 't1');
  expect(c.asked.shown).toEqual(['t1 true']);
  expect([c.hub.shows('t1'), await c.hub.calls('t1'), c.hub.shows('t2'), await c.hub.calls('t2')]).toEqual([true, [{ id: 'toolu_1', tool: 'Bash', input: { command: 'make' } }], false, []]);
  c.hub.close(1, 't1');
  expect(c.hub.shows('t1')).toBe(false);
  // Shown, with nothing written of it yet.
  c.list('t3', 'c');
  await c.open(1, 't3');
  expect([c.hub.shows('t3'), await c.hub.calls('t3')]).toEqual([true, []]);
});

describe('the session of a terminal changes', () => {
  test('/clear: what was said before stays, and older turns go on into it', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', Array.from({ length: 50 }, (_, i) => said(`A${i}`)).join(''));
    const view = await c.open(1, 't1');
    await c.wait(3000);
    // SessionEnd, then SessionStart: for a moment there is no session.
    c.list('t1', null); await c.settle();
    c.write('b', cleared()); c.list('t1', 'b'); await c.settle();
    expect(c.heard(1)).toMatchObject([{ e: 'grown', key: 'a', patches: [{ begins: true, items: [{ note: { t: 'clear' } }] }] }]);
    c.add('b', said('B')); await c.changed('b');
    expect(c.heard(1).map(grew)).toEqual([['B']]);
    const older = await c.hub.older(1, 't1', 'a', view!.turns[0]!.id);
    expect(texts(older!.turns)).toEqual(Array.from({ length: 10 }, (_, i) => `A${i}`));
    // Another window has all of it too.
    const second = await c.open(2, 't1');
    expect(second).toMatchObject({ key: 'a', older: true });
    expect(texts(second!.turns)).toEqual([null, 'B']);
  });

  test('another conversation, resumed there, is another view', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A')); c.write('b', said('B'));
    const before = await c.open(1, 't1');
    await c.wait(60_000);
    c.list('t1', 'b'); await c.settle();
    const [e, ...more] = c.heard(1);
    expect(more).toEqual([]);
    expect(e).toMatchObject({ e: 'view', view: { key: 'b', older: false, seq: before!.seq + 1 } });
    expect(e?.e === 'view' && texts(e.view.turns)).toEqual(['B']);
    c.add('a', said('A2')); c.add('b', said('B2')); await c.wait(2000);
    expect(c.heard(1).map(grew)).toEqual([['B2']]);
    expect(await c.hub.older(1, 't1', 'a', 'p-A')).toBeNull();
  });

  test('what the one before said last is read before another is opened: what waited there may have gone in as it ended', async () => {
    const c = setup({ watch: false });
    c.list('t1', 'a'); c.write('a', said('One')); c.write('b', said('Else'));
    await c.open(1, 't1'); await c.wait(500);
    c.heard(1); c.waits.read.length = 0;
    // Nothing said that more was written there; and somebody's own /resume took its place.
    c.add('a', said('Two')); c.waits.next = [];
    c.list('t1', 'b'); await c.wait(50);
    expect(c.waits.read.slice(0, 2)).toEqual([[['Two'], null, 'before'], [[], [], 'afresh']]);
    const [end, view, ...more] = c.heard(1);
    expect([grew(end), end, view, more]).toMatchObject([['Two'], { e: 'grown', key: 'a', pending: [] }, { e: 'view', view: { key: 'b' } }, []]);
    // With nothing more in it, or gone, only the other is told.
    for (const gone of [false, true]) {
      if (gone) unlinkSync(c.fileOf('b'));
      c.list('t1', gone ? 'a' : 'b'); c.list('t1', gone ? 'a' : 'c'); c.write('c', said('Third'));
      await c.wait(300);
      expect([gone, c.heard(1)]).toMatchObject([gone, [{ e: 'view', view: { key: gone ? 'a' : 'c' } }]]);
    }
  });

  test('one left by a command that was in line is read once that has left: it is written a moment after the other began', async () => {
    const c = setup({ watch: false });
    c.list('t1', 'a'); c.write('a', said('One') + inLine('enqueue') + inLine('enqueue', 'Two')); c.write('b', said('Else'));
    await c.open(1, 't1'); await c.wait(500);
    c.heard(1); c.waits.read.length = 0;
    c.list('t1', 'b'); await c.wait(100);
    expect([c.waits.read.at(-1), c.workers[0]!.count('open'), c.heard(1)]).toEqual([[[], null, 'before'], 1, []]);
    c.waits.read.length = 0;
    c.add('a', inLine('remove', 'Two') + inLine('dequeue') + said('Two')); await c.wait(50);
    expect(c.waits.read.slice(0, 2)).toEqual([[['Two'], ['in Two', 'in null'], 'before'], [[], [], 'afresh']]);
    const [end, view, ...more] = c.heard(1);
    expect([grew(end), view, more]).toMatchObject([['Two'], { e: 'view', view: { key: 'b' } }, []]);
  });

  test('but not for long: the other is there half a second later whatever is still in line', async () => {
    for (const row of [undefined, 'Two']) {
      const c = setup({ watch: false });
      c.list('t1', 'a'); c.write('a', said('One') + inLine('enqueue', row)); c.write('b', said('Else'));
      await c.open(1, 't1'); await c.wait(500); c.heard(1);
      c.list('t1', 'b'); await c.wait(450);
      expect([row, c.heard(1).length]).toEqual([row, row === undefined ? 0 : 1]);
      await c.wait(100);
      expect([row, c.heard(1)]).toMatchObject([row, row === undefined ? [{ e: 'view', view: { key: 'b' } }] : []]);
      c.hub.close(1, 't1');
    }
  });

  test('what is being read of one as another takes its place is from before that too', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.write('b', said('Else')); c.write('c', said('Third'));
    await c.open(1, 't1'); await c.wait(500);
    /** Another session is there as soon as the thread is asked that. */
    const then = async (ask: 'open' | 'last' | 'grown', session: string) => {
      const w = c.workers[0]!, post = w.postMessage.bind(w);
      w.postMessage = (m) => { post(m); if (m.ask === ask) { w.postMessage = post; c.list('t1', session); } };
      await c.wait(500);
    };
    c.waits.read.length = 0;
    c.add('a', said('Two')); c.watches.get(c.fileOf('a'))!(); await then('grown', 'b');
    const last = [[], null, 'before'];
    expect(c.waits.read).toEqual([[['Two'], null, 'before'], last, [[], [], 'afresh'], [['Else'], null], [[], null]]);
    // Its file is only being opened, or its last turns read, when a third one is there already.
    for (const ask of ['open', 'last'] as const) {
      c.list('t1', 'a'); await c.wait(500);
      c.waits.read.length = 0;
      c.list('t1', 'b'); await then(ask, 'c');
      expect([ask, c.waits.read]).toEqual([ask, [last, [[], [], ask === 'open' ? 'before' : 'afresh'], [['Else'], null, 'before'], last, [[], [], 'afresh'], [['Third'], null], [[], null]]]);
    }
    // With none there for now it is still that one's.
    c.waits.read.length = 0;
    c.list('t1', null); c.add('c', said('Last')); await c.changed('c');
    expect(c.waits.read).toEqual([[['Last'], null]]);
  });

  test('one cleared in another terminal, while this one was still at work, is another view', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A'));
    await c.open(1, 't1');
    await c.wait(5000); c.write('b', cleared()); c.add('b', said('B'));
    await c.wait(5000); c.list('t1', 'a');
    await c.wait(5000); c.heard(1); c.list('t1', 'b'); await c.settle();
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { key: 'b', older: false } }]);
  });

  test('/clear twice, nothing said and nothing written in between: it still goes on from what was said', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A'));
    await c.open(1, 't1');
    await c.wait(3000); c.list('t1', 'b'); await c.wait(100);
    c.write('c', cleared()); c.list('t1', 'c'); await c.settle();
    expect(c.heard(1)).toMatchObject([{ e: 'grown', key: 'a', patches: [{ items: [{ note: { t: 'clear' } }] }] }]);
    // Of the one in between nothing was open to be read to its end.
    expect(c.workers[0]!.asked.flatMap((m) => (m.ask === 'grown' && m.path !== c.fileOf('a') ? [m.path] : []))).toEqual([]);
  });

  test('/clear whose file comes late: a new view, that still has what was said before', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A'));
    await c.open(1, 't1');
    await c.wait(3000); c.list('t1', 'b'); const clear = cleared(); await c.wait(800);
    c.write('b', clear); await c.wait(300);
    const [empty, view, ...more] = c.heard(1);
    expect(more).toEqual([]);
    expect(empty).toMatchObject({ e: 'view', view: { key: 'b', turns: [] } });
    expect(view).toMatchObject({ e: 'view', view: { key: 'b', older: true } });
    expect(texts((await c.hub.older(1, 't1', 'b', view?.e === 'view' ? view.view.turns[0]!.id : ''))!.turns)).toEqual(['A']);
  });

  test("another one that can't be read says so in the place of the one before", async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A')); symlinkSync(c.fileOf('a'), c.fileOf('b'));
    await c.open(1, 't1');
    c.list('t1', 'b'); await c.wait(100);
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { key: 'b', turns: [], unreadable: true } }]);
  });

  test('a new one with nothing said yet: the one before leaves its place after a moment, and the first words come as soon as written', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A'));
    await c.open(1, 't1');
    c.list('t1', null); await c.wait(60_000);
    // Claude has quit: what was said is still there to read.
    expect(c.heard(1)).toEqual([]);
    c.list('t1', 'b'); await c.wait(200);
    expect(c.heard(1)).toEqual([]);
    await c.wait(600);
    expect(c.heard(1)).toEqual([{ terminalId: 't1', e: 'view', view: { key: 'b', seq: expect.any(Number), live: NOT_LIVE, pending: [], asks: [], turns: [], older: false } }]);
    // Looked for often at first, then now and then.
    const looked = c.workers[0]!.count('open');
    await c.wait(60_000);
    expect(c.workers[0]!.count('open') - looked).toBeLessThan(50);
    expect(c.heard(1)).toEqual([]);
    c.list('t1', 'b'); c.write('b', said('B')); await c.wait(300);
    const [e, ...more] = c.heard(1);
    expect(more).toEqual([]);
    expect(e?.e === 'view' && [e.view.key, texts(e.view.turns)]).toEqual(['b', ['B']]);
  });

  test('opened before anything is written: an empty one, then its turns', async () => {
    const c = setup();
    c.list('t1', 'a');
    expect(await c.open(1, 't1')).toMatchObject({ key: 'a', turns: [], older: false });
    c.write('a', said('One')); await c.wait(2000);
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { key: 'a', turns: [{ prompt: { text: 'One' } }] } }]);
  });

  test('the same one again, resumed after Claude quit, just goes on', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    c.list('t1', null); await c.wait(5000);
    c.add('a', said('Two')); c.list('t1', 'a'); await c.settle();
    expect(c.heard(1).map(grew)).toEqual([['Two']]);
  });
});

describe('the file', () => {
  test('written anew it is read again: the same conversation, all of it', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    copyFileSync(c.fileOf('a'), `${c.fileOf('a')}.new`); appendFileSync(`${c.fileOf('a')}.new`, said('Two')); renameSync(`${c.fileOf('a')}.new`, c.fileOf('a'));
    await c.changed('a');
    const [e, ...more] = c.heard(1);
    expect(more).toEqual([]);
    expect(e?.e === 'view' && [e.view.key, texts(e.view.turns)]).toEqual(['a', ['One', 'Two']]);
    // The system tells of the file it was asked about, and that one is gone.
    expect(c.watched).toHaveLength(2);
  });

  test('moved, it goes on as it was', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    const from = c.fileOf('a'), to = join(dir, 'worktree-a.jsonl');
    renameSync(from, to); c.paths.set('a', to);
    c.add('a', said('Two')); await c.wait(2000);
    expect(c.heard(1).map(grew)).toEqual([['Two']]);
    // The new place is the one watched.
    expect([...c.watches.keys()]).toEqual([to]);
  });

  test('gone for a while: what was read stays, and it goes on once back', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    const file = c.fileOf('a');
    renameSync(file, `${file}.away`); await c.changed('a'); await c.wait(3000);
    expect(c.heard(1)).toEqual([]);
    renameSync(`${file}.away`, file); c.add('a', said('Two')); await c.wait(2000);
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { key: 'a', turns: [{}, { prompt: { text: 'Two' } }] } }]);
  });

  test("one that can't be read says so, once; and comes when it can", async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('real', said('One')); symlinkSync(c.fileOf('real'), c.fileOf('a'));
    expect(await c.open(1, 't1')).toMatchObject({ key: 'a', turns: [], unreadable: true });
    await c.wait(10_000);
    expect(c.heard(1)).toEqual([]);
    unlinkSync(c.fileOf('a')); c.write('a', said('One')); await c.wait(2000);
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { turns: [{ prompt: { text: 'One' } }] } }]);
    unlinkSync(c.fileOf('a')); symlinkSync(c.fileOf('real'), c.fileOf('a')); await c.wait(10_000);
    expect(c.heard(1)).toMatchObject([{ e: 'unreadable', key: 'a' }]);
  });
});

describe('windows come and go', () => {
  test('nobody looks: nothing is read, a minute is kept, then all of it goes', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    c.hub.close(1, 't1');
    const reads = c.workers[0]!.asked.length;
    c.add('a', said('Two')); await c.wait(100); c.list('t1', 'a'); await c.wait(30_000);
    expect([c.workers[0]!.asked.length - reads, c.watches.size, c.heard(1).length]).toEqual([0, 0, 0]);
    // Back within the minute: what was written meanwhile is there, and nothing was read again.
    expect(texts((await c.open(1, 't1'))!.turns)).toEqual(['One', 'Two']);
    await c.wait(61_000); c.add('a', said('Three')); await c.changed('a');
    expect(c.heard(1).map(grew)).toEqual([['Three']]);
    expect(c.workers[0]!.count('open')).toBe(1);
    c.hub.close(1, 't1'); await c.wait(61_000);
    expect(c.workers[0]!.dead).toBe(true);
    expect(texts((await c.open(1, 't1'))!.turns)).toEqual(['One', 'Two', 'Three']);
    expect(c.workers).toHaveLength(2);
  });

  test('one of two windows leaves: the other still hears', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.list('t2', 'b'); c.write('b', said('One'));
    await c.open(1, 't1'); await c.open(2, 't1'); await c.open(2, 't2');
    c.hub.close(2, 't1');
    c.add('a', said('Mine')); c.add('b', said('Yours')); await c.wait(2000);
    expect([c.heard(1).map(grew), c.heard(2).map((e) => [e.e === 'grown' && e.terminalId, grew(e)])]).toEqual([[['Mine']], [['t2', ['Yours']]]]);
    // The whole window.
    c.hub.close(2);
    c.add('a', said('Two')); c.add('b', said('Two')); await c.wait(2000);
    expect([c.heard(1).map(grew), c.heard(2)]).toEqual([[['Two']], []]);
    await c.wait(61_000);
    expect(c.workers[0]!.asked.filter((m) => m.ask === 'close').map((m) => m.chat)).toEqual(['t2']);
    expect(c.workers[0]!.dead).toBe(false);
  });

  test('one that leaves before its answer has nothing left behind', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    const view = c.hub.open(1, 't1');
    c.hub.close(1, 't1');
    await c.settle();
    expect(await view).toBeNull();
    c.add('a', said('Two')); await c.wait(3000);
    expect([c.heard(1), c.watches.size]).toEqual([[], 0]);
    await c.wait(60_000);
    expect(c.workers[0]!.dead).toBe(true);
  });

  test('back where it was in the middle of it: the turns from there on', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', Array.from({ length: 70 }, (_, i) => said(`A${i}`)).join(''));
    const view = await c.open(1, 't1');
    await c.hub.older(1, 't1', 'a', view!.turns[0]!.id);
    c.hub.close(1, 't1');
    const back = c.hub.open(1, 't1', 'p-A12'); await c.settle();
    expect(texts((await back)!.turns)).toEqual(Array.from({ length: 58 }, (_, i) => `A${i + 12}`));
  });

  test('/clear while nobody looks is not lost', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A'));
    await c.open(1, 't1'); c.hub.close(1, 't1');
    c.write('b', cleared()); c.list('t1', 'b'); await c.settle();
    c.add('b', said('B')); await c.wait(1000);
    const view = await c.open(1, 't1');
    expect([view!.key, texts(view!.turns), view!.older]).toEqual(['a', [null, 'B'], true]);
  });

  test('/clear twice while nobody looks: what was said between the two is not lost either', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('A'));
    await c.open(1, 't1'); c.hub.close(1, 't1');
    await c.wait(1000); c.write('b', cleared()); c.list('t1', 'b'); await c.settle();
    c.add('b', said('B')); await c.wait(1000);
    c.write('c', cleared()); c.list('t1', 'c'); await c.settle();
    const view = await c.open(1, 't1'), b = await c.hub.older(1, 't1', 'a', view!.turns[0]!.id), a = await c.hub.older(1, 't1', 'a', b!.turns[0]!.id);
    expect([view!.turns, b!.turns, a!.turns].map(texts)).toEqual([[null], [null, 'B'], ['A']]);
  });

  test('one whose terminal closes before its answer: no thread is started for it, and none is left', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    const view = c.hub.open(2, 't1');
    c.terminals.clear(); c.hub.terminals([]);
    await c.settle();
    expect([await view, c.workers.map((w) => w.dead)]).toEqual([null, [true]]);
    await c.wait(3000);
    expect(c.workers).toHaveLength(1);
  });

  test('the chat is turned off: nothing more is read, and nothing is kept; turned on, a window has it all again', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    c.bridge('t1', true);
    c.hub.said('t1', [{ t: 'now', status: 'busy', mode: 'plan', turn: { id: 'T', line: 'p-One' }, step: { n: 1, blocks: [{ i: 0, kind: 'text', s: 'A secret' }] } }]);
    c.setting.on = false; c.hub.dispose();
    c.heard(1);
    c.add('a', said('Two')); await c.wait(3000); c.list('t1', 'a');
    expect([c.workers.map((w) => w.dead), c.watches.size, c.heard(1), c.hub.live('t1')]).toEqual([[true], 0, [], NOT_LIVE]);
    expect(await c.hub.whole(1, 't1', 'a', 'a-One')).toBeNull();
    c.setting.on = true;
    expect(texts((await c.open(1, 't1'))!.turns)).toEqual(['One', 'Two']);
    expect(c.workers).toHaveLength(2);
  });

  test('a terminal that closes takes its conversation with it', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    c.terminals.delete('t1'); c.hub.terminals([]); await c.settle();
    expect([c.workers[0]!.dead, c.watches.size]).toEqual([true, 0]);
    expect(await c.hub.older(1, 't1', 'a', 'p-One')).toBeNull();
    await c.wait(5000);
    expect(c.heard(1)).toEqual([]);
  });

  test('older turns, a whole row and a picture: only for a window that has that conversation open', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', Array.from({ length: 45 }, (_, i) => said(`A${i}`)).join('') + picture());
    const view = await c.open(1, 't1'), first = view!.turns[0]!.id;
    expect(texts((await c.hub.older(1, 't1', 'a', first))!.turns)).toEqual(['A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
    expect(await c.hub.whole(1, 't1', 'a', 'a-A44')).toMatchObject({ md: 'To A44.' });
    expect(await c.hub.image(1, 't1', 'a', 'pic:1')).toBe(`data:image/png;base64,${png}`);
    expect(await c.hub.image(1, 't1', 'a', 'pic:0')).toBeNull();
    for (const [wcId, id, key] of [[2, 't1', 'a'], [1, 't2', 'a'], [1, 't1', 'b']] as const) {
      expect([await c.hub.older(wcId, id, key, first), await c.hub.whole(wcId, id, key, 'a-A44'), await c.hub.image(wcId, id, key, 'pic:1')]).toEqual([null, null, null]);
    }
  });

  test('its prompts, however many: asked by whoever has that conversation open, and not looked at any further than that', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', Array.from({ length: 60 }, (_, i) => said(`A${i}`)).join(''));
    await c.open(1, 't1');
    await c.wait(5000);
    expect(c.workers[0]!.count('marks')).toBe(0);
    const first = await c.hub.marks(1, 't1', 'a');
    expect(first!.marks!.map((m) => m.words)).toEqual(Array.from({ length: 60 }, (_, i) => `A${i}`));
    expect(await c.hub.marks(1, 't1', 'a', first!.next!)).toEqual({ marks: null, changed: [], next: null });
    await c.wait(5000);
    expect(c.workers[0]!.count('marks')).toBe(2);
    for (const [wcId, id, key] of [[2, 't1', 'a'], [1, 't2', 'a'], [1, 't1', 'b']] as const) expect(await c.hub.marks(wcId, id, key)).toBeNull();
    expect(c.workers[0]!.count('marks')).toBe(2);
  });
});

describe('the reader dies', () => {
  test('another starts, once: the view comes back', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    c.add('a', said('Two')); c.workers[0]!.die(); await c.settle();
    expect(c.workers).toHaveLength(2);
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { key: 'a', turns: [{}, { prompt: { text: 'Two' } }] } }]);
    // Again at once: it isn't started over and over.
    c.workers[1]!.die(); await c.wait(10_000);
    expect(c.workers).toHaveLength(2);
    expect(c.heard(1)).toMatchObject([{ e: 'unreadable', key: 'a' }]);
    expect(await c.open(2, 't1')).toMatchObject({ unreadable: true });
    await c.wait(60_000);
    expect(c.workers).toHaveLength(3);
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { key: 'a' } }]);
  });

  test('one that gives no answer is stopped, and another takes its place', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1'); await c.wait(3000);
    c.workers[0]!.stuck = true;
    c.add('a', said('Two')); await c.changed('a');
    const asked = c.hub.whole(1, 't1', 'a', 'a-One');
    await c.wait(29_000);
    expect([c.workers.length, c.workers[0]!.dead, c.heard(1)]).toEqual([1, false, []]);
    await c.wait(1500);
    expect([c.workers.length, c.workers[0]!.dead, await asked]).toEqual([2, true, null]);
    expect(c.heard(1)).toMatchObject([{ e: 'view', view: { key: 'a', turns: [{}, { prompt: { text: 'Two' } }] } }]);
    // One that answers in time is left alone.
    await c.wait(120_000);
    expect([c.workers.length, c.workers[1]!.dead]).toEqual([2, false]);
    // Nor is anything waited for once all is over.
    c.workers[1]!.stuck = true;
    const last = c.hub.whole(1, 't1', 'a', 'a-One');
    await c.settle();
    c.hub.dispose();
    expect([await last, vi.getTimerCount()]).toEqual([null, 0]);
  });

  test('a question it was asked is answered with nothing', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    await c.open(1, 't1');
    const asked = c.hub.whole(1, 't1', 'a', 'a-One');
    c.workers[0]!.die();
    expect(await asked).toBeNull();
  });
});

describe("what a session's bridge tells", () => {
  test('is heard at once by who says what each session is at, whether a window shows its conversation or not', async () => {
    const c = setup();
    c.list('t1', 'a'); c.list('t2', 'b');
    c.write('a', said('One'));
    await c.open(1, 't1');
    c.hub.said('t2', [{ t: 'now', status: 'busy', turn: null, step: null }]);
    c.hub.said('t1', [{ t: 'now', status: 'idle', turn: null, step: null }]);
    expect(c.news).toEqual(['t2 busy', 't1 idle']);
    c.bridge('t2', false);
    expect(c.news.slice(2)).toEqual(['t2 idle']);
  });

  const now: FromBridge = { t: 'now', status: 'busy', mode: 'default', turn: { id: 'T', line: 'p-One' }, step: null };
  const words = (i: number, ...pieces: string[]): FromBridge[] => [{ t: 'block', i, kind: 'text' }, ...pieces.map((s): FromBridge => ({ t: 'text', i, s }))];
  const events = (e: ChatEvent | undefined): LiveEvent[] => (e?.e === 'live' ? e.events : []);
  const written = (live: LiveState | undefined) => live?.blocks.map((b) => (b.item?.k === 'text' ? b.item.md : b.item?.k ?? b.kind));
  /** What a window knows after its view and what it was told since. */
  const knows = (view: ChatView | null, told: ChatEvent[]) => told.flatMap(events).reduce(reduceLive, view!.live);

  test('without one: why', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.without.set('t1', 'old');
    expect((await c.open(1, 't1'))!.live).toEqual({ ...NOT_LIVE, bridge: 'old' });
    // Another reason since: Claude was started again, by hand.
    c.without.set('t1', 'restart'); c.list('t1', 'a');
    await c.wait(50);
    expect(c.heard(1).flatMap(events)).toEqual([{ at: START, t: 'gone', why: 'restart' }]);
    c.list('t1', 'a'); await c.wait(50);
    expect(c.heard(1).flatMap(events)).toEqual([]);
  });

  test('a window that comes in the middle of an answer has it so far, then piece by piece', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One'));
    c.bridge('t1', true); c.hub.said('t1', [now, { t: 'step', n: 1 }, ...words(0, 'The ', 'sum')]);
    const view = await c.open(1, 't1');
    expect(view!.live).toMatchObject({ bridge: 'on', status: 'busy', mode: 'default', turn: { id: 'T', line: 'p-One' }, step: { n: 1 } });
    expect(written(view!.live)).toEqual(['The sum']);
    await c.wait(100);
    expect(c.heard(1)).toEqual([]);
    c.hub.said('t1', [{ t: 'text', i: 0, s: ' is' }]);
    await c.wait(8);
    const [e, ...more] = c.heard(1);
    expect([e, more]).toEqual([{ terminalId: 't1', e: 'live', key: 'a', seq: view!.seq + 1, events: [{ at: START + 100, t: 'text', i: 0, s: ' is' }] }, []]);
    expect(written(knows(view, [e!]))).toEqual(['The sum is']);
  });

  test('what comes close together is told at once, and no longer than it has to be', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.bridge('t1', true);
    const view = await c.open(1, 't1');
    c.hub.said('t1', [now, { t: 'step', n: 1 }, ...words(0, 'The ', 'sum'), { t: 'row', n: 1, i: 0, id: 'u1' }]);
    c.hub.said('t1', [{ t: 'block', i: 1, kind: 'tool', tool: 'Bash', id: 'c1' }, { t: 'text', i: 1, s: '{"command":"npm test",' }]);
    await vi.advanceTimersByTimeAsync(7);
    expect(c.heard(1)).toEqual([]);
    c.hub.said('t1', [{ t: 'text', i: 1, s: '"description":"Run the tests"}' }]);
    await vi.advanceTimersByTimeAsync(1);
    const told = c.heard(1);
    expect(told).toHaveLength(1);
    expect(events(told[0]).map((e) => e.t)).toEqual(['now', 'turn', 'step', 'block', 'text', 'row', 'call', 'part', 'part']);
    // What was said again of the same thing is there once: when it began, and what it is now.
    expect(events(told[0])[4]).toMatchObject({ s: 'The sum' });
    expect(events(told[0])[6]).toMatchObject({ at: START, item: { title: 'Run the tests', what: { command: 'npm test' } } });
    expect(knows(view, told)).toEqual((await c.open(2, 't1'))!.live);
  });

  test('in the order it happened: what waits to be told goes before anything else that is', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.bridge('t1', true); c.hub.said('t1', [now, { t: 'step', n: 1 }, ...words(0, 'The')]);
    const view = await c.open(1, 't1');
    await c.wait(100);
    c.add('a', said('Two')); c.watches.get(c.fileOf('a'))!();
    c.hub.said('t1', [{ t: 'text', i: 0, s: ' sum' }]);
    await c.settle();
    const told = c.heard(1);
    expect(told.map((e) => [e.e, 'seq' in e ? e.seq : null])).toEqual([['live', view!.seq + 1], ['grown', view!.seq + 2]]);
    // A window that comes now has it in its view, and isn't told it again; the one that was there is.
    c.hub.said('t1', [{ t: 'text', i: 0, s: ' is' }]);
    const second = await c.open(2, 't1');
    expect([written(second!.live), second!.seq]).toEqual([['The sum is'], view!.seq + 3]);
    await c.wait(50);
    expect([c.heard(1).map((e) => e.e), c.heard(2)]).toEqual([['live'], []]);
    // Another conversation: its view has all that was told until then.
    c.hub.said('t1', [{ t: 'text', i: 0, s: ' 3' }]);
    c.write('b', cleared()); c.list('t1', 'b'); await c.wait(50);
    const views = c.heard(1);
    expect(views.map((e) => e.e)).toEqual(['live', 'grown']);
  });

  test('its line is cut: what came stays; it comes back with how things stand', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.bridge('t1', true); c.hub.said('t1', [now, { t: 'step', n: 1 }, ...words(0, 'The su')]);
    const view = await c.open(1, 't1');
    c.bridge('t1', false); await c.wait(50);
    const cut = knows(view, c.heard(1));
    expect([cut.bridge, written(cut), cut.blocks[0]!.to, cut.turn]).toEqual(['away', ['The su'], START, null]);
    c.bridge('t1', true); await c.wait(50);
    expect(c.heard(1)).toEqual([]);
    c.hub.said('t1', [{ ...now, step: { n: 1, blocks: [{ i: 0, kind: 'text', s: 'The sum is 3' }] } } as FromBridge, { t: 'text', i: 0, s: '.' }]);
    expect(written((await c.open(2, 't1'))!.live)).toEqual(['The sum is 3.']);
  });

  test('another conversation in the terminal has nothing of the one before; what its Claude writes already it has', async () => {
    const c = setup(), row = { t: 'row', n: 1, i: 0, id: 'u1' } as const;
    c.list('t1', 'a'); c.write('a', said('One')); c.bridge('t1', true); c.hub.said('t1', [now, { t: 'step', n: 1 }, ...words(0, 'Mine.'), row, { t: 'end', how: 'answer', ms: 5 }]);
    expect(written((await c.open(1, 't1'))!.live)).toEqual(['Mine.']);
    // Cleared, it goes on.
    c.write('b', cleared()); c.list('t1', 'b'); await c.wait(50);
    expect(written(c.hub.live('t1'))).toEqual(['Mine.']);
    c.write('z', said('Zeta')); c.hub.said('t1', [{ t: 'turn', id: 'Z', line: 'p-z' }, { t: 'step', n: 2 }, ...words(0, 'Its own')]); c.heard(1);
    c.list('t1', 'z'); await c.wait(50);
    const view = c.heard(1).find((e) => e.e === 'view');
    expect([view?.e === 'view' && view.view.key, view?.e === 'view' && written(view.view.live), written(c.hub.live('t1'))]).toEqual(['z', ['Its own'], ['Its own']]);
    // Nothing said in it yet, or not to be read.
    c.hub.said('t1', [{ ...row, n: 2 }, { t: 'end', how: 'answer', ms: 5 }]);
    c.list('t1', 'y'); await c.wait(1000);
    expect(written(c.hub.live('t1'))).toEqual([]);
    c.hub.said('t1', [{ t: 'turn', id: 'Y', line: 'p-y' }, { t: 'step', n: 3 }, ...words(0, 'More'), { ...row, n: 3 }, { t: 'end', how: 'answer', ms: 5 }]);
    c.write('real', said('X')); symlinkSync(c.fileOf('real'), c.fileOf('x')); c.list('t1', 'x'); await c.wait(1000);
    expect([written(c.hub.live('t1')), c.heard(1).at(-1)]).toMatchObject([[], { e: 'view', view: { key: 'x', unreadable: true } }]);
  });

  test('each terminal its own; with nobody there nothing is told, and nothing is lost', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', said('One')); c.list('t2', 'b'); c.write('b', said('One'));
    c.bridge('t1', true); c.bridge('t2', true);
    await c.open(1, 't1'); await c.open(2, 't2'); c.hub.close(2, 't2');
    c.hub.said('t1', [now, { t: 'step', n: 1 }, ...words(0, 'Mine')]); c.hub.said('t2', [now, { t: 'step', n: 1 }, ...words(0, 'Yours')]);
    await c.wait(50);
    expect([c.heard(1).length, c.heard(2)]).toEqual([1, []]);
    expect([written(c.hub.live('t1')), written(c.hub.live('t2')), written((await c.open(2, 't2'))!.live)]).toEqual([['Mine'], ['Yours'], ['Yours']]);
    // A terminal that closes takes it with it.
    c.terminals.delete('t2'); c.hub.terminals([...c.terminals.values()]);
    expect(c.hub.live('t2')).toEqual(NOT_LIVE);
  });

  describe('the API doesn’t answer', () => {
    const line = (label: string, s: number, n: number) => ['❯ Go on', `✻ ${label} · retrying in ${s}s · attempt ${n}/10`, '❯ '];
    const start = async () => {
      const c = setup();
      c.list('t1', 'a'); c.write('a', said('One')); c.bridge('t1', true); c.hub.said('t1', [now, { t: 'step', n: 1 }]);
      const view = await c.open(1, 't1');
      const retry = async (n: number, ms: number) => { c.hub.said('t1', [{ t: 'retry', n }, { t: 'step', n: n + 1 }]); await c.wait(ms); };
      return { ...c, view, retry, known: () => knows(view, c.heard(1)).retry };
    };

    test('its screen says why, and until when', async () => {
      const c = await start();
      c.screens.set('t1', line('529 Overloaded', 8, 3));
      await c.retry(3, 200);
      expect(c.known()).toEqual({ n: 3, at: START, wait: { of: 10, why: 'busy', until: START + 150 + 8000 } });
    });

    test('a little late, it is looked for again; another try since isn’t this one', async () => {
      const c = await start();
      c.screens.set('t1', line('API error', 1, 1));
      await c.retry(2, 200);
      expect([c.looked, c.known()]).toEqual([['t1'], { n: 2, at: START, wait: null }]);
      c.screens.set('t1', line('API error', 2, 2));
      await c.wait(400);
      expect(c.hub.live('t1').retry!.wait).toMatchObject({ why: 'other', of: 10 });
      // It answered before anybody looked.
      c.looked.length = 0;
      c.hub.said('t1', [{ t: 'retry', n: 3 }, { t: 'step', n: 9 }, ...words(0, 'Here')]);
      await c.wait(2000);
      expect([c.looked, c.hub.live('t1').retry]).toEqual([[], null]);
    });

    test('not to be seen, or no screen: only that it is asked again', async () => {
      const c = await start();
      c.screens.set('t1', ['❯ Go on', '❯ ']);
      await c.retry(1, 3000);
      expect([c.looked.length, c.hub.live('t1').retry]).toEqual([3, { n: 1, at: START, wait: null }]);
      c.screens.clear();
      await c.retry(2, 3000);
      expect(c.hub.live('t1').retry).toMatchObject({ n: 2, wait: null });
    });
  });
});

describe('a window lists what a conversation names', () => {
  const names = (text: string) => said(text).replace(`To ${text}.`, `See \`src/${text}.ts\`.`);
  const ids = (m: Mentioned | null) => m?.rows.map((r) => r.id).sort();
  const list = async (c: ReturnType<typeof setup>, wcId: number, id: string, next?: string) => { const m = c.hub.mentioned(wcId, id, next); await c.settle(); return m; };
  const calls = (e: ChatEvent[]) => e.map((x) => x.e);

  test('with no chat open it is read, and told that there is more; its conversation is nowhere shown', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    const all = await list(c, 1, 't1');
    expect([ids(all), all]).toMatchObject([['file:src/one.ts'], { key: 'a', all: true, done: true }]);
    expect([c.hub.shows('t1'), c.opened, c.asked.shown]).toEqual([false, [], []]);
    await c.wait(3000);
    expect(c.heard(1)).toEqual([]);
    c.add('a', names('two')); await c.changed('a');
    expect(c.heard(1)).toEqual([{ terminalId: 't1', e: 'mentioned' }]);
    const more = await list(c, 1, 't1', all!.next);
    expect([ids(more), more!.all]).toEqual([['file:src/two.ts'], undefined]);
  });

  test('told of growth twice a second at most, and of the last of it', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    await list(c, 1, 't1');
    for (let i = 0; i < 20; i++) { c.add('a', names(`n${i}`)); await c.changed('a'); await c.wait(50); }
    const told = c.heard(1).length;
    expect(told).toBeGreaterThanOrEqual(3);
    expect(told).toBeLessThanOrEqual(5);
    await c.wait(1000); c.heard(1);
    c.add('a', names('first')); await c.changed('a'); await c.wait(50);
    expect(calls(c.heard(1))).toEqual(['mentioned']);
    c.add('a', names('second')); await c.changed('a'); await c.wait(50);
    expect(c.heard(1)).toEqual([]);
    await c.wait(500);
    expect(calls(c.heard(1))).toEqual(['mentioned']);
    await c.wait(3000);
    expect(c.heard(1)).toEqual([]);
  });

  test('the list and the chat of one window leave each on its own; with neither, nothing is read', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    await c.open(1, 't1'); await list(c, 1, 't1');
    c.hub.close(1, 't1');
    expect(c.hub.shows('t1')).toBe(false);
    c.add('a', names('two')); await c.changed('a'); await c.wait(50);
    expect(calls(c.heard(1))).toEqual(['mentioned']);
    await c.open(1, 't1');
    c.hub.mentionedClose(1, 't1');
    await c.wait(600);
    c.heard(1);
    c.add('a', names('three')); await c.changed('a'); await c.wait(600);
    expect(calls(c.heard(1))).toEqual(['grown']);
    c.hub.close(1, 't1');
    const asked = c.workers[0]!.asked.length;
    c.add('a', names('four')); await c.wait(5000);
    expect([c.workers[0]!.asked.length, c.watches.size]).toEqual([asked, 0]);
  });

  test('a page that has gone lists nothing any more', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    await list(c, 1, 't1');
    c.hub.close(1);
    c.add('a', names('two')); await c.wait(3000);
    expect([c.heard(1), c.watches.size]).toEqual([[], 0]);
  });

  test('either setting off, no terminal, no session: nothing, and nothing is read', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one')); c.list('t2', null);
    c.setting.lists = false;
    expect(await list(c, 1, 't1')).toBeNull();
    c.setting.lists = true; c.setting.on = false;
    expect(await list(c, 1, 't1')).toBeNull();
    c.setting.on = true;
    expect([await list(c, 1, 't2'), await list(c, 1, 'nobody')]).toEqual([null, null]);
    expect(c.workers).toEqual([]);
  });

  test('turned off while it is there, it isn’t told of any more', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    const { next } = (await list(c, 1, 't1'))!;
    c.setting.lists = false;
    expect(await list(c, 1, 't1', next)).toBeNull();
    c.add('a', names('two')); await c.wait(3000);
    expect([c.heard(1), c.watches.size]).toEqual([[], 0]);
  });

  test('nothing said yet: an empty list, and it is told once there is something', async () => {
    const c = setup();
    c.list('t1', 'a');
    expect(await list(c, 1, 't1')).toEqual({ key: 'a', rows: [], next: '', done: true });
    c.write('a', names('one')); await c.wait(300);
    expect(calls(c.heard(1))).toEqual(['mentioned']);
    expect(ids(await list(c, 1, 't1', ''))).toEqual(['file:src/one.ts']);
  });

  test('another conversation there: it is told, and what it names is listed from the beginning', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    const { next } = (await list(c, 1, 't1'))!;
    c.write('b', names('two')); c.list('t1', 'b'); await c.wait(1000);
    expect(calls(c.heard(1))).toContain('mentioned');
    const its = await list(c, 1, 't1', next);
    expect([its!.key, its!.all, ids(its)]).toEqual(['b', true, ['file:src/two.ts']]);
  });

  test('a transcript that can’t be read says so', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('real', names('one')); symlinkSync(c.fileOf('real'), c.fileOf('a'));
    expect(await list(c, 1, 't1')).toEqual({ key: 'a', rows: [], next: '', done: true, unreadable: true });
  });

  test('the thread dies: whoever lists is told once it is read again, and gets all of it', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    const { next } = (await list(c, 1, 't1'))!;
    c.workers[0]!.die(); await c.settle(); await c.wait(600);
    expect(calls(c.heard(1))).toEqual(['mentioned']);
    const again = await list(c, 1, 't1', next);
    expect([again!.all, ids(again)]).toEqual([true, ['file:src/one.ts']]);
  });

  test('asked while the file /clear began isn’t there yet, or the thread has died: nothing new, and what was listed stays', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    const { next } = (await list(c, 1, 't1'))!, as = { key: 'a', rows: [], next, done: true };
    c.list('t1', 'b'); await c.wait(100);
    expect(await list(c, 1, 't1', next)).toEqual(as);
    c.write('b', names('two')); await c.wait(1000);
    const its = (await list(c, 1, 't1', next))!;
    const m = c.hub.mentioned(1, 't1', its.next);
    c.workers[0]!.die(); await c.settle();
    expect(await m).toEqual({ key: its.key, rows: [], next: its.next, done: true });
  });

  test('a page that leaves before its answer is there isn’t told of anything', async () => {
    const c = setup();
    c.list('t1', 'a'); c.write('a', names('one'));
    const m = c.hub.mentioned(1, 't1');
    c.hub.mentionedClose(1, 't1');
    await c.settle();
    expect(await m).toBeNull();
    c.add('a', names('two')); await c.wait(3000);
    expect([c.heard(1), c.watches.size]).toEqual([[], 0]);
  });
});
