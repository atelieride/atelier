// The keys of an answer, each for what is on the screen then: a form, page after page, and a command's dialog that isn't what
// it was. `asks-there.test.ts` has them with all that is around them.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Answer } from '@shared/chat/asks';
import { agents, by, pass, run } from '../../../tests/support/chat-asks';
import { AskingForm, AskingTerminal, commandRows, type DrawnSo } from '../../../tests/support/chat-dialogs';
import type { ScreenView } from '../remote/prompt';
import type { Held } from './hand';
import { answerThere, putBack, type Wanted } from './keyed';
import { requestOf, requestOfCall, type Request } from './request';
import { frontOf } from './screen-asks';

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

const QUESTIONS = [{ question: 'Which season?', header: 'Season', multiSelect: false, options: [{ label: 'Summer' }, { label: 'Winter' }] }, { question: 'Which drink?', header: 'Drink', multiSelect: false, options: [{ label: 'Tea' }, { label: 'Coffee' }] }];
/** Two that can be told apart by nothing but what they ask. */
const ALIKE = ['Now?', 'For ever?'].map((question) => ({ question, header: 'Sure', multiSelect: false, options: [{ label: 'Yes' }, { label: 'No' }] }));
const RULE = '─'.repeat(110);

/** Such a form in a terminal; `looks`: how long one look at it takes. */
function form(looks = 0, questions = QUESTIONS) {
  const FORM = requestOfCall('s1', 'AskUserQuestion', { questions })!, there = new AskingForm(questions);
  const t = Object.assign(there, { typed: 0, keys: [] as string[], held: [] as number[], shut: null as string | null, looked: () => {} });
  const d = { screen: async () => { if (looks > 0) await pause(looks); const v = t.view(); t.looked(); return v; }, key: (_: string, data: string) => { t.keys.push(data); t.type(data); }, lastInput: () => t.typed };
  const h = { id: 't1', live: () => ({ status: t.sent ? 'busy' : 'waiting' }), hold: async () => { t.held.push(Date.now()); return null; }, shut: () => t.shut } as unknown as Held;
  const w = (a: Answer): Wanted => ({ r: FORM, shown: FORM.shown, a, among: async () => ({ all: [FORM], told: false, known: 1 }), done: async () => t.sent !== null, begins: () => { t.held.push(-1); }, aside: () => {} });
  return Object.assign(t, { answers: (a: Answer, bridge = true) => answerThere(d, 't1', w(a), bridge ? h : null) });
}
const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const BOTH: Answer = { a: 'answers', answers: [['Winter'], ['Water, please']] };

it('each question on its page, by its option or in words, then all of it is sent', async () => {
  for (const bridge of [true, false]) {
    const t = form();
    expect(await by(t.answers(BOTH, bridge), 5000)).toEqual({ ok: true });
    expect([t.keys, t.sent]).toEqual([['2', '3', 'Water, please', '\r', '1'], ['Winter', 'Water, please']]);
  }
  const t = form();
  expect(await by(t.answers({ a: 'decide' }), 8000)).toEqual({ ok: true });
  expect(t.sent).toEqual(['Decide yourself', 'Decide yourself']);
});

it('a page that doesn’t go away says so, and nothing more is typed', async () => {
  const t = form();
  t.stuck = true;
  expect(await by(t.answers(BOTH), 3000)).toEqual({ ok: false, why: 'silent' });
  expect(t.keys).toEqual(['2']);
});

it('stops where it is when a window types, the session goes, or a scheduled prompt is due', async () => {
  const types = form(50), mine = types.answers(BOTH);
  await pass(220);
  expect(types.keys).toEqual(['2']);
  types.typed = Date.now();
  expect(await by(mine, 3000)).toEqual({ ok: false, why: 'changed' });
  expect(types.keys).toEqual(['2']);
  for (const why of ['gone', 'schedule'] as const) {
    const t = form();
    t.shut = why;
    expect(await by(t.answers(BOTH), 3000)).toEqual({ ok: false, why });
    expect(t.keys).toEqual([]);
  }
  // Of course somebody asks.
  const t = form();
  t.shut = 'request';
  expect(await by(t.answers(BOTH), 5000)).toEqual({ ok: true });
});

it('the permission checks are held for as long as it takes', async () => {
  const t = form(250), from = Date.now();
  expect(await by(t.answers(BOTH), 15_000)).toEqual({ ok: true });
  const took = t.held.filter((at) => at > 0);
  expect(took.length).toBeGreaterThan(0);
  // Never five seconds after the last time.
  [from, ...took].reduce((a, b) => { expect(b - a).toBeLessThan(4500); return b; });
});

it('a page that is another by the time of the key gets none', async () => {
  const t = form();
  t.looked = () => { t.page = 1; };
  expect(await by(t.answers(BOTH), 3000)).toEqual({ ok: false, why: 'changed' });
  expect(t.keys).toEqual([]);
  const u = form(0, ALIKE);
  u.looked = () => { u.page = 1; };
  expect(await by(u.answers({ a: 'answers', answers: [['Yes'], ['No']] }), 3000)).toEqual({ ok: false, why: 'changed' });
  expect(u.keys).toEqual([]);
});

const WANTS = { command: 'npm test', words: 'Run npm test', who: 'general-purpose' }, RUN = requestOf(run('npm test', agents))!;
const rowsOf = (so: DrawnSo = {}) => commandRows(WANTS, so), BOX = [RULE, '❯ ', RULE, '  ⏸ manual mode on'];
/** A command an agent asks for, and its terminal at each look: `keys` is how many were typed, `since` how long ago the last was. Null: it can't be read. */
function command(rows: (keys: readonly string[], since: number) => string[] | null, { bridge = true, status = (): string => 'waiting', more = [] as Request[] } = {}) {
  const keys: string[] = [];
  let last = 0;
  const d = {
    screen: async (): Promise<ScreenView> => { const lines = rows(keys, Date.now() - last); if (!lines) throw new Error('no screen'); return { lines, undimmed: lines.map((l) => l.replace('and tell Claude what to do differently', ' '.repeat(38))), cols: 110, bracketedPaste: true }; },
    key: (_: string, data: string) => { keys.push(data); last = Date.now(); }, lastInput: () => 0
  };
  const h = { id: 't1', live: () => ({ status: status() }), hold: async () => null, shut: () => null } as unknown as Held, aside = vi.fn(), begins = vi.fn();
  const shown = frontOf({ lines: rowsOf(), undimmed: rowsOf(), cols: 110, bracketedPaste: true }, [RUN], true)!.shown!;
  const answers = (a: Answer) => answerThere(d, 't1', { r: RUN, shown, a, among: async () => ({ all: [RUN, ...more], told: true, known: 1 }), done: async () => false, begins, aside }, bridge ? h : null);
  return { keys, answers, aside, begins };
}
const ONCE: Answer = { a: 'once' };

it('what a key did is told by the bridge, or by the screen once it is sure', async () => {
  // Claude goes on, and its dialog is there still.
  let goes = false;
  const a = command((keys) => { goes = keys.length > 0; return rowsOf(); }, { status: () => (goes ? 'busy' : 'waiting') });
  expect(await by(a.answers(ONCE), 1000)).toEqual({ ok: true });
  // For a moment nothing was drawn, or it couldn't be read: it is there all the same.
  let looks = 0;
  const b = command((keys) => (keys.length > 0 && ++looks === 2 ? BOX : rowsOf())), c = command((keys) => (keys.length > 0 ? null : rowsOf()));
  for (const x of [b, c]) { expect(await by(x.answers(ONCE), 3000)).toEqual({ ok: false, why: 'silent' }); expect(x.keys).toEqual(['1']); }
  const d = command((keys) => (keys.length > 0 ? BOX : rowsOf()));
  expect(await by(d.answers(ONCE), 1000)).toEqual({ ok: true });
});

it('no key is typed where the option isn’t there any more, nor where a draft would take it', async () => {
  let looks = 0;
  const other = command(() => rowsOf().map((l) => l.replace('2. Yes, and don’t ask again for: npm test', '2. Yes, and don’t ask again for: npm *')));
  expect(await by(other.answers({ a: 'always', offer: { words: 'npm test', kept: 'local' } }), 3000)).toEqual({ ok: false, why: 'changed' });
  // One that can't be put aside, or only by a bridge; and one that is typed just now.
  const late = command(() => rowsOf(++looks > 2 ? { draft: 'mine' } : {}));
  for (const x of [command(() => rowsOf({ draft: 'mine', stash: true })), command(() => rowsOf({ draft: 'mine' }), { bridge: false }), late]) {
    expect(await by(x.answers(ONCE), 4000)).toEqual({ ok: false, why: 'changed' });
    expect([x.keys, x.aside.mock.calls.length, x.begins.mock.calls.length]).toEqual([[], 0, 0]);
  }
  expect(other.keys).toEqual([]);
});

it('a request that came while the terminal was read may be the one it shows', async () => {
  const more: Request[] = [];
  let looks = 0;
  const t = command(() => { if (++looks === 2) more.push(requestOf(run('npm test\u200b', agents))!); return rowsOf(); }, { more });
  expect([await by(t.answers(ONCE), 3000), t.keys]).toEqual([{ ok: false, why: 'changed' }, []]);
});

it('the key goes for what is there once it is known what may be, however long that takes', async () => {
  // The last one: as many ask as before, for one more came.
  for (const [goes, left, more] of [['make one', 'rm -rf build'], ['make one', 'make one'], ['rm -rf build', 'make one'], ['rm -rf build', 'make one', 'make two']] as const) {
    const answered: string[] = [], keys: string[] = [], there = new AskingTerminal((one, k) => { answered.push(`${one.command}: ${k}`); });
    const all = [goes, left].map((c) => requestOf(run(c, agents))!), mine = all[goes === 'make one' ? 0 : 1]!, asks = (c: string) => there.asks({ command: c, words: `Run ${c}`, who: 'general-purpose' });
    for (const c of [goes, left]) asks(c);
    await pass(1000);
    const d = { screen: async () => there.view(), key: (_: string, data: string) => { keys.push(data); there.type(data); }, lastInput: () => 0 };
    let nth = 0;
    // What Claude's calls are takes a while to read, just before the key. Meanwhile somebody else answers the one in front, and the next is drawn.
    const among = async () => { if (++nth === (goes === 'make one' ? 2 : 1)) { setTimeout(() => { there.type('4'); if (more) asks(more); }, 100); await pause(900); } return { all, told: false, known: 2 }; };
    const { shown } = frontOf({ ...there.view(), lines: commandRows({ command: 'make one', words: 'Run make one', who: 'general-purpose' }) }, [mine], true)!;
    await by(answerThere(d, 't1', { r: mine, shown: shown!, a: ONCE, among, done: async () => false, begins: () => {}, aside: () => {} }, null), 6000);
    expect([keys, answered], `${goes}, ${left}, ${more}`).toEqual([[], [`${goes}: 4`]]);
  }
});

it('a draft is put aside, and the key waits for the dialog to have its cursor again, for a while', async () => {
  const t = command((keys, since) => (keys.length === 0 ? rowsOf({ draft: 'mine' }) : keys.includes('1') ? BOX : since < 400 ? BOX : since < 900 ? rowsOf({ on: 0 }) : rowsOf())), mine = t.answers(ONCE);
  await pass(1350);
  expect([t.keys, t.aside.mock.calls.length]).toEqual([['\x13'], 1]);
  expect(await by(mine, 1000)).toEqual({ ok: true });
  expect(t.keys).toEqual(['\x13', '1']);
  // It never is.
  const u = command((keys) => rowsOf(keys.length === 0 ? { draft: 'mine' } : { draft: 'mine', stash: true }));
  expect(await by(u.answers(ONCE), 4000)).toEqual({ ok: false, why: 'changed' });
  expect(u.keys).toEqual(['\x13']);
});

it('words go in a field that opens, however slowly; with none there, the key did nothing', async () => {
  const no: Answer = { a: 'no', words: 'Not now' }, field = (keys: readonly string[]) => rowsOf({ on: 4, no: keys.includes('Not now') ? 'Not now' : '' });
  const never = command((keys) => rowsOf(keys.length > 0 ? { on: 4 } : {}));
  expect(await by(never.answers(no), 9000)).toEqual({ ok: false, why: 'silent' });
  expect([never.keys.includes('Not now'), never.keys.includes('\r')]).toEqual([false, false]);
  const slow = command((keys, since) => (keys.at(-1) === '\r' ? BOX : keys.at(-1) === '\t' && since < 1000 ? rowsOf({ on: 4 }) : keys.includes('\t') ? field(keys) : rowsOf({ on: 1 + keys.length })));
  expect(await by(slow.answers(no), 9000)).toEqual({ ok: true });
  expect(slow.keys.slice(-3)).toEqual(['\t', 'Not now', '\r']);
});

it('what was put aside goes back in an empty box alone, with nobody typing there', async () => {
  const back = async ({ typed = [0, 0], box = { ok: true, text: '' } as object, refused = null as string | null } = {}) => {
    const keys: string[] = [], h = { id: 't1', look: async () => box, type: (k: string) => { if (refused === null) keys.push(k); return refused; } } as unknown as Held;
    return [await putBack({ lastInput: () => Date.now() - (typed.shift() === 1 ? 100 : 60_000) }, h), keys];
  };
  expect(await back()).toEqual([{ ok: true }, ['\x13']]);
  expect(await back({ box: { ok: true, text: 'A new one' } })).toEqual([{ ok: true }, []]);
  expect(await back({ box: { ok: false, why: 'dialog' } })).toEqual([{ ok: false, why: 'dialog' }, []]);
  for (const typed of [[1, 0], [0, 1]]) expect(await back({ typed })).toEqual([{ ok: false, why: 'busy' }, []]);
  expect(await back({ refused: 'request' })).toEqual([{ ok: false, why: 'request' }, []]);
});
