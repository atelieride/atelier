import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { doing } from '../../shared/chat/doing';
import { plainly, stepWords } from '../../shared/chat/step-words';
import type { Written } from '../../shared/chat/pending';
import type { ChatEvent, ChatItem } from '../../shared/chat/types';
import { ChatFeed } from '../../renderer/chat/feed';
import { compileChat } from '../compile/chat';
import { compileWorld } from '../compile/index';
import { createPlayer } from '../engine/chat';
import type { ScenarioName } from '../world/scenarios';
import { createDemo } from './index';

// The sessions' chats, live, as a window has them (the app's own feed reads what the bridge tells): one session with its
// terminal, whichever of the two the visitor reads, answers and writes in.

const compiled = compileWorld();
const talk = compileChat(compiled);
const id = (name: ScenarioName) => compiled.sessions.find((s) => s.scenario === name)!.terminal.id;
const ESC = '\u001b', SIZE = { cols: 99, rows: 36 };
const words = (text: string): Written => ({ text, as: 'words', images: [] });
const [AUTH, DB, BILLING, COPY, DOCS] = [id('auth-refactor'), id('db-migration'), id('billing-tests'), id('onboarding-copy'), id('docs')];

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(compiled.t0 + 86_400_000); });
afterEach(() => { vi.useRealTimers(); });

function demo(load?: () => Promise<typeof createPlayer>) {
  const d = createDemo(compiled, { version: '9.9.9', now: () => Date.now(), chatPlayer: async (...a) => (await (load?.() ?? createPlayer))(talk, ...a) });
  const feeds = new Map<string, ChatFeed>(), heard: ChatEvent[] = [];
  d.api.on.chat((e) => { heard.push(e); feeds.get(e.e === 'view' ? e.terminalId : e.terminalId)?.heard(e); });
  const settled = () => vi.advanceTimersByTimeAsync(0);
  const open = async (tid: string) => {
    const feed = new ChatFeed(tid, d.api.chat, (draw) => { setTimeout(draw, 0); }, () => {});
    feeds.set(tid, feed);
    feed.show();
    await settled();
    return feed;
  };
  const session = (tid: string) => d.context.state.terminals.find((t) => t.id === tid)?.session;
  const type = (tid: string, s: string) => d.api.terminals.input(tid, s);
  return { ...d, open, heard, session, type, settled, pass: (ms: number) => vi.advanceTimersByTimeAsync(ms) };
}
const last = (f: ChatFeed) => f.get().turns.at(-1)!;
const said = (f: ChatFeed) => last(f).items.flatMap((i) => (i.k === 'text' ? [i.md] : []));
const shape = (items: readonly ChatItem[]) => items.map((i) => (i.k === 'tool' ? `${i.tool} ${i.status}` : i.k));

describe('reading', () => {
  test('a chat opens on what its terminal shows: the request is there to be answered', async () => {
    const d = demo(), f = await d.open(AUTH), s = f.get();
    expect(s.state).toBe('ready');
    expect(s.turns).toHaveLength(2);
    expect(last(f)).toMatchObject({ prompt: { text: 'Move sessions to the token store' }, end: null });
    expect(s.asks).toMatchObject([{ k: 'permission', tool: 'Bash', by: 'line', who: null }]);
    expect(s.live).toMatchObject({ bridge: 'on', status: 'waiting', mode: null });
    // On the visitor's clock: a moment ago.
    expect(Date.now() - last(f).at!).toBeLessThan(60_000);
    expect(d.api.chat.offered).toBe(true);
  });

  test('a session that has never been asked anything has an empty one; a shell has none', async () => {
    const d = demo(), t = await d.api.terminals.createSession({ ...SIZE, name: 'new one' });
    expect((await d.open(t.id)).get()).toMatchObject({ state: 'ready', turns: [], asks: [], older: false });
    const shell = await d.api.terminals.create(SIZE);
    expect((await d.open(shell.id)).get().state).toBe('none');
  });

  test('opened in the middle of the work, it has all that was done, and goes on', async () => {
    const d = demo();
    d.type(AUTH, '1');
    await d.pass(4000);
    const f = await d.open(AUTH);
    expect(shape(last(f).items).slice(0, 5)).toEqual(['Read ok', 'Edit ok', 'text', 'Bash error', 'text']);
    expect(f.get()).toMatchObject({ asks: [], live: { status: 'busy' } });
    await d.pass(20_000);
    expect(said(f).at(-1)).toContain('all 7 auth tests pass');
    expect(last(f).end).toMatchObject({ how: 'done' });
    // The same as one that was open all along.
    const other = demo(), g = await other.open(AUTH);
    other.type(AUTH, '1');
    await other.pass(26_000);
    expect(shape(last(g).items)).toEqual(shape(last(f).items));
  });

  test('a session at work says in the sidebar what its chat says of the call under way', async () => {
    const d = demo(), f = await d.open(AUTH), seen = new Set<string>();
    d.type(AUTH, '1');
    for (let t = 0; t < 26_000; t += 100) {
      await d.pass(100);
      const call = last(f).items.find((i) => i.k === 'tool' && i.status === 'running');
      if (call?.k !== 'tool') continue;
      expect(d.session(AUTH)?.activity).toBe(plainly(stepWords(call)));
      seen.add(d.session(AUTH)!.activity!);
    }
    expect([...seen]).toEqual(['Running the auth tests', 'Editing session.ts', 'Running them again']);
  });

  test('nothing is told of a chat nobody looks at', async () => {
    const d = demo(), f = await d.open(AUTH);
    f.hide();
    await d.settled();
    d.heard.length = 0;
    d.type(AUTH, '1');
    await d.pass(5000);
    expect(d.heard).toEqual([]);
    f.show();
    await d.settled();
    expect(shape(last(f).items)).toContain('Bash error');
  });

  test('Claude’s words come a few at a time, under the name their row keeps', async () => {
    const d = demo(), f = await d.open(AUTH), seen: string[] = [], names = new Set<string>();
    f.subscribe(() => { const i = last(f).items.at(-1)!; if (i.k === 'text' && i.md.startsWith('One test')) { if (i.open) seen.push(i.md); names.add(i.id); } });
    d.type(AUTH, '1');
    await d.pass(10_000);
    expect(seen.length).toBeGreaterThan(4);
    expect(seen.every((s, i) => i === 0 || s.startsWith(seen[i - 1]!))).toBe(true);
    expect(names.size).toBe(1);
  });

  test('stopped in the middle of a sentence, it ends where the terminal’s does, for one that looks later too', async () => {
    for (const ms of [3550, 3600, 3650, 3700]) {
      const d = demo(), f = await d.open(AUTH), { chat } = d.api;
      d.type(AUTH, '1');
      await d.pass(ms);
      expect(last(f).items.at(-1)).toMatchObject({ k: 'text', open: true });
      await chat.stop(AUTH, 'stop');
      await d.pass(1000);
      const printed = d.context.state.scripted.get(AUTH)!.output.split('● ').at(-1)!.replace(/\s+/g, ' ').trim(), cut = said(f).at(-1)!;
      expect('One test fails: the skew is applied the wrong way round, so a token 10 s past expiry is refused. Fixing the comparison.').toContain(printed);
      expect(cut.startsWith('One test fails')).toBe(true);
      expect(Math.abs(cut.length - printed.length)).toBeLessThanOrEqual(6);
      const other = demo();
      other.type(AUTH, '1');
      await other.pass(ms);
      other.type(AUTH, ESC);
      await other.pass(60_000);
      expect(said(await other.open(AUTH)).at(-1)).toBe(cut);
    }
  });

  test('time the demo stood still is nobody’s: not in how long a turn took, nor in how far its words are', async () => {
    const d = demo(), f = await d.open(AUTH), { clock } = d.context;
    d.type(AUTH, '1');
    await d.pass(3650);
    await d.settled();
    const written = said(f).at(-1)!;
    clock.pause();
    await d.pass(600_000);
    const other = demo();
    other.type(AUTH, '1');
    await other.pass(3650);
    other.context.clock.pause();
    await other.pass(600_000);
    expect(said(await other.open(AUTH)).at(-1)).toBe(written);
    clock.resume();
    await d.pass(20_000);
    expect(last(f).end).toMatchObject({ how: 'done' });
    expect(last(f).end!.ms).toBeLessThan(60_000);
  });

  test('the line over the field says what Claude is at', async () => {
    const d = demo(), f = await d.open(AUTH);
    d.type(AUTH, '1');
    await d.pass(1000);
    expect(JSON.stringify(doing(f.get().live, Date.now()))).toContain('npm test -- auth');
  });

  test('billing-tests: what runs behind is there, its agents report, and the turn ends with its terminal’s', async () => {
    const d = demo(), f = await d.open(BILLING);
    expect(last(f).items.filter((i) => i.k === 'agent' && i.status === 'running')).toHaveLength(2);
    // Claude waits for them: there is nothing to stop.
    expect(f.get().live).toMatchObject({ status: 'busy', turn: null });
    await d.pass(95_000);
    expect(last(f).items.filter((i) => i.k === 'agent').map((i) => i.k === 'agent' && [i.status, i.steps])).toEqual([['ok', 6], ['ok', 3]]);
    expect(last(f).end).toMatchObject({ how: 'done' });
    expect(d.session(BILLING)!.state).toBe('done');
  });

  test('billing-tests can be stopped once its agents have reported, and not before', async () => {
    for (const at of [20_000, 45_000, 53_500, 56_000, 70_000, 77_000]) {
      const d = demo(), f = await d.open(BILLING);
      await d.pass(at);
      const offered = f.get().live.turn !== null;
      expect([at, offered]).toEqual([at, at > 52_000]);
      expect(await d.api.chat.stop(BILLING, 'stop')).toEqual(offered ? { ok: true } : { ok: false, why: 'busy' });
      await d.pass(30_000);
      expect(last(f).end?.how ?? null).toBe(offered ? 'stopped' : null);
      expect(d.session(BILLING)!.state).toBe(offered ? 'idle' : 'running');
    }
  });
});

describe('answering', () => {
  const ask = (f: ChatFeed) => f.get().asks[0]!;

  test('Yes in the chat is Yes in the terminal', async () => {
    const d = demo(), f = await d.open(AUTH), { n } = ask(f);
    expect(await d.api.chat.answer(AUTH, n, { a: 'once' })).toEqual({ ok: true });
    await d.settled();
    expect(d.session(AUTH)).toMatchObject({ state: 'running' });
    expect(f.get()).toMatchObject({ asks: [], was: { n, in: 'chat' } });
    await d.pass(20_000);
    expect(last(f).items.find((i) => i.k === 'tool' && i.tool === 'Bash')).toMatchObject({ status: 'error', decision: { by: 'you', yes: 'once' } });
    expect(last(f).did).toMatchObject({ tests: { ok: true, passed: 7 } });
    // It was answered: again, nothing.
    expect(await d.api.chat.answer(AUTH, n, { a: 'once' })).toEqual({ ok: false, why: 'gone', in: 'chat' });
  });

  test('Yes in the terminal closes the card, and says where', async () => {
    const d = demo(), f = await d.open(AUTH), { n } = ask(f);
    d.type(AUTH, '2');
    await d.settled();
    expect(f.get()).toMatchObject({ asks: [], was: { n, in: 'terminal' } });
    await d.pass(20_000);
    expect(last(f).items.find((i) => i.k === 'tool' && i.tool === 'Bash')).toMatchObject({ decision: { by: 'you', yes: 'always' } });
  });

  test('once it is answered nothing waits any more, whatever the answer', async () => {
    for (const a of [{ a: 'once' }, { a: 'no', words: '' }] as const) {
      const d = demo(), f = await d.open(AUTH), g = await d.open(COPY);
      await d.api.chat.answer(AUTH, ask(f).n, a);
      expect(d.session(AUTH)).toMatchObject({ state: 'running', waitingFor: null });
      await d.api.chat.send(COPY, words('Tidy up the README'));
      await d.pass(8000);
      await d.api.chat.answer(COPY, ask(g).n, a);
      expect(d.session(COPY)).toMatchObject({ state: 'running', waitingFor: null });
    }
  });

  test('a rule allowed for good is on its row', async () => {
    const d = demo(), f = await d.open(AUTH), a = ask(f);
    if (a.k !== 'permission') throw new Error('no permission');
    await d.api.chat.answer(AUTH, a.n, { a: 'always', offer: a.offers[0]! });
    await d.pass(20_000);
    expect(last(f).items.find((i) => i.k === 'tool' && i.tool === 'Bash')).toMatchObject({ decision: { yes: 'always' } });
  });

  test('No, with words: they are on the row, and Claude goes on', async () => {
    const d = demo(), f = await d.open(AUTH);
    await d.api.chat.answer(AUTH, ask(f).n, { a: 'no', words: 'Not now, the CI does it' });
    await d.settled();
    // What was refused never ran: it isn't told as a step that has just ended.
    expect(JSON.stringify(doing(f.get().live, Date.now()))).toContain('Thinking');
    await d.pass(5000);
    expect(last(f).items.find((i) => i.k === 'tool' && i.tool === 'Bash')).toMatchObject({ status: 'error', decision: { yes: null, words: 'Not now, the CI does it' } });
    expect(said(f).at(-1)).toContain("I won't run it");
    expect(d.session(AUTH)!.state).toBe('done');
  });

  test('a question: an option, words of one’s own, or Claude’s choice', async () => {
    const answers = async (a: Parameters<ReturnType<typeof demo>['api']['chat']['answer']>[2]) => {
      const d = demo(), f = await d.open(DB);
      expect(ask(f)).toMatchObject({ k: 'question' });
      expect(await d.api.chat.answer(DB, ask(f).n, a)).toEqual({ ok: true });
      await d.pass(15_000);
      const q = last(f).items.find((i) => i.k === 'question');
      const sql = Object.entries(d.context.state.files).find(([p]) => p.endsWith('migration.sql'))?.[1] ?? '';
      return { q: q?.k === 'question' ? q.answers : null, said: said(f).join('\n'), sql };
    };
    expect(await answers({ a: 'answers', answers: [['paid']] })).toMatchObject({ q: [['paid']], sql: expect.stringContaining(`SET "status" = 'paid'`) });
    const own = await answers({ a: 'answers', answers: [['as shipped,\nif {older} than a week']] });
    expect(own.q).toEqual([['as shipped, if {older} than a week']]);
    expect(own.said).toContain('“as shipped, if {older} than a week”');
    expect(own.sql).toContain('-- TODO for existing orders: as shipped, if {older} than a week');
    // What `replace` would read as a pattern is the visitor's own words.
    expect((await answers({ a: 'answers', answers: [["$& and $'"]] })).sql).toContain("-- TODO for existing orders: $& and $'");
    const theirs = await answers({ a: 'decide' });
    expect(theirs.q).toEqual([['Decide yourself']]);
    expect(theirs.said).toContain('default');
  });
});

test('an answer half typed in the terminal gives way to the one from the chat', async () => {
  const d = demo(), f = await d.open(DB);
  d.type(DB, '3half an ans');
  expect(await d.api.chat.draft(DB, false)).toBeNull();
  await d.api.chat.answer(DB, f.get().asks[0]!.n, { a: 'answers', answers: [['pending']] });
  await d.pass(15_000);
  expect(last(f).items.find((i) => i.k === 'question')).toMatchObject({ answers: [['pending']] });
});

describe('writing', () => {
  test('what is written to a session that is starting goes in once it is there', async () => {
    const d = demo(), t = await d.api.terminals.createSession(SIZE), f = await d.open(t.id);
    expect(await d.api.chat.send(t.id, words('Hello'))).toEqual({ ok: true, waits: 'waking' });
    await d.pass(2000);
    expect(f.get()).toMatchObject({ pending: [], turns: [{ prompt: { text: 'Hello' } }] });
  });

  test('a message begins a turn, here and in the terminal, with all of its words', async () => {
    const d = demo(), f = await d.open(COPY), text = 'Tidy up the README\n\nand `say` how to {prompt} run it';
    expect(await d.api.chat.send(COPY, words(text))).toEqual({ ok: true, waits: null });
    await d.settled();
    expect(f.get().turns).toHaveLength(2);
    expect(last(f)).toMatchObject({ prompt: { text }, end: null });
    expect(d.session(COPY)).toMatchObject({ state: 'running' });
    await d.pass(8000);
    expect(f.get().asks).toMatchObject([{ k: 'permission', tool: 'Edit', offers: [{ edits: true }] }]);
    await d.api.chat.answer(COPY, f.get().asks[0]!.n, { a: 'once' });
    await d.pass(8000);
    expect(last(f)).toMatchObject({ end: { how: 'done' }, did: { files: [{}] } });
    // As long as it was there.
    expect(last(f).end!.ms).toBe(last(f).end!.at! - last(f).at!);
    expect(new Set(f.get().turns.flatMap((t) => [t.id, ...t.items.map((i) => i.id)])).size).toBe(f.get().turns.reduce((n, t) => n + 1 + t.items.length, 0));
  });

  test('what was pasted in it is told apart once it is sent too, also after it waited', async () => {
    const d = demo(), f = await d.open(COPY), m: Written = { text: '  Why? a long log', pasted: [{ from: 7, to: 17 }], as: 'words', images: [] };
    await d.api.chat.send(COPY, m);
    await d.api.chat.send(COPY, { ...m, text: 'And this? another one', pasted: [{ from: 10, to: 21 }] });
    await d.pass(8000);
    expect(last(f).prompt).toMatchObject({ text: 'Why? a long log', pasted: [{ from: 5, to: 15 }] });
    d.type(COPY, '1');
    await d.pass(8000);
    expect(last(f).prompt).toMatchObject({ text: 'And this? another one', pasted: [{ from: 10, to: 21 }] });
    d.type(COPY, '1');
    await d.pass(8000);
    d.type(COPY, 'No paste here\r');
    await d.settled();
    expect(last(f).prompt).toMatchObject({ text: 'No paste here' });
    expect(last(f).prompt).not.toHaveProperty('pasted');
  });

  test('the same beat twice makes two turns', async () => {
    const d = demo(), f = await d.open(COPY);
    for (let i = 0; i < 4; i++) {
      await d.api.chat.send(COPY, words(`Message ${i}`));
      await d.pass(8000);
      d.type(COPY, '1');
      await d.pass(8000);
    }
    expect(f.get().turns.map((t) => t.prompt?.text)).toEqual(['Make the welcome page friendlier', 'Message 0', 'Message 1', 'Message 2', 'Message 3']);
    expect(f.get().turns.every((t) => t.end?.how === 'done')).toBe(true);
  });

  test('what is written while Claude works waits, and goes in once it is done; one can be taken back', async () => {
    const d = demo(), f = await d.open(AUTH);
    expect(await d.api.chat.send(AUTH, words('Then the docs'))).toEqual({ ok: true, waits: 'answer' });
    await d.api.chat.answer(AUTH, f.get().asks[0]!.n, { a: 'once' });
    expect(await d.api.chat.send(AUTH, words('And the changelog'))).toEqual({ ok: true, waits: 'working' });
    await d.settled();
    expect(f.get().pending).toMatchObject([{ text: 'Then the docs', is: 'working' }, { text: 'And the changelog', is: 'working' }]);
    expect(await d.api.chat.takeBack(AUTH, f.get().pending[1]!.key)).toEqual({ ok: true, message: words('And the changelog') });
    await d.pass(20_000);
    expect(f.get().pending).toEqual([]);
    expect(last(f).prompt?.text).toBe('Then the docs');
    expect(f.get().turns.at(-2)!.end).toMatchObject({ how: 'done' });
  });

  test('Stop: the turn says so, what is in line waits for the visitor and goes when they say', async () => {
    const d = demo(), f = await d.open(DOCS);
    await d.api.chat.send(DOCS, words('Shorter, please'));
    expect(await d.api.chat.stop(DOCS, 'stop')).toEqual({ ok: true });
    await d.settled();
    expect(last(f).end).toMatchObject({ how: 'stopped' });
    expect(f.get()).toMatchObject({ pending: [{ is: 'stopped' }], live: { status: 'idle', turn: null } });
    expect(d.session(DOCS)!.state).not.toBe('running');
    d.api.chat.sendWaiting(DOCS);
    await d.pass(1000);
    expect(last(f).prompt?.text).toBe('Shorter, please');
    expect(await d.api.chat.stop(COPY, 'stop')).toEqual({ ok: false, why: 'idle' });
  });

  test('a stopped one sent again while Claude works waits for it, and says so', async () => {
    const d = demo(), f = await d.open(DOCS);
    await d.api.chat.send(DOCS, words('First'));
    await d.api.chat.stop(DOCS, 'stop');
    await d.api.chat.send(DOCS, words('Second'));
    await d.pass(1000);
    expect(f.get().pending).toMatchObject([{ text: 'First', is: 'stopped' }]);
    d.api.chat.sendWaiting(DOCS, f.get().pending[0]!.key);
    await d.settled();
    expect(f.get().pending).toMatchObject([{ text: 'First', is: 'working' }]);
  });

  test('one taken back on its way doesn’t go', async () => {
    const d = demo(), t = await d.api.terminals.createSession(SIZE), f = await d.open(t.id);
    await d.api.chat.send(t.id, words('Hello'));
    await d.api.chat.takeBack(t.id, f.get().pending[0]!.key);
    await d.pass(3000);
    expect(f.get().turns).toEqual([]);
    const g = await d.open(DOCS);
    await d.api.chat.send(DOCS, words('Shorter, please'));
    await d.settled();
    const { key } = g.get().pending[0]!;
    await d.api.chat.stop(DOCS, 'send');
    await d.pass(200);
    expect(await d.api.chat.takeBack(DOCS, key)).toMatchObject({ ok: true });
    await d.pass(3000);
    expect(g.get().turns).toHaveLength(1);
  });

  test('Stop and send', async () => {
    const d = demo(), f = await d.open(DOCS);
    await d.api.chat.send(DOCS, words('Shorter, please'));
    expect(await d.api.chat.stop(DOCS, 'send')).toEqual({ ok: true });
    await d.pass(1000);
    expect(f.get().turns.map((t) => [t.prompt?.text, t.end?.how])).toEqual([['Document the checkout flow', 'stopped'], ['Shorter, please', undefined]]);
  });

  test('a step under way when it is stopped is stopped too', async () => {
    const d = demo(), f = await d.open(AUTH);
    await d.api.chat.answer(AUTH, f.get().asks[0]!.n, { a: 'once' });
    await d.pass(1000);
    await d.api.chat.stop(AUTH, 'stop');
    await d.settled();
    expect(last(f).items.find((i) => i.k === 'tool' && i.tool === 'Bash')).toMatchObject({ status: 'stopped' });
    const n = last(f).items.length;
    await d.pass(20_000);
    expect(last(f).items).toHaveLength(n);
  });

  test('/clear begins anew; another command says where it runs', async () => {
    const d = demo(), f = await d.open(COPY), { key } = f.get();
    await d.api.chat.send(COPY, { text: '/compact', as: 'command', images: [] });
    await d.settled();
    expect(last(f)).toMatchObject({ prompt: null, items: [{ k: 'note', note: { t: 'command', name: '/compact', out: { text: expect.stringContaining('on your Mac') } } }] });
    await d.api.chat.send(COPY, { text: '/clear', as: 'command', images: [] });
    await d.settled();
    expect(f.get().turns).toEqual([]);
    expect(f.get().key).not.toBe(key);
    await d.api.chat.send(COPY, words('Again'));
    await d.settled();
    expect(f.get().turns).toHaveLength(1);
    // So it is for one that looks later.
    expect((await d.open(COPY)).get().turns).toHaveLength(1);
  });

  test('what is typed in the terminal stays there, and can be had in the chat', async () => {
    const d = demo();
    await d.open(COPY);
    d.type(COPY, 'half a thou');
    expect(await d.api.chat.draft(COPY, false)).toEqual({ text: 'half a thou', shell: false });
    await d.api.chat.send(COPY, words('Something else'));
    await d.settled();
    expect(d.context.state.prompts.get(COPY)!.map((p) => p.text)).toEqual(['Something else']);
    expect(await d.api.chat.draft(COPY, true)).toEqual({ text: 'half a thou', shell: false });
    expect(await d.api.chat.draft(COPY, false)).toBeNull();
  });

  test('a paste can’t end before its end', async () => {
    const d = demo(), f = await d.open(COPY);
    await d.api.chat.send(COPY, words(`one${ESC}[201~\rtwo`));
    await d.settled();
    expect(f.get().turns).toHaveLength(2);
    expect(last(f).prompt?.text).toBe('one[201~\ntwo');
  });
});

test('its marks are its prompts; nothing is before or after what it has', async () => {
  const d = demo(), f = await d.open(AUTH), { key } = f.get();
  expect(await d.api.chat.marks(AUTH, key!)).toMatchObject({ marks: [{ words: 'Where do we check that a session is still good?' }, { words: 'Move sessions to the token store' }], next: null });
  expect(await d.api.chat.find(AUTH, key!, { id: 'x', words: 'session', among: 'all', cut: [] })).toEqual({ rows: [], done: true });
  const item = last(f).items[0]!;
  expect(await d.api.chat.whole(AUTH, key!, item.id)).toEqual(item);
});

test('a chat whose player didn’t come is asked for again', async () => {
  let n = 0;
  const d = demo(async () => { if (++n === 1) throw new Error('offline'); return createPlayer; });
  await expect(d.api.chat.open(AUTH)).rejects.toThrow('offline');
  expect(await d.api.chat.open(AUTH)).toMatchObject({ turns: [{}, {}] });
});

test('a closed terminal takes its chat with it', async () => {
  const d = demo();
  await d.open(AUTH);
  d.api.terminals.input(AUTH, '1');
  await d.pass(500);
  await d.api.terminals.close(AUTH);
  await d.pass(5000);
  expect(await d.api.chat.open(AUTH)).toBeNull();
  expect(await d.api.chat.send(AUTH, words('Hello?'))).toBeNull();
});

test('a new session opens with its chat where the settings say so', async () => {
  const d = demo();
  expect((await d.api.terminals.createSession(SIZE)).opens).toBeUndefined();
  await d.api.settings.set({ newSessionsIn: 'chat' });
  expect((await d.api.terminals.createSession(SIZE)).opens).toBe('chat');
});
