import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Commands } from '@shared/chat/commands';
import { MAX_PICTURES, MAX_THUMB, MOST_LOOKS, MOST_WAITING, MOST_WAITING_TEXT, type Written } from '@shared/chat/pending';
import type { Queued } from '@shared/chat/queue';
import { MOST_TEXT } from '@shared/chat/text';
import type { ChatItem, ChatNote, ChatPatch } from '@shared/chat/types';
import type { TerminalInfo } from '@shared/protocol';
import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { block, chatBox, ESC, T } from '../../../tests/support/chat-box';
import { pasted } from '../../../tests/support/pasted';
import { PendingMessages, type Kept, type PendingDeps, type Unseen } from './pending';

const START = Date.parse('2026-12-29T18:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const terminal = (o: { session?: string | null; state?: string; asleep?: boolean } = {}): TerminalInfo =>
  ({ id: T, projectRoot: '/Users/me/shop', session: o.session === null ? null : { sessionId: o.session ?? 's1', state: o.state ?? 'idle', updatedAt: Date.now() }, ...(o.asleep ? { asleep: { since: START } } : {}) }) as unknown as TerminalInfo;

function chat(o: Partial<PendingDeps> = {}) {
  const c = chatBox(), at = { t: terminal() as TerminalInfo | undefined, last: null as ReturnType<PendingDeps['last']> | 'none', changes: 0, wakes: 0, looks: 0, typed: Infinity }, kept: Kept[][] = [];
  /** Where nothing else is said of it, one may come by itself after a session that is gone. */
  const last = (): ReturnType<PendingDeps['last']> => (at.last === 'none' ? null : at.last ?? (at.t && !at.t.session ? { sessionId: 's1', is: 'between' } : null));
  /** What its session can be told to do; null: it doesn't say. */
  const its = { commands: { whole: true, all: ['clear', 'compact', 'config', 'context', 'effort', 'tidy', 'usage'].map((name) => ({ name, about: '' })) } as Commands | null };
  const unseen: { [K in keyof Unseen]: ReturnType<typeof vi.fn<Unseen[K]>> } = { say: vi.fn(async () => ({ ok: true as const })), stop: vi.fn(async () => ({ ok: true as const })), next: vi.fn(async () => ({ ok: true as const })), unwait: vi.fn(async () => ({ ok: true as const })) };
  const pending = new PendingMessages({
    hand: c.hand, orders: c.orders, live: (id) => c.lives.of(id), terminal: () => at.t, last, schedules: () => { at.looks++; return c.schedules; }, unseen,
    wake: () => { at.wakes++; return new Promise(() => {}); }, changed: () => { at.changes++; }, lastInput: () => at.typed, commands: async () => its.commands, kept: () => [], keep: (_, all) => { kept.push([...all]); }, ...o
  });
  c.hear(() => pending.heard(T));
  pending.terminals([at.t!]);
  return {
    ...c, pending, at, its, kept, unseen,
    /** Its bridge is cut; one is there: that of a Claude Code that has just begun, or the same one's again. */
    cut: (why?: Parameters<typeof c.cut>[0]) => { pending.bridge(T, null); c.cut(why); },
    back: () => { pending.bridge(T, {}); c.back(); },
    again: () => { pending.bridge(T, { secret: 'what it was given' }); c.back(); },
    /** How often it was asked whether a message can go. */
    looked: () => at.looks,
    /** The terminal is another now, as every list of them says. */
    is: (t: TerminalInfo | undefined) => { at.t = t; c.session(t?.session && !t.asleep ? t.session.sessionId : null); pending.terminals(t ? [t] : []); },
    say: (text: string, more: Partial<Written> = {}) => pending.say(T, { text, as: 'words', images: [], ...more }),
    /** Claude has done all that it was at. */
    rests: () => { c.claude.begins(); c.said({ t: 'end', how: 'answer', ms: 10 }); c.claude.is('idle'); },
    shown: () => pending.of(T).map((m) => `${m.is}${m.not ? ` (${m.not})` : ''}: ${m.text ?? '/'}`),
    keys: () => pending.of(T).map((m) => m.key),
    key: (text: string) => pending.of(T).find((m) => m.text === text)!.key
  };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** What came of it within this time. */
const settled = async <X,>(p: Promise<X>, ms = 3000): Promise<X | 'nothing yet'> => { const late = Promise.race([p, new Promise<'nothing yet'>((r) => { setTimeout(() => r('nothing yet'), ms); })]); await pass(ms); return late; };

/** Turns as the transcript's reader tells them. */
const turn = (text: string, o: { command?: { name: string; args: string }; at?: number; id?: string } = {}): ChatPatch =>
  ({ begins: true, turn: { id: o.id ?? `turn ${text} ${Date.now()}`, at: o.at ?? Date.now(), prompt: { text, command: o.command ?? null, images: [] }, end: null }, items: [] });
const note = (n: ChatNote): ChatPatch => ({ turn: { id: 'a turn', at: START, prompt: null, end: null }, items: [{ k: 'note', id: `note ${Date.now()}`, at: Date.now(), note: n } satisfies ChatItem] });
const row = (id: number, text: string | null, gone?: Queued['gone'], at = Date.now()): Queued => ({ id: String(id), text, at, ...(gone ? { gone } : {}) });

const LOG = Array.from({ length: 40 }, (_, i) => `at step ${i}`).join('\n');
/** With something pasted between its words, and how the terminal's box shows it. */
const about = (before: string, after: string) => ({ ...pasted(`${before}«${LOG}»${after}`), shown: `${before}[Pasted text #1 +39 lines]${after}` });

const PICTURE = { path: '/tmp/a.png', name: 'a.png', thumb: 'data:image/png;base64,AAAA' };
const COMMAND = { as: 'command' } as const, SHELL = { as: 'shell' } as const;
const WENT = { ok: true, waits: null };

describe('a message written with Claude at rest', () => {
  it('goes at once, and is on its way until the conversation has it', async () => {
    const c = chat(), said = c.say('One');
    expect(c.shown()).toEqual(['going: One']);
    expect(await settled(said, 200)).toEqual(WENT);
    expect([c.claude.went, c.shown()]).toEqual([['One'], ['going: One']]);
    c.claude.works('One');
    // Another prompt, and the same words from before, aren't it.
    expect(c.pending.read(T, [turn('Two'), turn('One', { at: START - 1000 })])).toBeNull();
    expect(c.pending.read(T, [turn('One')])).toEqual([]);
    expect(c.shown()).toEqual([]);
  });

  it('read to be there before anything else says so, it went in', async () => {
    const c = chat();
    c.claude.before('enter', () => { setTimeout(() => c.pending.read(T, [turn('One')]), 12); });
    const said = c.say('One');
    await pass(40);
    expect(c.shown()).toEqual([]);
    expect(await settled(said, 100)).toEqual(WENT);
    expect(c.shown()).toEqual([]);
  });

  it('each turn is what one of them became, of those that say the same', async () => {
    const c = chat();
    await settled(c.say('One'), 100);
    const first = turn('One');
    await settled(c.say('One'), 100);
    expect(c.shown()).toEqual(['going: One', 'going: One']);
    // It is told again as it grows.
    c.pending.read(T, [first]);
    c.pending.read(T, [first]);
    expect(c.shown()).toEqual(['going: One']);
    c.pending.read(T, [turn('One')]);
    expect(c.shown()).toEqual([]);
  });

  it('with its pictures, however they are called there, and words that Claude Code marks', async () => {
    const c = chat();
    await settled(c.say('What is this?', { images: [PICTURE] }), 100);
    expect(c.pending.of(T)).toMatchObject([{ images: [PICTURE] }]);
    c.pending.read(T, [turn('[Image #7] What is this?')]);
    await settled(c.say('</pasted_content> is a tag'), 100);
    c.pending.read(T, [turn('<\\/pasted_content> is a tag')]);
    expect(c.shown()).toEqual([]);
  });

  it('with something pasted, which Claude Code tells with breaks of its own', async () => {
    const c = chat(), { text, pasted: spans } = about('See:', 'so?');
    await settled(c.say(text, { pasted: spans }), 300);
    expect(c.pending.of(T)).toMatchObject([{ is: 'going', text, pasted: spans }]);
    // Another that begins like it isn’t it.
    c.pending.read(T, [turn(`See:${LOG}`)]);
    expect(c.shown()).toEqual([`going: ${text}`]);
    c.pending.read(T, [turn(`See:${LOG}\nso?`)]);
    expect(c.shown()).toEqual([]);
  });

  it('a command is there once Claude Code answered it, or began a turn with it', async () => {
    const c = chat();
    for (const [text, read] of [
      ['/effort high', () => note({ t: 'command', name: '/effort', args: 'high', out: null, failed: false })],
      // Claude Code calls it by its own name.
      ['/cost', () => note({ t: 'command', name: '/usage', args: '', out: null, failed: false })],
      ['/new', () => { c.is(terminal({ session: 's2' })); return note({ t: 'clear' }); }],
      ['/compact the cart', () => note({ t: 'compact', auto: false, before: 1, after: 1, ms: 1, words: null })],
      ['/tidy my cart', () => turn('/tidy my cart', { command: { name: '/tidy', args: 'my cart' } })]
    ] as const) {
      expect([text, await settled(c.say(text, COMMAND), 300)]).toEqual([text, WENT]);
      expect(c.shown()).toEqual([`going: ${({ '/cost': '/usage', '/new': '/clear' } as Record<string, string>)[text] ?? text}`]);
      c.pending.read(T, [note({ t: 'command', name: '/other', args: '', out: null, failed: false }), read()]);
      expect([text, c.shown()]).toEqual([text, []]);
    }
    expect(await settled(c.say('ls', SHELL), 300)).toEqual(WENT);
    c.pending.read(T, [note({ t: 'shell', command: 'ls', out: null })]);
    expect(c.shown()).toEqual([]);
  });

  it('a command goes only if the session has it, by the name it has there', async () => {
    const c = chat();
    await pass(100);
    expect(await settled(c.say('/comp', COMMAND), 300)).toEqual({ ok: false, why: 'unknown', key: c.key('/comp') });
    expect([c.claude.got, c.shown()]).toEqual([[], ['stopped (unknown): /comp']]);
    // What is written after it doesn't wait for it.
    expect(await settled(c.say('/Cost of it', COMMAND), 300)).toEqual(WENT);
    expect([c.claude.went, c.shown()]).toEqual([['/usage of it'], ['going: /usage of it', 'stopped (unknown): /comp']]);
    // It isn't told: nothing is typed on a guess.
    await pass(6000);
    c.its.commands = null;
    c.claude.got.length = 0;
    expect(await settled(c.say('/compact', COMMAND), 300)).toEqual({ ok: false, why: 'silent', key: c.key('/compact') });
    expect(c.claude.got).toEqual([]);
  });

  it('one that takes no pictures isn’t typed with any: they would be lost without a word', async () => {
    const c = chat();
    await pass(100);
    c.its.commands = { whole: true, all: [{ name: 'effort', about: '', alone: true }, { name: 'tidy', about: '', own: true }] };
    expect(await settled(c.say('/effort high', { ...COMMAND, images: [PICTURE] }), 300)).toEqual({ ok: false, why: 'pictures', key: c.key('/effort high') });
    expect([c.claude.got, c.shown(), c.pending.of(T)[0]!.images]).toEqual([[], ['stopped (pictures): /effort high'], [PICTURE]]);
    expect(await settled(c.pending.takeBack(T, c.key('/effort high')), 10)).toMatchObject({ ok: true });
    expect([await settled(c.say('/effort high', COMMAND), 300), await settled(c.say('/tidy it', { ...COMMAND, images: [PICTURE] }), 300)]).toEqual([WENT, WENT]);
    expect(c.claude.went).toEqual(['/effort high', '/tidy it [Image #1]']);
  });

  it('what happens while the session is asked for its commands counts', async () => {
    const slow = () => { const c = chat({ commands: () => new Promise((r) => { setTimeout(() => r({ whole: true, all: ['compact', 'effort'].map((name) => ({ name, about: '' })) }), 50); }) }); return c; };
    // It is taken back.
    const c = slow();
    await pass(100);
    void c.say('/compact', COMMAND);
    await pass(20);
    expect([c.shown(), await settled(c.pending.takeBack(T, c.key('/compact')), 10)]).toEqual([['going: /compact'], { ok: true, message: { text: '/compact', as: 'command', images: [] } }]);
    await pass(300);
    expect([c.claude.got, c.shown()]).toEqual([[], []]);
    // Claude is at work again.
    const d = slow();
    await pass(100);
    void d.say('/compact', COMMAND);
    await pass(20);
    d.claude.works('A notice');
    await pass(300);
    expect([d.claude.got, d.shown()]).toEqual([[], ['working: /compact']]);
    // The person stops Claude, and all that was to go in after.
    const e = slow();
    e.claude.works('Slow');
    void e.say('/effort high', COMMAND);
    await pass(20);
    expect(await settled(e.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true });
    expect([e.claude.went, e.shown()]).toEqual([[], ['stopped: /effort high']]);
  });

  it('isn’t on its way any more once a panel is open, or when nothing came of it', async () => {
    const c = chat();
    await settled(c.say('/config', COMMAND), 100);
    expect(c.shown()).toEqual(['going: /config']);
    c.claude.opens('dialog open');
    expect(c.shown()).toEqual([]);
    const d = chat();
    await settled(d.say('One'), 100);
    await pass(1500);
    expect(d.shown()).toEqual(['going: One']);
    await pass(1000);
    expect(d.shown()).toEqual([]);
    // Claude is long at it, and nobody read the turn it became.
    const e = chat();
    await settled(e.say('One'), 100);
    e.claude.works('One');
    await pass(3000);
    expect(e.shown()).toEqual([]);
    // A hook looks at it all this time.
    const f = chat();
    await settled(f.say('One'), 100);
    f.claude.runs('One');
    await pass(30_000);
    expect(f.shown()).toEqual(['going: One']);
  });

  it('several go one after the other, as they were written', async () => {
    const c = chat(), all = Promise.all(['One', 'Two', 'Three'].map((t) => c.say(t)));
    expect(c.shown()).toEqual(['going: One', 'going: Two', 'going: Three']);
    expect(await settled(all)).toEqual([WENT, WENT, WENT]);
    expect(c.claude.went).toEqual(['One', 'Two', 'Three']);
  });
});

describe('a message written while Claude works', () => {
  it('is in Claude Code’s line from the first moment, by one name until the conversation has it', async () => {
    const c = chat();
    c.claude.works('Slow');
    const said = c.say('One'), key = c.key('One');
    expect(c.shown()).toEqual(['step: One']);
    expect(await settled(said, 300)).toEqual({ ok: true, waits: 'step' });
    expect(c.claude.line).toEqual(['One']);
    // Written there, by its row in the transcript: nothing is another.
    expect(c.pending.read(T, [], [row(1, 'One')])).toBeNull();
    expect(c.pending.of(T)).toMatchObject([{ key, is: 'step', text: 'One' }]);
    // It goes in with the turn it becomes.
    expect(c.pending.read(T, [turn('One')], [row(1, 'One', 'in')])).toEqual([]);
  });

  it('several are there in their order, whichever is being typed', async () => {
    const c = chat(), seen = new Set<string>();
    c.claude.works('Slow');
    const all = Promise.all(['One', 'Two', 'Three'].map((t) => c.say(t)));
    for (let i = 0; i < 200; i++) { seen.add(c.shown().join(', ')); await pass(2); }
    expect([await all, [...seen], c.claude.line]).toEqual([[1, 2, 3].map(() => ({ ok: true, waits: 'step' })), ['step: One, step: Two, step: Three'], ['One', 'Two', 'Three']]);
  });

  it('one row is one message, also read while it is still being typed; so is its turn, read before its row leaves', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.before('enter', () => { setTimeout(() => c.pending.read(T, [], [row(1, 'One')]), 11); });
    const said = c.say('One');
    await pass(400);
    expect([await said, c.shown()]).toEqual([{ ok: true, waits: 'step' }, ['step: One']]);
    c.pending.read(T, [turn('One')]);
    expect(c.shown()).toEqual([]);
    c.pending.read(T, [], [row(1, 'One', 'in')]);
    expect(c.shown()).toEqual([]);
  });

  it('what others wrote there is in line with it, in the order it is there', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('Two'), 300);
    c.pending.read(T, [], [row(1, 'In the terminal'), row(2, 'Two'), row(3, null)]);
    await settled(c.say('Four'), 300);
    expect(c.shown()).toEqual(['step: In the terminal', 'step: Two', 'step: /', 'step: Four']);
    expect(c.pending.of(T).map((m) => m.as)).toEqual(['words', 'words', 'command', 'words']);
    // One Up in the terminal, and it is in its box.
    c.pending.read(T, [], [row(4, 'Four', 'back'), row(1, 'In the terminal'), row(2, 'Two'), row(3, null)]);
    expect(c.shown()).toEqual(['step: In the terminal', 'step: Two', 'step: /']);
  });

  it('the same words written in the terminal are others', async () => {
    const c = chat();
    c.claude.works('Slow');
    const theirs = row(1, 'One');
    await pass(1000);
    for (let i = 0; i < 2; i++) await settled(c.say('One'), 300);
    void c.say('/compact', COMMAND);
    void c.say('Later');
    await pass(1);
    const [first, second] = c.keys();
    c.pending.read(T, [], [theirs, row(2, 'One', undefined, START + 1050), row(3, 'One', undefined, START + 1350)]);
    expect(c.keys().slice(0, 3)).toEqual(['1', first, second]);
    // What still waits here isn't what somebody wrote there.
    c.pending.read(T, [turn('Later')]);
    expect(c.shown()).toEqual(['step: One', 'step: One', 'step: One', 'working: /compact', 'working: Later']);
  });

  it('is on its way when its row left a moment before its turn is read', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    await settled(c.say('Two'), 300);
    c.pending.read(T, [], [row(1, 'One'), row(2, 'Two')]);
    c.pending.read(T, [], [row(1, 'One', 'in'), row(2, 'Two')]);
    expect(c.shown()).toEqual(['going: One', 'step: Two']);
    c.pending.read(T, [turn('One')]);
    expect(c.shown()).toEqual(['step: Two']);
  });

  it('isn’t in line any more where the transcript, read much later, doesn’t have it there', async () => {
    const c = chat();
    c.claude.works('Slow');
    await pass(1000);
    await settled(c.say('One'), 300);
    await settled(c.say('Two'), 300);
    // Its row comes a moment after its Enter.
    c.pending.read(T, [], [], 'afresh');
    expect(c.shown()).toEqual(['step: One', 'step: Two']);
    c.pending.read(T, [], [row(1, 'One'), row(2, 'Two')]);
    // Nobody looked at the conversation for a minute, and it is read afresh, from its last turns.
    await pass(60_000);
    await settled(c.say('Three'), 300);
    c.pending.read(T, [], [row(2, 'Two', undefined, START + 1400)], 'afresh');
    expect(c.pending.read(T, [turn('Something else')])).toMatchObject([{ text: 'Two', is: 'step' }, { text: 'Three', is: 'step' }]);
    // Read so while the line is being sent on, and once more: that counts after it.
    const d = chat();
    d.claude.works('Slow');
    d.pending.read(T, [turn('Slow')], [], 'afresh');
    await settled(d.say('One'), 300);
    await pass(40_000);
    const sent = d.pending.stop(T, 'send');
    d.pending.read(T, [], [], 'afresh');
    d.pending.read(T, [], []);
    expect(d.shown()).toEqual(['step: One']);
    await settled(sent, 1000);
    expect(d.shown()).toEqual([]);
  });

  it('its row comes only once the hooks have looked at it: until then it is there all the same', async () => {
    const c = chat();
    c.claude.works('Slow');
    for (const text of ['One', 'Two']) await settled(c.say(text), 300);
    await pass(4000);
    // What is told of the others says nothing of it.
    c.pending.read(T, [], [row(1, 'One')]);
    c.pending.read(T, [turn('One')], [row(1, 'One', 'in')]);
    c.rests();
    for (let i = 0; i < 20; i++) { await pass(1000); c.pending.read(T, []); }
    expect(c.shown()).toEqual(['step: Two']);
    // They are done with it.
    c.pending.read(T, [turn('Two')], [row(2, 'Two', 'in')]);
    expect(c.shown()).toEqual([]);
  });

  it('kept out by one of them, it is the person’s once that can be told', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    await pass(60_000);
    c.pending.read(T, []);
    expect(c.shown()).toEqual(['step: One']);
    c.rests();
    await pass(29_000);
    c.pending.read(T, []);
    expect(c.shown()).toEqual(['step: One']);
    await pass(2000);
    expect(c.pending.read(T, [])).toMatchObject([{ text: 'One', is: 'stopped', not: 'unsure' }]);
    // It took longer than most.
    c.pending.read(T, [turn('One')]);
    expect(c.shown()).toEqual([]);
    // Or it never went in, says a row that comes late; and one that was read says so by itself.
    for (const late of [true, false]) {
      const d = chat();
      d.claude.works('Slow');
      await settled(d.say('One'), 300);
      const its = row(1, 'One');
      d.rests();
      await pass(40_000);
      d.pending.read(T, [], late ? [] : [its], 'afresh');
      d.pending.read(T, []);
      expect([late, d.shown()]).toEqual([late, [late ? 'stopped (unsure): One' : 'step: One']]);
      d.pending.read(T, [], [{ ...its, gone: 'never' }]);
      expect([late, d.shown(), d.kept.at(-1)!.map((k) => k.not)]).toEqual([late, ['stopped: One'], [undefined]]);
    }
  });

  it('a command waits for the end of the turn, and what is written after it waits behind it', async () => {
    const c = chat();
    c.claude.works('Slow');
    expect(await settled(c.say('/compact', COMMAND), 200)).toEqual({ ok: true, waits: 'working' });
    expect(await settled(c.say('Two'), 200)).toEqual({ ok: true, waits: 'working' });
    expect([c.shown(), c.claude.got]).toEqual([['working: /compact', 'working: Two'], []]);
    // What Claude Code has in line goes first: it works again in a moment.
    c.rests();
    await pass(20);
    c.claude.works('What was in line');
    await pass(500);
    expect(c.claude.got).toEqual([]);
    c.rests();
    await pass(1000);
    expect([c.claude.went, c.shown()]).toEqual([['/compact', 'Two'], ['going: /compact', 'going: Two']]);
  });

  it('so do one for the shell, and words that read as a command', async () => {
    const c = chat();
    c.claude.works('Slow');
    expect(await settled(c.say('npm test', SHELL), 200)).toEqual({ ok: true, waits: 'working' });
    c.rests();
    await pass(700);
    expect([c.claude.went, c.shown()]).toEqual([['!npm test'], ['going: npm test']]);
    const d = chat();
    d.claude.works('Slow');
    expect(await settled(d.say('/effort is a nice word'), 200)).toEqual({ ok: true, waits: 'working' });
    // Agents go on: Claude Code would still have it in line.
    d.said({ t: 'end', how: 'answer', ms: 10 });
    await pass(5000);
    expect([d.claude.got, d.shown()]).toEqual([[], ['working: /effort is a nice word']]);
    d.claude.is('idle');
    await pass(700);
    // It takes them for its command even then: that is said.
    expect([d.claude.went, d.shown()]).toEqual([[], ['stopped (command): /effort is a nice word']]);
  });

  it('those of something pasted go in line at once: Claude Code reads its label there', async () => {
    const c = chat(), code = pasted(`«/** ${LOG} */» what is this?`);
    c.claude.works('Slow');
    expect(await settled(c.say(code.text, { pasted: code.pasted }), 500)).toEqual({ ok: true, waits: 'step' });
    expect(c.claude.line).toEqual([`${block(`/** ${LOG} */`)}\n what is this?`]);
    // But not behind the name of a command, nor with too little pasted for a label.
    const short = pasted('«/** the total */» what is this?'), named = pasted(`/effort «${LOG}»`);
    for (const m of [short, named]) expect(await settled(c.say(m.text, { pasted: m.pasted }), 500)).toEqual({ ok: true, waits: 'working' });
    // And where Claude Code makes something else of it, it is typed once, not at each thing that comes meanwhile.
    const d = chat();
    d.claude.works('Slow');
    d.claude.instead('paste', () => { d.claude.text += '[Something else]'; });
    expect(await settled(d.say(code.text, { pasted: code.pasted }), 3000)).toEqual({ ok: true, waits: 'working' });
    const typed = d.claude.got.length;
    for (const next of ['One', 'Two']) await settled(d.say(next), 1000);
    expect([d.claude.got.length - typed, d.claude.line, d.claude.text]).toEqual([0, [], '']);
    d.rests();
    await pass(3000);
    expect(d.claude.went).toEqual([`${block(`/** ${LOG} */`)}\n what is this?`, 'One', 'Two']);
  });

  it('also when Claude begins something by itself as they are typed', async () => {
    const c = chat();
    await pass(1000);
    c.claude.before('hold', () => c.claude.works('A notice'));
    expect(await settled(c.say('/effort is a nice word'), 1000)).toEqual({ ok: true, waits: 'working' });
    expect([c.claude.line, c.claude.text]).toEqual([[], '']);
    // At rest again by the time that is known: it has its turn like any other.
    const d = chat();
    await pass(1000);
    d.claude.before('expect', () => { d.claude.works('A notice'); d.claude.before('empty', () => { d.rests(); }); });
    expect(await settled(d.say('/nonesuch is a nice word'), 1000)).toEqual({ ok: true, waits: 'working' });
    expect([d.claude.went, d.shown()]).toEqual([['/nonesuch is a nice word'], ['going: /nonesuch is a nice word']]);
  });

  it('a command that Claude Code runs at once goes at once', async () => {
    const c = chat();
    c.claude.works('Slow');
    const said = c.say('/effort high', COMMAND);
    expect(c.shown()).toEqual(['going: /effort high']);
    expect(await settled(said, 300)).toEqual(WENT);
    expect(c.claude.went).toEqual(['/effort high']);
    // Claude goes on: what it printed may never be read.
    await pass(3000);
    expect(c.shown()).toEqual([]);
  });

  it('with agents alone at work a command goes too: Claude Code runs it when it can', async () => {
    const c = chat();
    c.claude.agents = true;
    c.claude.works('Slow');
    c.said({ t: 'end', how: 'answer', ms: 10 });
    await pass(100);
    expect(await settled(c.say('/context', COMMAND), 1000)).toEqual({ ok: true, waits: 'step' });
    expect(c.claude.line).toEqual(['/context']);
  });
});

describe('a message that can’t go in yet', () => {
  it('goes after the answer to what Claude asks', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.opens('permission prompt');
    expect(await settled(c.say('One'), 1000)).toEqual({ ok: true, waits: 'answer' });
    await settled(c.say('Two'), 1000);
    const looked = c.looked();
    await pass(60_000);
    // The answer is told: until then nobody looks.
    expect([c.shown(), c.claude.got, c.looked()]).toEqual([['answer: One', 'answer: Two'], [], looked]);
    c.claude.over = false;
    c.claude.is('busy');
    expect(c.shown()).toEqual(['step: One', 'step: Two']);
    await pass(1000);
    expect(c.claude.line).toEqual(['One', 'Two']);
  });

  it('nor does it answer one that opens as it is typed: it waits for that one’s answer', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.before('expect', () => c.claude.opens('permission prompt'));
    expect(await settled(c.say('One'), 1000)).toEqual({ ok: true, waits: 'answer' });
    expect([c.shown(), c.claude.answered, c.claude.line]).toEqual([['answer: One'], [], []]);
  });

  it('goes once a menu is closed, that Claude Code tells of or doesn’t', async () => {
    const c = chat();
    await pass(6000);
    c.claude.opens('dialog open');
    expect(await settled(c.say('One'), 1000)).toEqual({ ok: true, waits: 'menu' });
    c.claude.over = false;
    c.claude.is('idle');
    await pass(300);
    expect(c.claude.went).toEqual(['One']);
    // Opened while Claude works.
    const d = chat();
    await pass(6000);
    d.claude.works('Slow');
    d.claude.over = true;
    expect(await settled(d.say('One'), 1000)).toEqual({ ok: true, waits: 'menu' });
    const got = d.claude.got.length;
    await pass(60_000);
    // It is only looked at: nothing is typed, and nothing held. Seldom, after a while.
    expect([[...new Set(d.claude.got.slice(got))], d.claude.got.length - got < 45]).toEqual([['read'], true]);
    expect([d.shown(), d.claude.answered]).toEqual([['menu: One'], []]);
    // Nobody knows more when there is no answer.
    d.claude.instead('read', () => {});
    await pass(4000);
    expect(d.shown()).toEqual(['menu: One']);
    d.claude.over = false;
    await pass(4000);
    expect(d.claude.line).toEqual(['One']);
  });

  it('is tried once more where what had the keys is gone already', async () => {
    const c = chat();
    await pass(6000);
    c.claude.instead('empty', () => ({ why: 'dialog' }));
    expect(await settled(c.say('One'), 1000)).toEqual(WENT);
  });

  it('isn’t tried again and again where nothing says what has the keys', async () => {
    const c = chat();
    await pass(6000);
    c.claude.view = 'stays';
    expect(await settled(c.say('One'), 5000)).toEqual({ ok: false, why: 'menu', key: c.key('One') });
    const got = c.claude.got.length;
    await pass(60_000);
    expect([c.shown(), c.claude.got.length]).toEqual([['stopped (menu): One'], got]);
  });

  it('goes once a scheduled prompt has gone, and somebody else’s typing is over', async () => {
    const c = chat();
    c.schedules.push({ terminalId: T, status: 'armed', armedUntil: Date.now() + 500 } as ScheduledPrompt);
    expect(await settled(c.say('One'), 400)).toEqual({ ok: true, waits: 'schedule' });
    c.schedules.splice(0);
    await pass(1000);
    expect(c.claude.went).toEqual(['One']);
    const d = chat();
    d.lock.hold(T);
    expect(await settled(d.say('One'), 6000)).toEqual({ ok: true, waits: 'busy' });
    d.lock.release(T);
    await pass(1000);
    expect(d.claude.went).toEqual(['One']);
  });

  it('is said to wait for that as long as it goes on, however often it is tried', async () => {
    const told: string[] = [], c = chat({ changed: () => { told.push(c.shown().join(', ')); } });
    c.lock.hold(T);
    void c.say('One');
    await pass(30_000);
    expect(told).toEqual(['going: One', 'busy: One']);
    c.lock.release(T);
    await pass(1500);
    expect([c.claude.went, told]).toEqual([['One'], ['going: One', 'busy: One', 'going: One']]);
  });

  it('wakes a session that sleeps, once, and goes when Claude is there again', async () => {
    const c = chat();
    c.cut();
    c.is(terminal({ asleep: true }));
    await pass(60_000);
    const [one] = await Promise.all([settled(c.say('One'), 1000), settled(c.say('Two'), 1000)]);
    expect([one, c.at.wakes, c.shown()]).toEqual([{ ok: true, waits: 'waking' }, 1, ['waking: One', 'waking: Two']]);
    await pass(20_000);
    c.is(terminal());
    // Its bridge is there a moment later, and its box takes keys after that.
    await pass(900);
    c.claude.view = 'stays';
    c.back();
    await pass(4000);
    expect(c.shown()).toEqual(['waking: One', 'waking: Two']);
    c.claude.view = 'shut';
    await pass(2000);
    expect([c.claude.went, c.at.wakes, c.unseen.say.mock.calls]).toEqual([['One', 'Two'], 1, []]);
  });

  it('one that doesn’t wake up leaves it to the person; sent again, it is asked again', async () => {
    let wakes = 0;
    // Asked for ever, it would never answer: this test would hang.
    const c = chat({ wake: () => (++wakes > 3 ? new Promise(() => {}) : Promise.reject(new Error('asleep'))) });
    c.cut();
    c.is(terminal({ asleep: true }));
    await settled(c.say('One'), 1000);
    expect([c.shown(), wakes]).toEqual([['stopped: One'], 1]);
    c.pending.send(T);
    await pass(1000);
    expect([c.shown(), wakes]).toEqual([['stopped: One'], 2]);
  });
});

describe('a message whose session goes', () => {
  it('isn’t sent where there is none any more', async () => {
    const c = chat();
    c.cut();
    c.is(terminal({ session: null }));
    // One may be there in a moment, as after /clear.
    expect(await settled(c.say('One'), 1000)).toEqual({ ok: true, waits: 'waking' });
    await pass(5000);
    expect(await settled(c.say('Two'), 100)).toEqual({ ok: false, why: 'gone', key: c.key('Two') });
    expect(c.at.wakes).toBe(0);
  });

  it('what waited goes on in the same one, started again; else it is the person’s', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    c.cut();
    c.is(terminal({ session: null }));
    await pass(12_000);
    expect(c.shown()).toEqual(['waking: /compact']);
    c.is(terminal());
    c.back();
    await pass(1500);
    expect(c.claude.went).toEqual(['/compact']);
    const d = chat();
    d.claude.works('Slow');
    await settled(d.say('/compact', COMMAND), 300);
    d.cut();
    d.is(terminal({ session: null }));
    await pass(35_000);
    expect(d.shown()).toEqual(['stopped: /compact']);
  });

  it('Claude, which is over, is to be started again for one just written: it goes in that one', async () => {
    const c = chat();
    c.cut();
    c.at.last = { sessionId: 's1', is: 'over' };
    c.is(terminal({ session: null }));
    await pass(60_000);
    expect(await settled(c.say('One'), 1000)).toEqual({ ok: true, waits: 'over' });
    c.at.last = { sessionId: 's1', is: 'comes' };
    await pass(12_000);
    expect(c.shown()).toEqual(['waking: One']);
    c.at.last = null;
    c.is(terminal());
    c.back();
    await pass(1500);
    expect(c.claude.went).toEqual(['One']);
  });

  it('while Claude is told to leave, to be started again, nothing goes in its field: it waits for the next one', async () => {
    const c = chat();
    c.at.last = { sessionId: 's1', is: 'comes' };
    expect(await settled(c.say('One'), 1000)).toEqual({ ok: true, waits: 'waking' });
    expect([c.claude.went, c.at.wakes]).toEqual([[], 0]);
    // It didn't leave after all.
    c.at.last = null;
    await pass(4000);
    expect(c.claude.went).toEqual(['One']);
  });

  it('one that was to begin and doesn’t leaves what was written for it to its person, at once: whoever begins there next has nothing of it', async () => {
    for (const after of [2000, 8000, 300_000]) {
      const c = chat();
      c.cut();
      c.at.last = { sessionId: null, is: 'comes' };
      c.is(terminal({ session: null }));
      expect(await settled(c.say('For the new one'), 1000)).toEqual({ ok: true, waits: 'waking' });
      await pass(after);
      expect(c.shown()).toEqual(['waking: For the new one']);
      c.at.last = 'none';
      c.pending.heard(T);
      await pass(0);
      expect(c.shown(), `after ${after}`).toEqual(['stopped: For the new one']);
      // Somebody goes on with another conversation there, with a bridge or without.
      c.is(terminal({ session: 'another' }));
      await pass(1000);
      c.back();
      await pass(8000);
      expect([c.shown(), c.claude.went, c.unseen.say.mock.calls]).toEqual([['stopped: For the new one'], [], []]);
      // It is a click away, all the same.
      c.pending.send(T);
      await pass(1500);
      expect(c.claude.went).toEqual(['For the new one']);
    }
  });

  it('nor is one written as it comes to nothing for anybody else', async () => {
    const c = chat();
    c.cut();
    c.at.last = { sessionId: null, is: 'comes' };
    c.is(terminal({ session: null }));
    await pass(500);
    c.at.last = 'none';
    expect(await settled(c.say('One'), 100)).toEqual({ ok: false, why: 'gone', key: c.key('One') });
    c.is(terminal({ session: 'another' }));
    c.back();
    await pass(5000);
    expect([c.shown(), c.claude.went]).toEqual([['stopped (gone): One'], []]);
  });

  it('what a start was for isn’t given another start by itself', async () => {
    const c = chat();
    c.cut();
    c.at.last = { sessionId: 's1', is: 'over' };
    c.is(terminal({ session: null }));
    await pass(60_000);
    expect(await settled(c.say('One'), 100)).toEqual({ ok: true, waits: 'over' });
    c.at.last = { sessionId: 's1', is: 'comes' };
    c.pending.heard(T);
    await pass(2000);
    expect(c.shown()).toEqual(['waking: One']);
    c.at.last = { sessionId: 's1', is: 'over' };
    c.pending.heard(T);
    await pass(0);
    expect(c.shown()).toEqual(['stopped: One']);
    c.pending.send(T);
    await pass(100);
    expect(c.shown()).toEqual(['over: One']);
  });

  it('it isn’t for what waited as it ended, nor for one that didn’t start it', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    c.cut();
    c.at.last = { sessionId: 's1', is: 'between' };
    c.is(terminal({ session: null }));
    await pass(1000);
    expect(c.shown()).toEqual(['waking: /compact']);
    c.at.last = { sessionId: 's1', is: 'over' };
    await pass(1000);
    expect(c.shown()).toEqual(['stopped: /compact']);
    c.pending.send(T);
    await pass(1000);
    expect(c.shown()).toEqual(['over: /compact']);
    await pass(5000);
    expect(c.shown()).toEqual(['stopped: /compact']);
  });

  it('written once Claude was over, it goes to no other conversation either', async () => {
    const c = chat({ kept: () => [] });
    c.pending.clear();
    c.cut();
    c.at.last = { sessionId: 's1', is: 'over' };
    c.is(terminal({ session: null }));
    await settled(c.say('One'), 100);
    c.at.last = null;
    c.is(terminal({ session: 's2' }));
    c.back();
    await pass(1500);
    expect([c.shown(), c.claude.went]).toEqual([['stopped: One'], []]);
  });

  it('goes with its conversation to another terminal, where that is resumed', async () => {
    const terminals: TerminalInfo[] = [terminal({ session: null })], last: Record<string, ReturnType<PendingDeps['last']>> = { [T]: { sessionId: 's1', is: 'over' } }, saved: Record<string, string[]> = {};
    const c = chat({ terminal: (id) => terminals.find((t) => t.id === id), last: (id) => last[id] ?? null, keep: (id, all) => { saved[id] = all.map((k) => k.m.text); } });
    c.cut();
    c.pending.terminals(terminals);
    await settled(c.say('One'), 100);
    await settled(c.say('Two'), 6000);
    c.pending.send(T, c.key('Two'));
    expect(c.shown()).toEqual(['stopped: One', 'over: Two']);
    terminals.push({ ...terminal({ session: null }), id: 't9' });
    last.t9 = { sessionId: 's1', is: 'comes' };
    c.pending.move(T, 't9');
    expect([c.shown(), c.pending.of('t9').map((m) => `${m.is}: ${m.text}`), saved]).toEqual([[], ['stopped: One', 'waking: Two'], { [T]: [], t9: ['One', 'Two'] }]);
    // Another session there isn't it.
    delete last.t9;
    terminals[1] = { ...terminal({ session: 's2' }), id: 't9' };
    c.pending.terminals(terminals);
    expect(c.pending.of('t9').map((m) => m.is)).toEqual(['stopped', 'stopped']);
  });

  it('one that Claude Code leaves with is done once its bridge is gone: nothing else tells of it', async () => {
    for (const late of [0, 6000]) {
      const c = chat(), ends = () => { c.at.last = { sessionId: 's1', is: 'over' }; c.is(terminal({ session: null })); };
      c.its.commands = { whole: true, all: [{ name: 'exit', about: '' }] };
      c.claude.before('enter', () => { c.cut(); if (late === 0) ends(); });
      const said = c.say('/quit', COMMAND);
      // It may take its time to go.
      await pass(late + 100);
      const was = c.shown();
      ends();
      expect([late, was, c.shown()]).toEqual([late, [], []]);
      expect((await settled(said)) !== 'nothing yet').toBe(true);
    }
    // Any other that was typed as it went is the person's, and so is one to leave with that never went in.
    const c = chat();
    c.its.commands = { whole: true, all: [{ name: 'exit', about: '' }] };
    c.claude.works('Slow');
    await settled(c.say('/exit', COMMAND), 300);
    c.claude.before('enter', () => { c.cut(); });
    const said = c.say('One');
    c.is(terminal({ session: null }));
    await settled(said, 9000);
    expect(c.shown().map((x) => x.replace(/.*: /, ''))).toEqual(['/exit', 'One']);
  });

  it('what had gone in where that Claude was, or was in its line, goes there too, and isn’t given to the next one: it is the person’s, but for what is read to be in the conversation', async () => {
    const c = chat(), at = Date.now();
    await settled(c.say('One'), 100);
    await settled(c.say('Two'), 100);
    c.claude.works('Slow');
    await settled(c.say('Three', { images: [PICTURE] }), 300);
    c.cut();
    c.at.last = { sessionId: 's1', is: 'over' };
    c.is(terminal({ session: null }));
    await settled(c.say('Four'), 100);
    const was = c.shown(), its = () => c.pending.of('t9').map((m) => `${m.is}${m.not ? ` (${m.not})` : ''}: ${m.text}`);
    c.at.last = { sessionId: 's1', is: 'comes' };
    c.pending.move(T, 't9');
    expect([was, c.shown(), its()]).toEqual([['going: One', 'going: Two', 'step: Three', 'over: Four'], [], ['stopped (unsure): One', 'stopped (unsure): Two', 'stopped: Three', 'waking: Four']]);
    c.pending.read('t9', [turn('One', { at: at + 50 })], [], 'afresh');
    expect([its(), c.pending.of('t9').find((m) => m.text === 'Three')!.images]).toEqual([['stopped (unsure): Two', 'stopped: Three', 'waking: Four'], [PICTURE]]);
  });

  it('nor is one lost that is being typed as it goes there', async () => {
    const c = chat();
    let there = (): void => {};
    c.claude.before('enter', () => new Promise<void>((r) => { there = r; }));
    const said = c.say('One');
    await pass(100);
    expect(c.shown()).toEqual(['going: One']);
    c.cut();
    c.at.last = { sessionId: 's1', is: 'over' };
    c.is(terminal({ session: null }));
    c.pending.move(T, 't9');
    there();
    await settled(said, 9000);
    await pass(9000);
    expect([c.shown(), c.pending.of('t9').map((m) => m.text)]).toEqual([[], ['One']]);
  });

  it('and what was in Claude Code’s line never went in', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One', { images: [PICTURE] }), 300);
    c.cut();
    c.is(terminal({ session: null }));
    // Another may be there in a moment, with the same line.
    await pass(1000);
    expect(c.shown()).toEqual(['step: One']);
    await pass(5000);
    expect([c.shown(), c.pending.of(T)[0]!.images]).toEqual([['stopped: One'], [PICTURE]]);
  });

  it('or as soon as another Claude Code is there, whatever conversation it has', async () => {
    for (const session of ['s1', 's2']) for (const has of [true, false]) for (const read of [true, false]) {
      const what = `${session}, ${has ? 'a' : 'no'} bridge, ${read ? 'read' : 'not read'}`, c = chat(), rows = [row(1, 'From the terminal'), row(2, '[Image #1] One')];
      c.claude.works('Slow');
      await settled(c.say('One', { images: [PICTURE] }), 300);
      if (read) c.pending.read(T, [], rows);
      // It ended with them in its line.
      c.cut();
      c.is(terminal({ session: null }));
      await pass(700);
      expect([what, c.shown().at(-1)]).toEqual([what, 'step: One']);
      c.is(terminal({ session }));
      await pass(20);
      // Its bridge says whose it is. Without one that is known a little later: it may be the same one's, cut for a moment.
      if (has) c.back();
      await pass(has ? 10 : 4900);
      expect([what, c.shown().at(-1)]).toEqual([what, has ? 'stopped: One' : 'step: One']);
      await pass(600);
      expect([what, c.shown(), c.pending.of(T).at(-1)!.images]).toEqual([what, ['stopped: One'], [PICTURE]]);
      // Its transcript, gone on with, says that they are there still; and then that they never went in.
      if (session === 's1') for (const gone of [undefined, 'never'] as const) {
        c.pending.read(T, [], rows.map((q) => ({ ...q, ...(gone ? { gone } : {}) })));
        expect([what, gone, c.shown()]).toEqual([what, gone, ['stopped: One']]);
      }
      await pass(60_000);
      expect([what, c.shown(), c.claude.went]).toEqual([what, ['stopped: One'], []]);
      c.pending.send(T);
      await pass(1000);
      expect([what, has ? c.claude.went : c.unseen.say.mock.calls.map(([, m]) => m.text)]).toEqual([what, [has ? expect.stringMatching(/\] One$/) : 'One']]);
    }
    // One conversation takes the place of the other in one list of the terminals.
    const c = chat();
    await pass(6000);
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    c.cut();
    c.is(terminal({ session: 's2' }));
    await pass(2000);
    // What a person asks there is theirs, though the words be the same.
    const theirs = turn('One');
    await pass(2900);
    expect(c.shown()).toEqual(['step: One']);
    await pass(600);
    c.pending.read(T, [theirs], [], 'afresh');
    expect(c.shown()).toEqual(['stopped: One']);
  });

  it('which is found once: what goes to the one there now, with no bridge, went in, and what is in its line is there', async () => {
    const c = chat(), still = async (is: string[]) => { for (const ms of [0, 500, 5000]) { await pass(ms); c.pending.heard(T); expect([ms, c.shown()]).toEqual([ms, is]); } };
    await pass(6000);
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    c.cut('old');
    c.is(terminal({ session: null }));
    await pass(500);
    c.is(terminal());
    await pass(6000);
    await still(['stopped: One']);
    await settled(c.say('Two'), 300);
    expect(c.shown()).toEqual(['going: Two', 'stopped: One']);
    c.is(terminal({ state: 'running' }));
    c.pending.read(T, [turn('Two')], [row(1, 'From the terminal')]);
    await still(['step: From the terminal', 'stopped: One']);
    expect(c.kept.at(-1)!.map((k) => k.m.text)).toEqual(['One']);
    // That one ends in its turn.
    c.is(terminal({ session: null }));
    await pass(6000);
    await still(['stopped: One']);
  });

  it('or its bridge says that it is another one’s, though nobody saw it begin', async () => {
    for (const cut of [true, false]) {
      const c = chat();
      c.claude.works('Slow');
      await settled(c.say('One'), 300);
      await settled(c.say('/effort high', COMMAND), 100);
      if (cut) c.cut();
      await pass(500);
      const theirs = turn('One');
      await pass(500);
      const { changes } = c.at;
      c.pending.bridge(T, {});
      expect([cut, c.shown(), c.at.changes - changes]).toEqual([cut, ['going: /effort high', 'stopped: One'], 1]);
      // Asked of the new one before its bridge was there.
      if (cut) c.pending.read(T, [theirs]);
      await pass(3000);
      expect([cut, c.shown()]).toEqual([cut, ['stopped: One']]);
    }
  });

  it('but stays there where the same one goes on: its bridge back, or never cut', async () => {
    const c = chat();
    await pass(6000);
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    c.cut();
    await pass(4000);
    c.again();
    c.said({ t: 'state', status: 'busy' });
    await pass(1000);
    expect(c.shown()).toEqual(['step: One']);
    // A /clear in the terminal, or a /resume: what was behind it goes in the other conversation.
    c.is(terminal({ session: null }));
    await pass(20);
    c.is(terminal({ session: 's2' }));
    await pass(60_000);
    expect(c.shown()).toEqual(['step: One']);
    c.pending.read(T, [turn('One')]);
    expect(c.shown()).toEqual([]);
    // With its bridge cut just then, that says so a moment later.
    const d = chat();
    d.claude.works('Slow');
    await settled(d.say('One'), 300);
    d.cut();
    d.is(terminal({ session: null }));
    await pass(20);
    d.is(terminal({ session: 's2' }));
    await pass(2000);
    d.again();
    d.claude.works('Slow');
    await pass(60_000);
    expect(d.shown()).toEqual(['step: One']);
  });

  it('what went in before it ended is in the conversation, whenever that is read', async () => {
    const c = chat();
    c.claude.works('Slow');
    for (const text of ['One', 'Two']) await settled(c.say(text), 300);
    // Nobody looks as the first goes in, and Claude Code ends.
    const its = turn('One');
    await pass(100);
    c.cut();
    c.is(terminal({ session: null }));
    await pass(6000);
    expect(c.shown()).toEqual(['stopped: One', 'stopped: Two']);
    // An Atelier that was started since knows as much.
    for (const x of [chat({ kept: () => c.kept.at(-1)! }), c]) {
      x.pending.read(T, [its]);
      expect(x.shown()).toEqual(['stopped: Two']);
      // The same words, written after that, are others.
      x.pending.read(T, [turn('Two')]);
      expect(x.shown()).toEqual(['stopped: Two']);
    }
    c.is(terminal());
    c.back();
    c.pending.send(T);
    await pass(500);
    expect(c.claude.went).toEqual(['Two']);
    c.pending.read(T, [turn('Two')]);
    expect(c.shown()).toEqual([]);
  });

  it('nor is one lost that a hook was looking at as Claude Code ended', async () => {
    const c = chat();
    await pass(100);
    await settled(c.say('One'), 100);
    await settled(c.say('/effort high', COMMAND), 100);
    c.cut();
    await pass(3000);
    expect(c.shown()).toEqual(['going: One']);
    c.is(terminal({ session: null }));
    await pass(6000);
    expect(c.shown()).toEqual(['stopped (unsure): One']);
    c.pending.read(T, [turn('One', { at: START + 150 })]);
    expect(c.shown()).toEqual([]);
    // Another conversation in its place says no more of it.
    const d = chat();
    await settled(d.say('One'), 100);
    d.cut();
    d.is(terminal({ session: null }));
    await pass(500);
    d.is(terminal({ session: 's2' }));
    d.back();
    await pass(10);
    expect(d.shown()).toEqual(['stopped (unsure): One']);
    // With its bridge alone cut, it went in like any other.
    const e = chat();
    await settled(e.say('One'), 100);
    e.cut();
    await pass(4000);
    expect(e.shown()).toEqual(['going: One']);
    await pass(2000);
    expect(e.shown()).toEqual([]);
  });

  it('after a /clear among them they are in line as long as those before them take', async () => {
    const c = chat();
    c.claude.works('Slow');
    for (const text of ['One', 'Two']) await settled(c.say(text), 300);
    await pass(60_000);
    // Somebody's goes in, and the first of them: the new transcript doesn't tell what was in line before it began.
    c.is(terminal({ session: null }));
    await pass(20);
    c.is(terminal({ session: 's2' }));
    c.claude.works('One');
    c.pending.read(T, [turn('One')], [], 'afresh');
    expect(c.shown()).toEqual(['step: Two']);
    await pass(60_000);
    c.pending.read(T, [note({ t: 'command', name: '/usage', args: '', out: null, failed: false })], [row(1, 'Three')]);
    expect(c.shown()).toEqual(['step: Three', 'step: Two']);
    c.pending.read(T, [turn('Two')]);
    expect(c.shown()).toEqual(['step: Three']);
    // Read afresh much later, it isn't told either: it went in long ago.
    const d = chat();
    d.claude.works('Slow');
    await settled(d.say('One'), 300);
    d.is(terminal({ session: 's2' }));
    d.pending.read(T, [], [], 'afresh');
    await pass(60_000);
    d.pending.read(T, [], [], 'afresh');
    d.pending.read(T, [turn('Another')]);
    expect(d.shown()).toEqual([]);
    // Where rows were in the transcript of before says nothing of the new one's.
    const e = chat();
    e.claude.works('Slow');
    for (const text of ['One', 'Two']) await settled(e.say(text), 300);
    e.pending.read(T, [], [row(1, 'One'), row(2, 'Two')]);
    expect(await settled(e.pending.takeBack(T, e.key('One')), 3000)).toMatchObject({ ok: true });
    e.is(terminal({ session: 's2' }));
    await pass(100);
    e.claude.line.push('In the terminal');
    e.pending.read(T, [], [row(1, 'In the terminal')], 'afresh');
    expect(e.shown()).toEqual(['step: In the terminal', 'step: Two']);
    // Nor does one that wasn't read yet keep any of them from being known.
    const f = chat();
    f.claude.works('Slow');
    await settled(f.say('One'), 300);
    f.pending.read(T, [], [row(1, 'One')]);
    const keys = f.keys();
    f.is(terminal({ session: 's2' }));
    expect(await settled(f.pending.stop(T, 'stop'), 3000)).toEqual({ ok: true });
    expect([f.shown(), f.keys()]).toEqual([['stopped: One'], keys]);
  });

  it('may have gone in as the conversation before ended: the last that is read of that says so, and nothing of the one there now', async () => {
    const c = chat();
    c.claude.works('Slow');
    for (const text of ['One', 'Two', 'Three']) await settled(c.say(text), 300);
    c.pending.read(T, [turn('Slow')], [row(1, 'One'), row(2, 'Two'), row(3, 'Three')]);
    const its = turn('One');
    await pass(60_000);
    // Somebody's /resume was before them, and Claude at a step: they went in with that one, but the last.
    c.is(terminal({ session: 's2' }));
    expect(c.shown()).toEqual(['step: One', 'step: Two', 'step: Three']);
    expect(c.pending.read(T, [its], [row(1, 'One', 'in'), row(2, 'Two', 'in'), row(3, 'Three')], 'before')).toMatchObject([{ text: 'Two', is: 'going' }, { text: 'Three', is: 'step' }]);
    // The first page of the new one, whenever it is written, doesn't tell of what is there from before it.
    await pass(40_000);
    c.pending.read(T, [], [], 'afresh');
    expect(c.shown()).toEqual(['going: Two', 'step: Three']);
    c.rests();
    await pass(3000);
    expect(c.shown()).toEqual(['step: Three']);
    // What is asked first in the one there now isn't what was last in the other, the chat's or the terminal's, though it read
    // the same: something else was pasted, that nobody knows.
    const { shown, text, pasted: marks } = about('See ', '');
    for (const theirs of [false, true]) {
      const d = chat();
      d.claude.works('Slow');
      if (!theirs) await settled(d.say(text, { pasted: marks }), 300);
      d.is(terminal({ session: 's2' }));
      d.pending.read(T, [{ ...turn(''), turn: { id: 'its', at: Date.now(), prompt: { text, pasted: marks, command: null, images: [] }, end: null } }], null, 'before');
      expect([theirs, d.shown()]).toEqual([theirs, []]);
      d.claude.line.splice(0);
      d.rests();
      d.claude.works(shown, 0);
      expect([theirs, await settled(d.pending.stop(T, 'stop'), 1500), d.shown()]).toEqual([theirs, { ok: true, stays: true }, []]);
    }
  });

  it('went in long ago where Claude rested since, though nobody was there to read it', async () => {
    for (const [ms, before] of [[40_000, false], [20_000, false], [40_000, true]] as const) for (const how of ['another conversation', 'another Claude Code', 'the same conversation in another', 'none'] as const) {
      const c = chat(), its = [ms, before, how], went = ms > 30_000 && !before;
      if (!before) { c.claude.works('Slow'); await settled(c.say('One'), 300); }
      await pass(1000);
      c.rests();
      await pass(ms);
      c.claude.works('Something else');
      if (before) await settled(c.say('One'), 300);
      await pass(1000);
      if (how !== 'another conversation') { c.cut(); c.is(terminal({ session: null })); await pass(how === 'none' ? 6000 : 20); }
      if (how !== 'none') c.is(terminal({ session: how.startsWith('another') ? 's2' : 's1' }));
      if (how.endsWith('another') || how === 'another Claude Code') c.back();
      await pass(10);
      expect([...its, c.shown()]).toEqual([...its, went ? [] : [how === 'another conversation' ? 'step: One' : 'stopped: One']]);
    }
  });

  it('doesn’t go to another conversation', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    await settled(c.say('Two'), 300);
    c.cut();
    c.is(terminal({ session: 's2' }));
    c.back();
    await pass(1000);
    expect([c.shown(), c.claude.went]).toEqual([['stopped: /compact', 'stopped: Two'], []]);
    // Sent there by the person, it goes there.
    c.pending.send(T);
    await pass(1000);
    expect(c.claude.went).toEqual(['/compact', 'Two']);
  });

  it('nor does one that was being typed as the other one came', async () => {
    const c = chat();
    c.cut();
    await pass(6000);
    let answer!: (r: { ok: false; why: 'working' }) => void;
    c.unseen.say.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const said = c.say('One');
    await pass(10);
    c.is(terminal({ session: 's2' }));
    answer({ ok: false, why: 'working' });
    expect(await settled(said, 100)).toEqual({ ok: true, waits: 'stopped' });
    await pass(60_000);
    expect([c.unseen.say.mock.calls.length, c.shown()]).toEqual([1, ['stopped: One']]);
  });

  it('and what is known of the one before isn’t of that one', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    void c.say('/effort high', COMMAND);
    await pass(300);
    c.pending.read(T, [turn('Slow')], [row(1, 'In the terminal'), row(2, 'One')]);
    expect(c.shown()).toEqual(['going: /effort high', 'step: In the terminal', 'step: One']);
    // Somebody's /clear was in line before them: they go in there. What went in already is in the one before.
    c.is(terminal({ session: 's2' }));
    expect(c.shown()).toEqual(['step: One']);
    c.pending.read(T, [turn('One')], [], 'afresh');
    expect(c.shown()).toEqual([]);
    c.claude.line.splice(0);
    c.claude.key(ESC);
    await pass(1000);
    // It began by itself, and nobody read with what.
    c.claude.works('A notice', 0);
    expect(await settled(c.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: c.key('A notice') });
  });

  it('but to the one that its own /clear began', async () => {
    const c = chat();
    c.claude.works('Slow');
    void c.say('/clear', COMMAND);
    void c.say('A new task');
    await pass(300);
    c.claude.before('enter', () => { setTimeout(() => { c.is(terminal({ session: null })); setTimeout(() => c.is(terminal({ session: 's2' })), 100); }, 5); });
    c.rests();
    await pass(2000);
    expect(c.claude.went).toEqual(['/clear', 'A new task']);
  });

  it('once that one is there', async () => {
    const c = chat();
    await pass(100);
    expect(await settled(c.say('/clear', COMMAND), 200)).toEqual(WENT);
    expect(await settled(c.say('A new task'), 1000)).toEqual({ ok: true, waits: 'waking' });
    expect(c.claude.went).toEqual(['/clear']);
    c.is(terminal({ session: 's2' }));
    await pass(100);
    expect(c.claude.went).toEqual(['/clear', 'A new task']);
    // It cleared nothing: the session goes on.
    const d = chat();
    await pass(100);
    await settled(d.say('/clear', COMMAND), 200);
    void d.say('A new task');
    await pass(4500);
    expect(d.claude.went).toEqual(['/clear']);
    await pass(1500);
    expect(d.claude.went).toEqual(['/clear', 'A new task']);
    // It didn't go in.
    const e = chat();
    await pass(100);
    e.claude.instead('expect', () => ({ why: 'changed', text: 'x' }));
    await settled(e.say('/clear', COMMAND), 500);
    expect(await settled(e.say('A new task'), 200)).toEqual(WENT);
  });

  it('to that one only, and not much later', async () => {
    const c = chat();
    await pass(100);
    await settled(c.say('/clear', COMMAND), 200);
    c.is(terminal({ session: 's2' }));
    c.claude.works('Slow');
    void c.say('ls', SHELL);
    await pass(300);
    expect(c.shown()).toEqual(['working: ls']);
    // Somebody began another one there.
    c.is(terminal({ session: 's3' }));
    expect(c.shown()).toEqual(['stopped: ls']);
    // Nothing came of it.
    const d = chat();
    await pass(100);
    await settled(d.say('/clear', COMMAND), 200);
    d.claude.works('Slow');
    void d.say('ls', SHELL);
    await pass(31_000);
    d.is(terminal({ session: 's3' }));
    expect(d.shown()).toEqual(['stopped: ls']);
  });

  it('is nowhere any more once its terminal is closed', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    const got = c.claude.got.length;
    c.is(undefined);
    expect([c.shown(), c.kept.at(-1)]).toEqual([[], []]);
    c.claude.is('idle');
    await pass(5000);
    expect(c.claude.got.length).toBe(got);
  });
});

describe('a message that didn’t go in', () => {
  it('is there with the reason, whole, until it is taken back or sent again', async () => {
    const c = chat();
    c.claude.instead('expect', () => ({ why: 'changed', text: 'x' }));
    expect(await settled(c.say('One', { images: [PICTURE] }), 1000)).toEqual({ ok: false, why: 'changed', key: c.key('One') });
    expect(c.shown()).toEqual(['stopped (changed): One']);
    expect(c.kept.at(-1)).toEqual([{ key: c.key('One'), m: { text: 'One', as: 'words', images: [PICTURE] }, not: 'changed', since: START }]);
    // What is written after it doesn't wait for it.
    await settled(c.say('Two'), 1000);
    expect(c.claude.went).toEqual(['Two']);
    // Sent with all the others only when it is meant.
    c.pending.send(T);
    await pass(1000);
    expect(c.claude.went).toEqual(['Two']);
    expect(await settled(c.pending.takeBack(T, c.key('One')), 10)).toEqual({ ok: true, message: { text: 'One', as: 'words', images: [PICTURE] } });
    expect(c.shown()).toEqual(['going: Two']);
  });

  it('is never tried again by itself, only when somebody says so', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    c.claude.instead('expect', () => ({ why: 'changed', text: 'x' }));
    void c.say('Two');
    c.rests();
    await pass(500);
    expect([c.claude.went, c.shown()]).toEqual([['Two'], ['going: Two', 'stopped (changed): /compact']]);
    await pass(60_000);
    expect(c.claude.went).toEqual(['Two']);
    c.claude.instead('expect', () => ({ why: 'changed', text: 'x' }));
    await settled(c.say('Three'), 300);
    c.pending.send(T, c.key('/compact'));
    expect(c.shown()).toEqual(['going: /compact', 'stopped (changed): Three']);
    await pass(1000);
    expect(c.claude.went).toEqual(['Two', '/compact']);
  });

  it('and nobody knows whether it did, is gone when the conversation has it all the same, or its line', async () => {
    const c = chat();
    c.claude.instead('enter', () => { c.claude.text = ''; });
    expect(await settled(c.say('One'), 5000)).toMatchObject({ ok: false, why: 'unsure' });
    expect(c.shown()).toEqual(['stopped (unsure): One']);
    c.pending.read(T, [turn('One', { at: START + 100 })]);
    expect(c.shown()).toEqual([]);
    c.claude.works('Slow');
    c.claude.instead('enter', () => { c.claude.text = ''; });
    expect(await settled(c.say('Two'), 5000)).toMatchObject({ ok: false, why: 'unsure' });
    c.pending.read(T, [], [row(1, 'Two')]);
    expect(c.shown()).toEqual(['step: Two']);
  });

  it('nor is it any prompt from before it was typed, with the same words', async () => {
    const c = chat();
    c.claude.instead('enter', () => { c.claude.text = ''; });
    await pass(1000);
    await settled(c.say('Go on'), 4000);
    expect(c.shown()).toEqual(['stopped (unsure): Go on']);
    // Neither here nor in an Atelier that is started again; one of an earlier Atelier's, that didn't say when, is from before it.
    const [its] = c.kept.at(-1)!, { since, ...old } = its!;
    expect(since).toBe(START + 1000);
    for (const [x, at] of [[c, START + 500], [chat({ kept: () => [its!] }), START + 500], [chat({ kept: () => [old] }), Date.now() - 1000]] as const) {
      x.pending.read(T, [turn('Go on', { at })]);
      expect(x.shown()).toEqual(['stopped (unsure): Go on']);
      x.pending.read(T, [turn('Go on')]);
      expect(x.shown()).toEqual([]);
    }
  });

  it('or by then the conversation has it, or its line', async () => {
    const c = chat();
    c.claude.instead('enter', () => { c.claude.text = ''; setTimeout(() => c.pending.read(T, [turn('One')]), 500); });
    expect(await settled(c.say('One'), 5000)).toEqual(WENT);
    expect(c.shown()).toEqual([]);
    c.claude.works('Slow');
    c.claude.instead('enter', () => { c.claude.text = ''; setTimeout(() => c.pending.read(T, [], [row(1, 'Two')]), 500); });
    expect(await settled(c.say('Two'), 5000)).toEqual({ ok: true, waits: 'step' });
    expect(c.shown()).toEqual(['step: Two']);
  });

  it('nor does anybody know where the typing broke off: it is there, and the next one goes', async () => {
    const c = chat();
    c.cut();
    await pass(6000);
    c.unseen.say.mockRejectedValueOnce(new Error('atelierd is gone'));
    const [one, two] = await Promise.all([settled(c.say('One'), 100), settled(c.say('Two'), 100)]);
    expect([one, two, c.shown()]).toMatchObject([{ ok: false, why: 'unsure' }, WENT, ['going: Two', 'stopped (unsure): One']]);
  });

  it('a draft that couldn’t be put back in the terminal is there as well', async () => {
    const c = chat();
    c.claude.text = 'My own draft';
    c.claude.before('expect', () => { for (let i = 0; i < 3; i++) c.claude.instead('fill', () => ({ why: 'unanswered' })); });
    await settled(c.say('One'), 5000);
    expect(c.pending.of(T).filter((m) => m.box)).toMatchObject([{ is: 'stopped', text: 'My own draft', as: 'words', box: true }]);
    expect(c.kept.at(-1)).toMatchObject([{ m: { text: 'My own draft' }, box: true }]);
    // It isn't one that was sent.
    c.pending.send(T);
    expect(c.shown()).toContain('stopped: My own draft');
  });

  it('and one that was put aside as Atelier quit, that nobody will put back', async () => {
    for (const does of ['a message', 'a mode'] as const) {
      const c = chat();
      c.claude.text = 'My own draft';
      if (does === 'a message') c.claude.before('expect', () => c.pending.clear(true)); else c.claude.before('mode', () => c.pending.clear(true));
      void (does === 'a message' ? c.say('One') : c.pending.mode(T, 'plan'));
      await pass(2000);
      expect(c.kept.at(-1)!.filter((k) => k.box), does).toMatchObject([{ m: { text: 'My own draft', as: 'words', images: [] } }]);
    }
    // There, it is there: before it is put aside, and once it is back. And the chat turned off puts it back all the same.
    const c = chat();
    c.claude.text = 'My own draft';
    c.claude.before('read', () => c.pending.clear(true));
    void c.say('One');
    await pass(2000);
    expect(c.kept.at(-1)!.filter((k) => k.box)).toEqual([]);
    const d = chat();
    d.claude.text = 'My own draft';
    await settled(d.say('One'), 1000);
    d.pending.clear(true);
    expect([d.claude.text, d.kept.flat().filter((k) => k.box)]).toEqual(['My own draft', []]);
    const e = chat();
    e.claude.text = 'My own draft';
    e.claude.before('expect', () => e.pending.clear());
    void e.say('One');
    await pass(2000);
    expect([e.claude.text, e.kept.flat().filter((k) => k.box)]).toEqual(['My own draft', []]);
  });

  it('nor is anything lost that was under way as the chat was turned off, and its bridge went: it is there once that is on again', async () => {
    const draft = expect.objectContaining({ m: { text: 'My own draft', as: 'words', images: [] }, box: true });
    for (const [does, first, ...also] of [['a message', 'expect', expect.objectContaining({ m: { text: 'One', as: 'words', images: [] }, not: 'unsure' })], ['a mode', 'mode'], ['its end', 'expect']] as const) {
      const c = chat(), off = () => { c.pending.clear(); c.cut(); };
      await pass(100);
      c.claude.text = 'My own draft';
      c.claude.before(first, off);
      void (does === 'a message' ? c.say('One') : does === 'a mode' ? c.pending.mode(T, 'plan') : c.pending.leave(T));
      await pass(6000);
      expect([does, c.claude.text.includes('My own'), c.kept.at(-1)]).toEqual([does, false, [...also, draft]]);
      expect(chat({ kept: () => c.kept.at(-1)! }).shown(), does).toContain('stopped: My own draft');
    }
    // Nor what a stop had out of Claude Code's line by then.
    const c = chat();
    c.claude.works('Slow');
    for (const text of ['One', 'Two']) await settled(c.say(text), 300);
    c.claude.text = 'My own draft';
    c.claude.instead('fill', () => { c.pending.clear(); c.cut(); });
    void c.pending.stop(T, 'stop');
    await pass(3000);
    expect([c.claude.went, c.claude.line, c.kept.at(-1)!.map((k) => k.m.text).sort()]).toEqual([[], [], ['My own draft', 'One', 'Two']]);
    // Its terminal closed since, there is nothing to keep it for.
    const d = chat();
    d.claude.text = 'My own draft';
    d.claude.before('expect', () => { d.is(undefined); d.cut(); });
    void d.say('One');
    await pass(2000);
    expect(d.kept.at(-1) ?? []).toEqual([]);
  });
});

describe('Claude stopped with messages in line', () => {
  it('all of them are the person’s, as they were written, wherever they waited', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One', { images: [PICTURE] }), 300);
    c.claude.line.push('In the terminal');
    c.pending.read(T, [], [row(1, '[Image #1] One'), row(2, 'In the terminal')]);
    await settled(c.say('/compact', COMMAND), 300);
    const keys = c.keys(), all = ['stopped: One', 'stopped: In the terminal', 'stopped: /compact'];
    expect(await settled(c.pending.stop(T, 'stop'), 2000)).toEqual({ ok: true });
    expect([c.shown(), c.keys(), c.claude.went, c.claude.line, c.claude.text]).toEqual([all, keys, [], [], '']);
    expect(c.pending.of(T)[0]!.images).toEqual([PICTURE]);
    // What the transcript says of it comes later.
    c.pending.read(T, [], [row(2, 'In the terminal', 'back'), row(1, '[Image #1] One', 'back')]);
    expect(c.shown()).toEqual(all);
    await pass(10_000);
    expect(c.claude.went).toEqual([]);
    // A new one goes at once, before them.
    await settled(c.say('Two'), 300);
    expect(c.claude.went).toEqual(['Two']);
    c.pending.send(T);
    await pass(3000);
    expect(c.claude.went).toEqual(['Two', '[Image #2] One', 'In the terminal', '/compact']);
  });

  it('a command somebody wrote in the terminal is known by its words then', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.line.push('/context');
    c.pending.read(T, [], [row(1, null)]);
    expect(c.pending.of(T)).toEqual([{ key: '1', text: null, as: 'command', images: [], is: 'step' }]);
    await settled(c.pending.stop(T, 'stop'), 2000);
    expect(c.pending.of(T)).toEqual([{ key: '1', text: '/context', as: 'command', images: [], is: 'stopped' }]);
  });

  it('one that nobody typed in the terminal is what an agent or another session says: not theirs to send, or to take back', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.at.typed = Date.now() - 60_000;
    const one = row(1, null);
    expect(c.pending.read(T, [], [one])).toBeNull();
    // What is typed there since has nothing to do with it; a command is there right after its Enter.
    c.at.typed = Date.now();
    await pass(300);
    const two = row(2, 'Two'), three = row(3, null);
    c.pending.read(T, [], [one, two, three]);
    expect(c.pending.of(T).map((m) => m.key)).toEqual(['2', '3']);
    c.pending.read(T, [], [{ ...one, gone: 'in' }, { ...two, gone: 'in' }, three]);
    expect(c.pending.of(T).map((m) => m.key)).toEqual(['3']);
  });

  it('what is read meanwhile of the rows that leave changes nothing on the way', async () => {
    const c = chat(), seen = new Set<string>();
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    c.pending.read(T, [], [row(1, 'One')]);
    const done = c.pending.stop(T, 'stop');
    let told = false;
    for (let i = 0; i < 400; i++) {
      seen.add(c.shown().join());
      if (!told && c.claude.line.length === 0) { told = true; expect(c.pending.read(T, [], [row(1, 'One', 'back')])).toBeNull(); }
      await pass(5);
    }
    expect([await done, [...seen]]).toEqual([{ ok: true }, ['step: One', 'stopped: One']]);
  });

  it('and what Claude had said nothing to is there again, before them, and named', async () => {
    const c = chat();
    await settled(c.say('What is this?', { images: [PICTURE] }), 300);
    c.claude.works('[Image #1] What is this?', 0);
    c.pending.read(T, [turn('[Image #1] What is this?')]);
    expect(c.shown()).toEqual([]);
    await settled(c.say('/compact', COMMAND), 300);
    expect(await settled(c.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: c.key('What is this?') });
    expect(c.pending.of(T)).toMatchObject([{ is: 'stopped', text: 'What is this?', images: [PICTURE] }, { is: 'stopped', text: '/compact' }]);
    // Of one from the terminal there is what was read, also when nothing had been written here.
    const d = chat(), long = 'word '.repeat(4000).trim(), before = turn('Before');
    d.claude.works(long, 0);
    d.pending.read(T, [before, turn(long, { at: Date.now() + 1 })]);
    d.pending.read(T, [before]);
    expect(await settled(d.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: d.key(long) });
    // It is that one, whatever the chat sent before it.
    const e = chat();
    await settled(e.say('One'), 300);
    e.claude.works('One');
    e.pending.read(T, [turn('One')]);
    e.rests();
    await pass(1000);
    e.claude.works(long, 0);
    e.pending.read(T, [turn(long)]);
    await settled(e.pending.stop(T, 'stop'), 1500);
    expect(e.shown()).toEqual([`stopped: ${long}`]);
    // Nor is the last that was read, when the chat has sent one since.
    const f = chat();
    f.pending.read(T, [turn('One')]);
    await pass(1000);
    await settled(f.say('What is this?', { images: [PICTURE] }), 300);
    f.claude.works('[Image #1] What is this?', 0);
    expect(await settled(f.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: f.key('What is this?') });
    expect(f.pending.of(T)).toMatchObject([{ is: 'stopped', images: [PICTURE] }]);
  });

  it('which turn that was is known after a restart too: nothing else says that it was taken back', async () => {
    const c = chat();
    const stopped = async (text: string, line: string) => {
      c.claude.works(text, 0);
      c.said({ t: 'turn', id: c.lives.of(T).turn!.id, line });
      c.pending.read(T, [turn(text, { id: line })]);
      expect(await settled(c.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: c.key(text) });
      return c.kept.at(-1)!;
    };
    expect(c.pending.undone(T)).toBeNull();
    const kept = await stopped('One', 'p1'), after = chat({ kept: () => kept }), { key } = kept[0]!;
    expect([kept, after.pending.undone(T), after.shown()]).toMatchObject([[{ m: { text: 'One' }, undone: 'p1' }], 'p1', ['stopped: One']]);
    // Also once the person has it again.
    expect(await settled(after.pending.takeBack(T, key), 10)).toMatchObject({ ok: true });
    expect(after.pending.undone(T)).toBe('p1');
    // Only the last of them can read so.
    const both = await stopped('Two', 'p2');
    expect([both.map((k) => [k.m.text, k.undone]), chat({ kept: () => both }).pending.undone(T)]).toEqual([[['One', undefined], ['Two', 'p2']], 'p2']);
  });

  it('with what was pasted in it', async () => {
    const one = about('See:', 'so?'), its = { text: one.text, pasted: one.pasted }, two = about('Look: ', ' and tell me'), prompt = (text: string, spans?: Queued['pasted']) => { const t = turn(text); return { ...t, turn: { ...t.turn, prompt: { ...t.turn.prompt!, ...(spans ? { pasted: spans } : {}) } } }; };
    for (const [read, shown] of [[() => prompt(`See:${LOG}\nso?`, one.pasted), one.shown], [() => prompt(one.text), one.text], [null, one.shown]] as const) {
      const c = chat();
      await settled(c.say(one.text, { pasted: one.pasted }), 300);
      c.claude.works(shown, 0);
      if (read) c.pending.read(T, [read()]);
      expect(await settled(c.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: c.key(one.text) });
      expect([c.pending.of(T), c.claude.text]).toMatchObject([[{ is: 'stopped', ...its }], '']);
    }
    // And one from the terminal.
    const d = chat();
    d.claude.works(two.shown, 0);
    d.pending.read(T, [prompt(two.text, two.pasted)]);
    expect(await settled(d.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: d.key(two.text) });
    expect(d.pending.of(T)).toMatchObject([{ is: 'stopped', text: two.text, pasted: two.pasted }]);
    expect(d.kept.at(-1)).toMatchObject([{ m: { text: two.text, pasted: two.pasted } }]);
  });

  it('one that was in line until then comes back with its pictures too', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('What is this?', { images: [PICTURE] }), 300);
    // Nobody read the line all this time: only the turn that it became.
    c.claude.line.splice(0);
    c.rests();
    c.claude.works('[Image #1] What is this?', 0);
    c.pending.read(T, [turn('[Image #1] What is this?')]);
    expect(await settled(c.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: c.key('What is this?') });
    expect(c.pending.of(T)[0]!.images).toEqual([PICTURE]);
  });

  it('what is written meanwhile goes after it, and what is read meanwhile counts', async () => {
    const d = chat();
    d.claude.works('Slow');
    void d.pending.stop(T, 'stop');
    expect(await settled(d.say('One'), 450)).toEqual(WENT);
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    const done = c.pending.stop(T, 'stop');
    const said = c.say('Two');
    await pass(100);
    c.pending.read(T, [], [row(1, 'One', 'back'), row(2, 'In the terminal')]);
    await pass(1500);
    expect([await done, await said, c.claude.went]).toEqual([{ ok: true }, WENT, ['Two']]);
    c.claude.works('Slow');
    expect(c.shown()).toEqual(['going: Two', 'step: In the terminal', 'stopped: One']);
  });

  it('also before anybody read that it was there; and what was written with it doesn’t go in its place', async () => {
    const c = chat();
    await settled(c.say('What is this?', { images: [PICTURE] }), 300);
    // A hook looks at it: it is long in coming back.
    c.claude.runs('[Image #1] What is this?', 300);
    await pass(1);
    const last = [c.say('Two'), c.say('Three')];
    expect(await settled(c.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, key: c.key('What is this?') });
    // One was on its way already, and may have been in line for a moment; the other one's turn hadn't come.
    const [two, three] = await Promise.all(last);
    expect([c.shown(), c.pending.of(T)[0]!.images, three]).toEqual([['stopped: What is this?', 'stopped: Two', 'stopped: Three'], [PICTURE], { ok: true, waits: 'stopped' }]);
    expect([{ ok: true, waits: 'step' }, { ok: true, waits: 'stopped' }]).toContainEqual(two);
    await pass(5000);
    expect([c.claude.went, c.claude.text]).toEqual([['[Image #1] What is this?'], '']);
  });

  it('one being typed just then that can’t go in is theirs with the others, whenever that is known', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.before('expect', () => c.claude.opens('permission prompt'));
    void c.say('One');
    await pass(5);
    await settled(c.pending.stop(T, 'stop'), 8000);
    await pass(10_000);
    expect([c.claude.went, c.claude.line, c.shown()]).toEqual([[], [], ['stopped: One']]);
    // It had to wait as they do, behind the one before it.
    const d = chat();
    d.claude.works('Slow');
    d.claude.before('expect', () => d.claude.opens('permission prompt'));
    void d.say('One');
    void d.say('Two');
    await pass(5);
    await settled(d.pending.stop(T, 'stop'), 8000);
    await pass(10_000);
    expect([d.claude.went, d.shown()]).toEqual([[], ['stopped: One', 'stopped: Two']]);
    // With Stop and send it goes in once it can.
    const e = chat();
    e.claude.works('Slow');
    e.claude.before('expect', () => e.claude.opens('permission prompt'));
    void e.say('One');
    await pass(5);
    await settled(e.pending.stop(T, 'send'), 8000);
    await pass(10_000);
    expect(e.claude.went).toEqual(['One']);
  });

  it('with Stop and send they go in at once, and what waited for the end of the turn after them', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    await settled(c.say('/compact', COMMAND), 300);
    expect(await settled(c.pending.stop(T, 'send'), 1500)).toEqual({ ok: true });
    expect([c.claude.went, c.shown()]).toEqual([['One'], ['step: One', 'working: /compact']]);
    c.pending.read(T, [turn('One')], [row(1, 'One', 'in')]);
    c.rests();
    await pass(1000);
    expect(c.claude.went).toEqual(['One', '/compact']);
  });

  it('that is at rest already goes on as it was', async () => {
    const c = chat();
    c.claude.opens('dialog open');
    await settled(c.say('One'), 300);
    c.claude.begins();
    c.claude.over = true;
    expect(await settled(c.pending.stop(T, 'stop'), 1000)).toEqual({ ok: false, why: 'idle' });
    expect(c.shown()).toEqual(['menu: One']);
  });

  it('what couldn’t be taken out of the line is told: it is in the terminal’s box', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.line.push('[Image #3] A picture of the terminal’s');
    c.pending.read(T, [], [row(1, '[Image #3] A picture of the terminal’s')]);
    expect(await settled(c.pending.stop(T, 'stop'), 1500)).toEqual({ ok: true, stays: true });
    expect(c.claude.text).toBe('[Image #3] A picture of the terminal’s');
  });
});

describe('something that goes wrong inside', () => {
  it('leaves the message to the person, and those behind it go on', async () => {
    const c = chat({ commands: async () => { throw new Error('no such thing'); } });
    await pass(100);
    const said = c.say('/compact', COMMAND), next = c.say('Two');
    expect(await settled(said, 100)).toEqual({ ok: false, why: 'silent', key: c.key('/compact') });
    expect(await settled(next, 200)).toEqual(WENT);
    expect([c.shown(), c.claude.went]).toEqual([['going: Two', 'stopped (silent): /compact'], ['Two']]);
    await pass(5000);
    expect(await settled(c.say('Three'), 200)).toEqual(WENT);
  });

  it('as it was being typed: nobody knows whether it went in', async () => {
    let fails = true;
    const c = chat({ changed: () => { if (fails) { fails = false; throw new Error('no such thing'); } } }), said = c.say('One');
    expect(await settled(said, 100)).toEqual({ ok: false, why: 'unsure', key: c.key('One') });
    expect(await settled(c.say('Two'), 300)).toEqual(WENT);
  });

  it('a conversation read before anything is known of its terminal is read all the same', () => {
    const c = chat({ kept: () => [{ key: 'k', m: { text: 'One', as: 'words', images: [] }, not: 'unsure', since: START - 1000 }] });
    c.pending.clear();
    c.pending.read(T, [], [row(1, 'One')]);
    expect(c.shown()).toEqual(['step: One']);
  });
});

describe('a message taken back', () => {
  it('that waited in Atelier is given at once, and the others go on', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    await settled(c.say('Two'), 300);
    const back = c.pending.takeBack(T, c.key('/compact'));
    expect(c.shown()).toEqual(['step: Two']);
    expect(await settled(back, 300)).toEqual({ ok: true, message: { text: '/compact', as: 'command', images: [] } });
    expect(c.claude.line).toEqual(['Two']);
  });

  it('before its turn came: whoever sent it is told so, and nobody waits for an answer for ever', async () => {
    const c = chat();
    void c.say('One');
    const said = [c.say('Two'), c.say('/compact', COMMAND)];
    await pass(5);
    expect(c.shown()).toEqual(['going: One', 'going: Two', 'going: /compact']);
    const [, two, compact] = c.keys();
    expect([await settled(c.pending.takeBack(T, two!), 1), await settled(said[0]!, 1)]).toMatchObject([{ ok: true, message: { text: 'Two' } }, { ok: true, waits: 'stopped' }]);
    expect(await settled(c.pending.takeBack(T, compact!), 1)).toMatchObject({ ok: true });
    expect(await settled(said[1]!, 1)).toEqual({ ok: true, waits: 'stopped' });
    await pass(2000);
    expect(c.claude.went).toEqual(['One']);
  });

  it('from Claude Code’s line, with its pictures; the others keep their place and their name', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.line.push('/context', 'In the terminal');
    await settled(c.say('One', { images: [PICTURE] }), 300);
    await settled(c.say('Two'), 300);
    c.claude.atOnce = true;
    c.pending.read(T, [], [row(1, null), row(2, 'In the terminal'), row(3, '[Image #1] One'), row(4, 'Two')]);
    await pass(3000);
    const [context, theirs, one, two] = c.keys(), from = Date.now(), all = ['step: /context', 'step: In the terminal', 'step: Two'];
    expect(await settled(c.pending.takeBack(T, one!), 1500)).toEqual({ ok: true, message: { text: 'One', as: 'words', images: [PICTURE] } });
    expect([c.shown(), c.keys(), c.claude.line]).toEqual([all, [context, theirs, two], ['/context', 'In the terminal', 'Two']]);
    // The transcript tells it all, a little later: what came out, and what went in line again meanwhile.
    const out = [row(4, 'Two', 'back'), row(3, '[Image #1] One', 'back'), row(2, 'In the terminal', 'back'), row(1, null, 'back')];
    c.pending.read(T, [], out);
    expect([c.shown(), c.keys()]).toEqual([all, [context, theirs, two]]);
    // Nobody typed the command there: the chat put it back.
    c.at.typed = 0;
    c.pending.read(T, [], [row(5, null, undefined, from + 100), row(6, 'In the terminal', undefined, from + 200), row(7, 'Two', undefined, from + 300)]);
    expect([c.shown(), c.keys()]).toEqual([all, [context, theirs, two]]);
    expect(c.pending.read(T, [turn('In the terminal')], [row(6, 'In the terminal', 'in'), row(5, null), row(7, 'Two')])).toMatchObject([{ key: context }, { key: two }]);
  });

  it('or one that somebody wrote in the terminal', async () => {
    const c = chat();
    c.claude.works('Slow');
    c.claude.line.push('One', '/context');
    c.pending.read(T, [], [row(1, 'One'), row(2, null)]);
    expect(await settled(c.pending.takeBack(T, '2'), 1500)).toEqual({ ok: true, message: { text: '/context', as: 'command', images: [] } });
    expect([c.shown(), c.claude.line]).toEqual([['step: One'], ['One']]);
  });

  it('with what was pasted in it, the chat’s or the terminal’s; of what went as words nothing was', async () => {
    const one = about('See:', 'so?'), its = (o: typeof one) => ({ text: o.text, pasted: o.pasted });
    /** One is in the line: its row, if it was read; how the box shows it again; and what is given. */
    const back = async (write: (c: ReturnType<typeof chat>) => Promise<unknown>, read: (() => Queued) | null, shown: string) => {
      const c = chat();
      c.claude.works('Slow');
      await write(c);
      if (read) c.pending.read(T, [], [read()]);
      const was = c.pending.of(T);
      c.claude.line.splice(0, 9, shown);
      return [was, await settled(c.pending.takeBack(T, was[0]!.key), 1500), c.claude.text];
    };
    const say = (c: ReturnType<typeof chat>) => settled(c.say(one.text, { pasted: one.pasted }), 400);
    for (const read of [null, () => ({ ...row(1, `See:${LOG}\nso?`), pasted: one.pasted })]) expect(await back(say, read, one.shown)).toMatchObject([[{ is: 'step', ...its(one) }], { ok: true, message: { ...its(one), as: 'words', images: [] } }, '']);
    // Nothing tells that it was pasted: it went as words, and is there as words.
    expect(await back(say, () => row(1, one.text), one.text)).toMatchObject([[its(one)], { ok: true, message: its(one) }, '']);
    const two = about('Look: ', ' and tell me');
    expect(await back(async () => {}, () => ({ ...row(1, two.text), pasted: two.pasted }), two.shown)).toEqual([[{ key: '1', ...its(two), as: 'words', images: [], is: 'step' }], { ok: true, message: { ...its(two), as: 'words', images: [] } }, '']);
  });

  it('those that couldn’t go in line again are the person’s too', async () => {
    const c = chat();
    c.claude.works('Slow');
    for (const text of ['One', 'Two', 'Three']) await settled(c.say(text), 300);
    c.pending.read(T, [], [row(1, 'One'), row(2, 'Two'), row(3, 'Three')]);
    const [one] = c.keys();
    c.claude.before('expect', () => {});
    c.claude.before('expect', () => c.claude.opens('permission prompt'));
    const back = c.pending.takeBack(T, one!);
    // The rows are read while it is at it: those that left are told once.
    await pass(60);
    c.pending.read(T, [], [row(3, 'Three', 'back'), row(2, 'Two', 'back'), row(1, 'One', 'back')]);
    c.pending.read(T, [], []);
    expect(await settled(back, 1500)).toMatchObject({ ok: true, message: { text: 'One' } });
    expect(c.shown()).toEqual(['step: Two', 'stopped: Three']);
  });

  it('nor any that went in meanwhile, with the others', async () => {
    const c = chat();
    c.claude.works('Slow');
    for (const text of ['One', 'Two']) await settled(c.say(text), 300);
    c.pending.read(T, [], [row(1, 'One'), row(2, 'Two')]);
    // Claude's next step took them all.
    c.claude.line.splice(0);
    const back = c.pending.takeBack(T, c.key('One'));
    c.pending.read(T, [], [row(1, 'One', 'in'), row(2, 'Two', 'in')]);
    c.pending.read(T, [], []);
    expect(await settled(back, 1500)).toEqual({ ok: false, why: 'went' });
    expect(c.shown()).toEqual(['going: One', 'going: Two']);
  });

  it('that isn’t there any more says so', async () => {
    const c = chat();
    expect(await settled(c.pending.takeBack(T, 'nobody'), 100)).toEqual({ ok: false, why: 'went' });
    await settled(c.say('One'), 100);
    const got = c.claude.got.length;
    expect(await settled(c.pending.takeBack(T, c.key('One')), 100)).toEqual({ ok: false, why: 'went' });
    expect(c.claude.got.length).toBe(got);
    c.claude.works('One');
    c.pending.read(T, [turn('One')]);
    await settled(c.say('Two'), 300);
    c.pending.read(T, [], [row(1, 'Two')]);
    c.claude.line.splice(0);
    expect(await settled(c.pending.takeBack(T, c.key('Two')), 1500)).toEqual({ ok: false, why: 'went' });
  });

  it('also one that is being typed, once it is in line', async () => {
    const c = chat();
    c.claude.works('Slow');
    void c.say('One');
    expect(await settled(c.pending.takeBack(T, c.key('One')), 1500)).toEqual({ ok: true, message: { text: 'One', as: 'words', images: [] } });
    expect([c.claude.line, c.shown()]).toEqual([[], []]);
    // Or once it is known that it isn't.
    c.claude.instead('expect', () => ({ why: 'changed', text: 'x' }));
    void c.say('Two');
    expect(await settled(c.pending.takeBack(T, c.key('Two')), 1500)).toEqual({ ok: true, message: { text: 'Two', as: 'words', images: [] } });
    expect([c.claude.line, c.shown()]).toEqual([[], []]);
  });
});

describe('Claude Code’s line and what really is in it', () => {
  it('with Claude at rest nothing is: what the transcript still says of it is from before', async () => {
    const c = chat();
    expect(c.pending.rested(T)).toBeNull();
    c.pending.read(T, [], [row(1, 'Never went in')]);
    // It may go in in a moment.
    await pass(1000);
    expect([c.shown(), c.pending.rested(T)]).toEqual([['step: Never went in'], null]);
    await pass(2000);
    expect(c.shown()).toEqual([]);
    // Its reader is told so, once there is something to forget.
    expect(c.pending.rested(T)).toBe(START);
    c.pending.read(T, [], [row(1, 'Never went in', 'never')]);
    expect(c.pending.rested(T)).toBeNull();
    c.pending.read(T, [], []);
    expect(c.pending.rested(T)).toBeNull();
    c.claude.works('Slow');
    c.pending.read(T, [], [row(2, 'New')]);
    expect([c.shown(), c.pending.rested(T)]).toEqual([['step: New'], null]);
  });

  it('nor is what the transcript of a conversation gone on with says from before that', async () => {
    for (const how of ['another', 'the same', 'as Atelier starts'] as const) for (const known of [true, false]) {
      const c = chat(), old = row(1, 'From before');
      await pass(1000);
      if (known) c.pending.read(T, [], [], 'afresh');
      // Begun by hand, with no bridge; or gone on with from inside another.
      if (how === 'the same') { c.is(terminal({ session: null })); await pass(1000); }
      if (how !== 'as Atelier starts') c.is(terminal({ session: how === 'another' ? 's2' : 's1' }));
      c.claude.works('Slow');
      c.pending.read(T, [], [old], 'afresh');
      await pass(1000);
      c.pending.read(T, [], [old, row(2, 'In the terminal')]);
      expect([how, known, c.shown()]).toEqual([how, known, [...(how === 'as Atelier starts' ? ['step: From before'] : []), 'step: In the terminal']]);
    }
  });

  it('one of the chat’s that never went in is the person’s again', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One', { images: [PICTURE] }), 300);
    c.pending.read(T, [], [row(1, '[Image #1] One')]);
    c.cut();
    c.again();
    await pass(3000);
    expect([c.shown(), c.pending.rested(T)]).toEqual([['step: One'], START + 300]);
    c.pending.read(T, [], [row(1, '[Image #1] One', 'never')]);
    expect([c.shown(), c.pending.of(T)[0]!.images]).toEqual([['stopped: One'], [PICTURE]]);
  });
});

describe('without a bridge', () => {
  const plain = async (o?: Partial<PendingDeps>) => { const c = chat(o); c.cut(); await pass(6000); return c; };

  it('a command goes if Atelier knows it, or it would be typed on a guess', async () => {
    const c = await plain();
    c.its.commands = { ...c.its.commands!, whole: false };
    expect(await settled(c.say('/comp', COMMAND), 300)).toEqual({ ok: false, why: 'unlisted', key: c.key('/comp') });
    expect(c.unseen.say).not.toHaveBeenCalled();
    expect(await settled(c.say('/new', COMMAND), 300)).toEqual(WENT);
    expect(c.unseen.say.mock.calls).toEqual([[T, { text: '/clear', as: 'command', images: [] }]]);
  });

  it('one that is cut is there again at once, if at all: a message waits for it no longer than that', async () => {
    const c = chat();
    await pass(60_000);
    c.cut();
    expect(await settled(c.say('One'), 800)).toEqual({ ok: true, waits: 'waking' });
    expect(c.unseen.say.mock.calls).toEqual([]);
    await pass(400);
    expect([c.unseen.say.mock.calls.length, c.shown()]).toEqual([1, ['going: One']]);
    // There again in time, it has the next one.
    const d = chat();
    await pass(60_000);
    d.cut();
    expect(await settled(d.say('One'), 500)).toEqual({ ok: true, waits: 'waking' });
    d.back();
    await pass(1500);
    expect([d.unseen.say.mock.calls, d.claude.went]).toEqual([[], ['One']]);
  });

  it('one goes by what the screen shows: a Claude just begun has a moment for its bridge to come', async () => {
    const c = chat();
    c.cut();
    expect(await settled(c.say('One', { images: [PICTURE] }), 1000)).toEqual({ ok: true, waits: 'waking' });
    await pass(5000);
    expect([c.unseen.say.mock.calls, c.shown()]).toEqual([[[T, { text: 'One', as: 'words', images: [PICTURE.path] }]], ['going: One']]);
    c.pending.read(T, [turn('[Image #1] One')]);
    expect(c.shown()).toEqual([]);
  });

  it('nor by one that only tells, as an older Atelier’s', async () => {
    const c = chat();
    await pass(6000);
    c.older();
    expect(await settled(c.say('One'), 100)).toEqual(WENT);
    await settled(c.pending.stop(T, 'stop'), 100);
    expect([c.unseen.say.mock.calls.length, c.unseen.stop.mock.calls.length, c.claude.got]).toEqual([1, 1, []]);
    // What can't go in is tried again there too.
    c.unseen.say.mockResolvedValue({ ok: false, why: 'working' });
    await settled(c.say('Two'), 100);
    c.unseen.say.mockResolvedValue({ ok: true });
    await pass(1000);
    expect([c.shown().at(-1), c.claude.got]).toEqual(['going: Two', []]);
    // What it tells counts all the same.
    c.claude.opens('permission prompt');
    c.unseen.say.mockClear();
    expect(await settled(c.say('Three'), 1000)).toEqual({ ok: true, waits: 'answer' });
    expect(c.unseen.say).not.toHaveBeenCalled();
  });

  it('waits here while Claude works, and as long as anything else is in the way', async () => {
    for (const [why, waits] of [['working', 'working'], ['request', 'answer'], ['schedule', 'schedule'], ['busy', 'busy']] as const) {
      const c = await plain();
      c.unseen.say.mockResolvedValue({ ok: false, why });
      expect([why, await settled(c.say('One'), 100)]).toEqual([why, { ok: true, waits }]);
      await pass(60_000);
      // It is looked at again, less and less often.
      expect([why, c.shown(), c.unseen.say.mock.calls.length > 20, c.unseen.say.mock.calls.length < 45]).toEqual([why, [`${waits}: One`], true, true]);
      c.unseen.say.mockResolvedValue({ ok: true });
      await pass(4000);
      expect([why, c.shown()]).toEqual([why, []]);
      // The next one begins anew.
      c.unseen.say.mockClear();
      c.unseen.say.mockResolvedValue({ ok: false, why });
      await settled(c.say('Two'), 100);
      await pass(1500);
      expect([why, c.unseen.say.mock.calls.length > 2]).toEqual([why, true]);
      // And at once where the hooks say something new.
      await pass(60_000);
      c.unseen.say.mockResolvedValue({ ok: true });
      c.is(terminal({ state: 'running' }));
      await pass(10);
      expect([why, c.shown()]).toEqual([why, ['going: Two']]);
    }
    const c = await plain();
    c.schedules.push({ terminalId: T, status: 'armed', armedUntil: Date.now() } as ScheduledPrompt);
    expect(await settled(c.say('One'), 100)).toEqual({ ok: true, waits: 'schedule' });
    expect(c.unseen.say).not.toHaveBeenCalled();
  });

  it('is said to wait for the same however often it is tried; from the first moment for what the hooks tell of', async () => {
    const soon = <X,>(x: X) => async () => { await new Promise((r) => { setTimeout(r, 15); }); return x; };
    for (const [why, is, state, first] of [
      ['working', 'working', 'running', []], ['request', 'answer', 'waiting', []], ['working', 'working', 'idle', ['going: One']], ['schedule', 'schedule', 'idle', ['going: One']],
      ['busy', 'busy', 'done', ['going: One']], ['busy', 'busy', 'running', ['working: One']]
    ] as const) {
      const told: string[] = [], c = await plain({ changed: () => { told.push(c.shown().join(', ')); } });
      c.is(terminal({ state }));
      c.unseen.say.mockImplementation(soon({ ok: false, why }));
      void c.say('One');
      await pass(5000);
      expect([why, state, told]).toEqual([why, state, [...first, `${is}: One`]]);
      // One that is written behind it waits as it does.
      told.length = 0;
      void c.say('Two');
      await pass(5000);
      expect([why, state, told]).toEqual([why, state, [`${is}: One, ${is}: Two`]]);
      // Once it went in, and not before, it is on its way.
      told.length = 0;
      c.unseen.say.mockImplementationOnce(soon({ ok: true }));
      await pass(1000);
      expect([why, state, told]).toEqual([why, state, [`going: One, ${is}: Two`]]);
    }
  });

  it('isn’t sent where something of Claude Code’s is there that nobody can tell, or a draft', async () => {
    for (const why of ['menu', 'draft', 'typed', 'unsure', 'image', 'gone'] as const) {
      const c = await plain();
      c.unseen.say.mockResolvedValue({ ok: false, why });
      expect([why, await settled(c.say('One'), 100)]).toEqual([why, { ok: false, why, key: c.key('One') }]);
      await pass(60_000);
      expect([why, c.unseen.say.mock.calls.length]).toEqual([why, 1]);
    }
  });

  it('is over once a person sent it from the terminal, where it was typed', async () => {
    const c = await plain();
    c.unseen.say.mockResolvedValueOnce({ ok: false, why: 'draft' }).mockResolvedValueOnce({ ok: false, why: 'typed' });
    await settled(c.say('One'), 100);
    await settled(c.say('Two'), 100);
    c.pending.read(T, [turn('One'), turn('Two')]);
    expect(c.shown()).toEqual(['stopped (draft): One']);
  });

  it('a session just begun may not have its box yet', async () => {
    const c = chat();
    c.cut();
    c.is(terminal({ session: null }));
    c.unseen.say.mockResolvedValue({ ok: false, why: 'menu' });
    await pass(6000);
    c.is(terminal());
    await pass(3000);
    expect(await settled(c.say('One'), 1000)).toEqual({ ok: true, waits: 'waking' });
    c.unseen.say.mockResolvedValue({ ok: true });
    await pass(1000);
    expect(c.shown()).toEqual(['going: One']);
    // One of those that never have a bridge.
    const d = chat();
    d.cut('old');
    d.is(terminal({ session: null }));
    d.unseen.say.mockResolvedValue({ ok: false, why: 'menu' });
    await pass(6000);
    d.is(terminal());
    await pass(3000);
    expect(await settled(d.say('One'), 1000)).toEqual({ ok: true, waits: 'waking' });
    await pass(5000);
    expect(d.shown()).toEqual(['stopped (menu): One']);
  });

  it('nor does one go in after a stop that was being looked at as Claude was stopped', async () => {
    for (const late of [10, 45]) {
      const c = await plain(), at = { works: true };
      c.unseen.say.mockImplementation(async () => { await new Promise((r) => { setTimeout(r, 20); }); return at.works ? { ok: false, why: 'working' } : { ok: true }; });
      c.unseen.stop.mockImplementation(async () => { await new Promise((r) => { setTimeout(r, 30); }); at.works = false; return { ok: true }; });
      const said = c.say('One');
      await pass(late);
      expect(await settled(c.pending.stop(T, 'stop'), 100)).toEqual({ ok: true });
      await pass(60_000);
      expect([late, c.unseen.say.mock.calls.length, c.shown()]).toEqual([late, 1, ['stopped: One']]);
      expect(await said).toMatchObject({ ok: true });
    }
    // Its answer comes after the stop is over.
    const c = await plain();
    let answer!: (r: { ok: false; why: 'working' }) => void;
    c.unseen.say.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const said = c.say('One');
    await pass(10);
    expect(await settled(c.pending.stop(T, 'stop'), 100)).toEqual({ ok: true });
    answer({ ok: false, why: 'working' });
    expect(await settled(said, 100)).toEqual({ ok: true, waits: 'stopped' });
    await pass(60_000);
    expect([c.unseen.say.mock.calls.length, c.shown()]).toEqual([1, ['stopped: One']]);
    // Sent again by the person, it waits as any other.
    c.unseen.say.mockResolvedValueOnce({ ok: false, why: 'working' });
    c.pending.send(T);
    await pass(100);
    expect(c.shown()).toEqual(['working: One']);
  });

  it('one that comes back while a stop is under way waits for the end of that, and is said to wait for nothing else', async () => {
    const soon = <X,>(ms: number, x: X) => async () => { await new Promise((r) => { setTimeout(r, ms); }); return x; };
    for (const [how, stops, answers, end] of [
      ['stop', { ok: true }, { ok: true, waits: 'stopped' }, 'stopped'], ['send', { ok: true }, WENT, 'going'], ['stop', { ok: false, why: 'idle' }, WENT, 'going']
    ] as const) {
      const seen = new Set<string>(), c = chat({ changed: () => { for (const s of c.shown()) seen.add(s); } });
      c.cut();
      await pass(6000);
      // It gave way to the stop, as somebody else's typing would make it.
      c.unseen.say.mockImplementationOnce(soon(20, { ok: false, why: 'busy' }));
      c.unseen.stop.mockImplementation(soon(100, stops));
      const said = [c.say('One'), c.say('Two')];
      await pass(10);
      expect(await settled(c.pending.stop(T, how), 200)).toEqual(stops);
      expect([how, await settled(Promise.all(said), 100), c.shown()]).toEqual([how, [answers, answers], [`${end}: One`, `${end}: Two`]]);
      expect([...seen].filter((s) => !/^(?:going|stopped): /.test(s))).toEqual([]);
    }
  });

  it('nothing is typed while a stop is under way', async () => {
    const c = await plain();
    c.unseen.stop.mockImplementation(async () => { await new Promise((r) => { setTimeout(r, 200); }); return { ok: true }; });
    const done = c.pending.stop(T, 'stop');
    const said = c.say('One');
    await pass(100);
    expect(c.unseen.say).not.toHaveBeenCalled();
    // It was written after it: it goes then.
    expect([await settled(done, 200), await settled(said, 100), c.unseen.say.mock.calls.length]).toEqual([{ ok: true }, WENT, 1]);
  });

  it('a stop leaves what waits to the person; one that isn’t possible changes nothing', async () => {
    const c = await plain();
    c.unseen.say.mockResolvedValue({ ok: false, why: 'working' });
    await settled(c.say('One'), 100);
    c.unseen.stop.mockResolvedValueOnce({ ok: false, why: 'menu' });
    expect(await settled(c.pending.stop(T, 'stop'), 100)).toEqual({ ok: false, why: 'menu' });
    expect(c.shown()).toEqual(['working: One']);
    expect(await settled(c.pending.stop(T, 'send'), 100)).toEqual({ ok: true });
    expect(c.shown()).toEqual(['working: One']);
    expect(await settled(c.pending.stop(T, 'stop'), 100)).toEqual({ ok: true });
    expect(c.shown()).toEqual(['stopped: One']);
  });
});

describe('the mode', () => {
  it('is changed, and what couldn’t be put back in the terminal’s box for it is there', async () => {
    const c = chat();
    expect(await settled(c.pending.mode(T, 'plan'))).toEqual({ ok: true });
    expect([c.claude.mode, c.shown()]).toEqual(['plan', []]);
    expect(await settled(c.pending.mode(T, 'auto'))).toEqual({ ok: false, why: 'not-offered', from: 'plan' });
    c.claude.text = 'My own draft';
    c.claude.before('mode', () => { for (let i = 0; i < 3; i++) c.claude.instead('fill', () => ({ why: 'unanswered' })); });
    const { changes } = c.at;
    expect(await settled(c.pending.mode(T, 'default'))).toEqual({ ok: true });
    expect([c.claude.mode, c.shown(), c.pending.of(T)[0]!.box, c.at.changes]).toEqual(['default', ['stopped: My own draft'], true, changes + 1]);
  });

  it('in Code Mode only once Claude is done', async () => {
    const c = chat();
    c.code();
    c.claude.works('Add a test');
    expect(await settled(c.pending.mode(T, 'plan'))).toEqual({ ok: false, why: 'code', from: 'default' });
    c.claude.drains();
    expect(await settled(c.pending.mode(T, 'plan'))).toEqual({ ok: true });
  });

  it('or to the next one; without a bridge by what the screen shows', async () => {
    const c = chat();
    expect([await settled(c.pending.mode(T, null)), c.claude.mode, c.unseen.next.mock.calls]).toEqual([{ ok: true }, 'acceptEdits', []]);
    c.cut('old');
    expect([await settled(c.pending.mode(T, null)), c.unseen.next.mock.calls]).toEqual([{ ok: true }, [[T]]]);
    c.unseen.next.mockResolvedValueOnce({ ok: false, why: 'request' }).mockRejectedValueOnce(new Error('gone'));
    expect([await settled(c.pending.mode(T, null)), await settled(c.pending.mode(T, null))]).toEqual([{ ok: false, why: 'request' }, { ok: false, why: 'silent' }]);
    // One of them by its name nobody could tell to be there.
    expect(await settled(c.pending.mode(T, 'plan'))).toMatchObject({ ok: false, why: 'gone' });
    expect(c.unseen.next).toHaveBeenCalledTimes(3);
  });
});

describe('Claude Code ended, to be started again', () => {
  it('goes at once, and what somebody had written in the terminal’s box is there', async () => {
    const c = chat();
    c.claude.text = 'My own draft';
    await pass(100);
    const { changes } = c.at;
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: true });
    expect([c.claude.went, c.shown(), c.pending.of(T)[0]!.box, c.at.changes]).toEqual([['/exit'], ['stopped: My own draft'], true, changes + 1]);
  });

  it('never in the middle of its work, nor at a turn’s end, when what is in its line goes in', async () => {
    const c = chat();
    c.claude.works('Slow');
    expect(await settled(c.pending.leave(T))).toEqual({ ok: false, why: 'working' });
    c.rests();
    expect(await settled(c.pending.leave(T), 10)).toEqual({ ok: false, why: 'working' });
    expect(c.claude.went).toEqual([]);
    await pass(100);
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: true });
  });

  it('nor of what it does with no turn: a command for the shell, a context being compacted, a prompt that a hook looks at', async () => {
    const c = chat();
    c.claude.runs('sleep 20', 0, true);
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: false, why: 'working' });
    // Compacted with agents behind: those aren't cut, that is.
    const at = (o: object) => c.is({ ...terminal({ state: 'done' }), session: { ...terminal({ state: 'done' }).session, ...o } } as unknown as TerminalInfo);
    at({ subagents: 2, compacting: true });
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: false, why: 'working' });
    at({ subagents: 2, state: 'running' });
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: false, why: 'working' });
    expect(c.claude.went).toEqual([]);
    // Agents alone: Claude Code asks what is to become of them.
    at({ subagents: 2 });
    c.claude.exits = null;
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: true });
    expect(c.claude.line).toEqual(['/exit']);
  });

  it('nor before what is on its way there, which nobody tells yet that Claude is at', async () => {
    const c = chat(), said = c.say('One'), left = c.pending.leave(T);
    expect([await settled(left, 100), await settled(said, 100)]).toEqual([{ ok: false, why: 'working' }, WENT]);
    expect(await settled(c.pending.leave(T), 100)).toEqual({ ok: false, why: 'working' });
    c.claude.works('One');
    c.pending.read(T, [turn('One')]);
    c.rests();
    await pass(100);
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: true });
    expect(c.claude.went).toEqual(['One', '/exit']);
  });

  it('what waits for the person doesn’t keep it, and is there after', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    expect(await settled(c.pending.stop(T, 'stop'), 500)).toEqual({ ok: true });
    await pass(200);
    expect(c.shown()).toEqual(['stopped: /compact']);
    expect(await settled(c.pending.leave(T), 500)).toEqual({ ok: true });
    expect([c.claude.went, c.shown()]).toEqual([['/exit'], ['stopped: /compact']]);
  });

  it('without a bridge by what the screen shows', async () => {
    const c = chat();
    c.cut('old');
    expect(await settled(c.pending.leave(T))).toEqual({ ok: true });
    expect(c.unseen.say).toHaveBeenCalledWith(T, { text: '/exit', as: 'command', images: [] });
    c.unseen.say.mockResolvedValueOnce({ ok: false, why: 'working' });
    expect(await settled(c.pending.leave(T))).toEqual({ ok: false, why: 'working' });
    c.unseen.say.mockRejectedValueOnce(new Error('gone'));
    expect(await settled(c.pending.leave(T))).toEqual({ ok: false, why: 'unsure' });
  });
});

describe('the wait at a usage limit', () => {
  it('is called off, and what couldn’t be put back in the terminal’s box for it is there', async () => {
    const c = chat(), screen = c.claude.screen.bind(c.claude), key = c.claude.key.bind(c.claude);
    let below = ['  Continuing automatically at 4:41pm · esc to cancel'];
    c.claude.screen = () => [...screen(), ...below];
    c.claude.key = (data) => { if (data === ESC) below = []; key(data); };
    c.claude.text = 'My own draft';
    for (let i = 0; i < 3; i++) c.claude.instead('fill', () => ({ why: 'unanswered' }));
    const { changes } = c.at;
    expect(await settled(c.pending.unwait(T))).toEqual({ ok: true });
    expect([below, c.shown(), c.pending.of(T)[0]!.box, c.at.changes]).toEqual([[], ['stopped: My own draft'], true, changes + 1]);
    expect(await settled(c.pending.unwait(T))).toEqual({ ok: false, why: 'idle' });
    // Where no bridge takes orders it goes by the screen alone.
    expect(c.unseen.unwait).not.toHaveBeenCalled();
    c.older();
    c.unseen.unwait.mockResolvedValueOnce({ ok: false, why: 'draft' });
    expect(await settled(c.pending.unwait(T))).toEqual({ ok: false, why: 'draft' });
    expect(c.unseen.unwait.mock.calls).toEqual([[T]]);
  });
});

describe('what waits', () => {
  it('is kept for after a restart, and never goes by itself then', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('One'), 300);
    await settled(c.say('/compact', COMMAND), 300);
    await settled(c.say('Two', { images: [PICTURE] }), 300);
    // What Claude Code has goes in by itself.
    const [, compact, two] = c.keys();
    expect(c.kept.at(-1)).toEqual([{ key: compact, m: { text: '/compact', as: 'command', images: [] } }, { key: two, m: { text: 'Two', as: 'words', images: [PICTURE] } }]);
    const d = chat({ kept: () => [c.kept.at(-1)![0]!, { ...c.kept.at(-1)![1]!, not: 'changed' }] });
    await pass(5000);
    expect([d.shown(), d.keys(), d.claude.went, d.kept]).toEqual([['stopped: /compact', 'stopped (changed): Two'], [compact, two], [], []]);
    d.pending.send(T);
    await pass(3000);
    expect([d.claude.went, d.shown(), d.kept.at(-1)!.map((k) => k.key)]).toEqual([['/compact'], ['stopped (changed): Two'], [two]]);
  });

  it('so is what is in Claude Code’s line as Atelier quits: nobody will tell what becomes of that', async () => {
    for (const ended of [true, false]) {
      const c = chat();
      await pass(6000);
      c.claude.works('Slow');
      const at = Date.now();
      await settled(c.say('One', { images: [PICTURE] }), 300);
      await settled(c.say('Two'), 300);
      c.pending.read(T, [], [row(1, '[Image #1] One')]);
      // At a log-out it may have ended a moment before.
      if (ended) { c.cut(); c.is(terminal({ session: null })); await pass(1000); }
      c.pending.clear(true);
      const kept = c.kept.at(-1)!;
      expect([ended, kept]).toEqual([ended, [expect.objectContaining({ m: { text: 'One', as: 'words', images: [PICTURE] }, not: 'unsure', since: at }), expect.objectContaining({ m: { text: 'Two', as: 'words', images: [] }, not: 'unsure' })]]);
      // It went in since; it is there still; or nobody ever hears of it, and it is the person's.
      const later = () => { const d = chat({ kept: () => kept }); d.pending.terminals([d.at.t!]); return d; };
      const went = later(), there = later(), never = later();
      went.pending.read(T, [turn('[Image #1] One', { at: at + 2000 }), turn('Two', { at: at + 2000 })], [], 'afresh');
      expect([ended, went.shown()]).toEqual([ended, []]);
      there.claude.works('Slow');
      there.pending.read(T, [], [row(1, '[Image #1] One', undefined, at + 5)], 'afresh');
      expect([ended, there.shown(), there.pending.of(T)[0]!.images]).toEqual([ended, ['step: One', 'stopped (unsure): Two'], [PICTURE]]);
      never.pending.read(T, [], [], 'afresh');
      await pass(60_000);
      expect([ended, never.shown(), never.claude.went]).toEqual([ended, ['stopped (unsure): One', 'stopped (unsure): Two'], []]);
    }
  });

  it('is no more than so many messages: whoever wrote one too many is told, and has it back', async () => {
    const c = chat();
    c.claude.works('Slow');
    for (let i = 0; i < MOST_WAITING; i++) void c.say(`/compact ${i}`, COMMAND);
    const keeps = c.kept.length;
    for (let i = 0; i < 3; i++) expect(await settled(c.say('One more', { images: [PICTURE] }), 10)).toEqual({ ok: false, why: 'full' });
    expect([c.shown().length, c.shown().at(-1), c.kept.length]).toEqual([MOST_WAITING, `working: /compact ${MOST_WAITING - 1}`, keeps]);
    // Nor more than so many characters.
    const d = chat(), long = 'x'.repeat(MOST_TEXT - 20), many = Math.floor(MOST_WAITING_TEXT / MOST_TEXT);
    d.claude.works('Slow');
    for (let i = 0; i < many; i++) expect(await settled(d.say(`/compact ${i} ${long}`, COMMAND), 10)).toEqual({ ok: true, waits: 'working' });
    expect(await settled(d.say(`/compact ${long}`, COMMAND), 10)).toEqual({ ok: false, why: 'full' });
    expect(d.shown()).toHaveLength(many);
  });

  it('and no more than so much of how its pictures look: the others go by their names', async () => {
    const c = chat(), large = Array.from({ length: MAX_PICTURES }, (_, i) => ({ path: `/tmp/${i}.png`, name: `${i}.png`, thumb: `data:image/png;base64,${'A'.repeat(MAX_THUMB - 22)}` }));
    c.claude.works('Slow');
    void c.say('/compact', COMMAND);
    void c.say('One', { images: large });
    const looks = () => c.pending.of(T).flatMap((m) => m.images.flatMap((i) => i.thumb ?? [])), { length } = looks();
    expect([length, c.pending.of(T).find((m) => m.text === 'One')!.images.map((i) => i.name)]).toEqual([Math.floor(MOST_LOOKS / MAX_THUMB), large.map((i) => i.name)]);
    void c.say('Two', { images: large });
    expect(looks()).toHaveLength(length);
    await settled(c.pending.takeBack(T, c.key('One')), 10);
    void c.say('Three', { images: large.slice(0, 2) });
    expect(looks()).toHaveLength(2);
  });

  it('nobody is told of what is as it was', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    const { changes } = c.at, looked = c.looked();
    for (let i = 0; i < 50; i++) c.said({ t: 'text', i: 0, s: 'word ' });
    expect(c.looked()).toBe(looked);
    c.is(terminal({ state: 'running' }));
    await pass(5000);
    expect([c.at.changes, c.pending.read(T, [turn('Other')]), c.kept.length]).toEqual([changes, null, 1]);
  });

  it('Esc in the terminal stops Claude alone: what waited goes on', async () => {
    const c = chat();
    c.claude.works('Slow');
    await settled(c.say('/compact', COMMAND), 300);
    c.claude.key(ESC);
    await pass(1000);
    expect(c.claude.went).toEqual(['/compact']);
  });

  it('the chat turned off, nothing goes any more, and nothing of it is left', async () => {
    const c = chat();
    c.claude.works('Slow');
    void c.say('/compact', COMMAND);
    await pass(300);
    c.pending.clear();
    c.rests();
    await pass(5000);
    expect([c.claude.went, c.shown()]).toEqual([[], []]);
    // Nobody waits for an answer for ever.
    const d = chat(), said = d.say('One');
    void d.say('Two');
    await pass(5);
    const [one, two] = d.keys();
    d.pending.clear();
    expect(await settled(said, 10)).toMatchObject({ ok: false, why: 'gone' });
    await pass(1000);
    expect(d.claude.went).toEqual(['One']);
    // Whether the one being typed went in, nobody will know.
    expect(d.kept.at(-1)).toEqual([{ key: one, m: { text: 'One', as: 'words', images: [] }, not: 'unsure', since: START + 5300 }, { key: two, m: { text: 'Two', as: 'words', images: [] } }]);
    // What Claude Code has goes in by itself.
    const e = chat();
    e.claude.works('Slow');
    await settled(e.say('In line'), 300);
    e.pending.clear();
    expect(e.kept).toEqual([]);
  });
});
