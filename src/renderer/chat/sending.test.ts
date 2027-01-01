import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Command, Commands } from '@shared/chat/commands';
import type { Draft as TheirDraft, Halted, Moded, Said, Taken, Written } from '@shared/chat/pending';
import { MOST_TEXT } from '@shared/chat/text';
import { pasted } from '../../../tests/support/pasted';
import { Drafts, EMPTY, type Draft } from './draft';
import { Sending } from './sending';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const log = { n: 1, text: lines(42) }, LOG = '[Pasted text #1 +42 lines]';
const some = { n: 0, text: lines(5), open: true as const }, tidy = { ...some, text: `/tidy ${lines(5)}` }, code = { n: 1, text: `/** Adds\n${lines(39)}` };
const picture = { path: '/p/cart.png', name: 'cart.png', thumb: null };
const of = (d: Partial<Draft>): Draft => ({ ...EMPTY, ...d });
/** With what was pasted in it «like this». */
const words = (marked: string, images: Written['images'] = []): Written => { const { text, pasted: spans } = pasted(marked); return { text, ...(spans.length > 0 ? { pasted: spans } : {}), as: 'words', images }; };

/** The chat's calls to main, and what main answers: null where it did nothing, an error where it couldn't. */
let api: { send: ReturnType<typeof vi.fn>; sendWaiting: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; takeBack: ReturnType<typeof vi.fn>; draft: ReturnType<typeof vi.fn>; mode: ReturnType<typeof vi.fn> };
let drafts: Drafts, sending: Sending;
/** What the terminal's session can be told to do, as far as it is known here; how often it was asked again. */
let has: Commands | undefined, asked = 0;
const command = (name: string): Command => ({ name, about: '' });
const answers = (o: { send?: Said | null; stop?: Halted | null; takeBack?: Taken | null; draft?: TheirDraft | null; mode?: Moded | null }) => {
  for (const [k, v] of Object.entries(o)) api[k as keyof typeof o].mockImplementation(async () => v);
};
/** What is said over the field. */
const said = () => { const n = sending.notices.get('t'); return n ? { act: n.act, why: n.why } : null; };

beforeEach(() => {
  api = { send: vi.fn(async (): Promise<Said> => ({ ok: true, waits: null })), sendWaiting: vi.fn(), stop: vi.fn(async (): Promise<Halted> => ({ ok: true })), takeBack: vi.fn(async (): Promise<Taken> => ({ ok: false, why: 'went' })), draft: vi.fn(async () => null), mode: vi.fn(async (): Promise<Moded> => ({ ok: true })) };
  drafts = new Drafts(null);
  [has, asked] = [undefined, 0];
  sending = new Sending(() => api as never, drafts, { of: () => has, ask: () => { asked++; } });
});

describe('from the field to Claude', () => {
  test('what is written goes as what it is, and the field is empty at once', async () => {
    const sent: [Partial<Draft>, Written][] = [
      [{ text: 'Fix it,\nplease' }, words('Fix it,\nplease')],
      [{ text: '/effort high' }, { text: '/effort high', as: 'command', images: [] }],
      [{ text: '/usr/bin/env node' }, words('/usr/bin/env node')],
      [{ text: '/' }, words('/')],
      [{ text: 'npm test', shell: true }, { text: 'npm test', as: 'shell', images: [] }],
      [{ text: `Why?\n${LOG}`, pastes: [log] }, words(`Why?\n«${log.text}»`)],
      [{ text: `Why? ${some.text}`, pastes: [some] }, words(`Why? «${some.text}»`)],
      [{ text: `Why? ${some.text}`, pastes: [{ ...log, text: lines(9), own: true }] }, words(`Why? ${some.text}`)],
      // What was pasted asks for no command, whatever it begins with; written before it, a name does.
      [{ text: '[Pasted text #1 +40 lines]', pastes: [code] }, words(`«${code.text}»`)],
      [{ text: tidy.text, pastes: [tidy] }, words(`«${tidy.text}»`)],
      [{ text: `/tidy ${LOG}`, pastes: [log] }, { ...words(`/tidy «${log.text}»`), as: 'command' }],
      [{ text: `cat ${LOG}`, pastes: [log], shell: true }, { text: `cat ${log.text}`, as: 'shell', images: [] }],
      // Nor does a name with something pasted right behind it: that is no name, whatever the two would read as together.
      [{ text: `/rev${LOG}`, pastes: [log] }, words(`/rev«${log.text}»`)],
      [{ text: '/rev[Pasted text #1 +40 lines]', pastes: [code] }, words(`/rev«${code.text}»`)],
      [{ text: `/${tidy.text}`, pastes: [tidy] }, words(`/«${tidy.text}»`)],
      [{ text: `/ ${LOG}`, pastes: [log] }, words(`/ «${log.text}»`)],
      [{ text: 'What is this?', images: [picture] }, words('What is this?', [picture])],
      [{ images: [picture] }, words('', [picture])],
      [{ text: '/review this', images: [picture] }, { text: '/review this', as: 'command', images: [picture] }],
      // Claude Code leaves at these, and says it by its command.
      [{ text: ' exit\n' }, { text: '/exit', as: 'command', images: [] }],
      [{ text: ':wq' }, { text: '/exit', as: 'command', images: [] }],
      [{ text: 'exit the loop' }, words('exit the loop')],
      [{ text: 'exit', shell: true }, { text: 'exit', as: 'shell', images: [] }],
      [{ text: 'exit', images: [picture] }, words('exit', [picture])]
    ];
    for (const [d, m] of sent) {
      drafts.set('t', of(d));
      const going = sending.send('t');
      expect(drafts.get('t')).toBe(EMPTY);
      await going;
      expect(api.send.mock.lastCall).toEqual(['t', m]);
    }
    expect([api.send.mock.calls.length, api.takeBack.mock.calls.length, said()]).toEqual([sent.length, 0, null]);
  });

  test('of what was pasted in one, no more is told apart than a message can tell', async () => {
    const all = Array.from({ length: 201 }, (_, i) => ({ n: 0, text: `${lines(4)} of ${i}.`, open: true as const }));
    drafts.set('t', { text: all.map((p) => p.text).join(' '), pastes: all });
    await sending.send('t');
    const [, m] = api.send.mock.lastCall as [string, Written];
    expect([m.pasted!.length, m.text.slice(m.pasted!.at(-1)!.from, m.pasted!.at(-1)!.to)]).toEqual([200, all[199]!.text]);
  });

  test('nothing goes when nothing is written, nor twice what is sent twice in a hurry', async () => {
    drafts.set('t', { text: ' \n ' });
    await sending.send('t');
    expect(api.send).not.toHaveBeenCalled();
    drafts.set('t', { text: 'Once' });
    await Promise.all([sending.send('t'), sending.send('t')]);
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  test('a command that its session doesn’t have stays in the field, and can go as a message', async () => {
    const d = of({ text: '/comp the cart' });
    has = { whole: true, all: [command('compact'), command('usage')] };
    drafts.set('t', d);
    await sending.send('t');
    expect([api.send.mock.calls.length, drafts.get('t'), said()]).toEqual([0, d, { act: 'send', why: 'unknown' }]);
    // It may have one of that name by now.
    expect(asked).toBe(1);
    await sending.send('t', 'words');
    expect([api.send.mock.lastCall, drafts.get('t'), said()]).toEqual([['t', words('/comp the cart')], EMPTY, null]);
    // By any name of its it is one, and so it may be where not all of them are known, or none: that is for main to say.
    for (const [text, known] of [['/Compact', has], ['/cost', has], ['/comp', { ...has, whole: false }], ['/comp', undefined]] as const) {
      has = known;
      drafts.set('t', { text });
      await sending.send('t');
      expect(api.send.mock.lastCall).toEqual(['t', { text, as: 'command', images: [] }]);
    }
    answers({ send: { ok: false, why: 'unknown', key: 'k1' }, takeBack: { ok: true, message: { text: '/comp the cart', as: 'command', images: [] } } });
    drafts.set('t', d);
    await sending.send('t');
    expect([drafts.get('t').text, said()]).toEqual(['/comp the cart', { act: 'send', why: 'unknown' }]);
  });

  test('a command that takes no pictures isn’t sent with any: it can go without them, and they stay', async () => {
    const d = of({ text: '/compact the cart', images: [picture] });
    has = { whole: true, all: [{ ...command('compact'), alone: true }, command('tidy')] };
    drafts.set('t', d);
    await sending.send('t');
    expect([api.send.mock.calls.length, drafts.get('t'), said()]).toEqual([0, d, { act: 'send', why: 'pictures' }]);
    await sending.send('t', 'alone');
    expect([api.send.mock.calls, drafts.get('t'), said()]).toEqual([[['t', { text: '/compact the cart', as: 'command', images: [] }]], of({ images: [picture] }), null]);
    drafts.set('t', { text: '/tidy the cart' });
    await sending.send('t');
    expect([api.send.mock.lastCall, drafts.get('t')]).toEqual([['t', { text: '/tidy the cart', as: 'command', images: [picture] }], EMPTY]);
    // Nothing of it is lost where that one doesn't go in either; and main says it, where it isn't known here.
    answers({ send: { ok: false, why: 'menu', key: 'k1' }, takeBack: { ok: true, message: { text: '/compact the cart', as: 'command', images: [] } } });
    drafts.set('t', d);
    await sending.send('t', 'alone');
    expect([drafts.get('t'), said()]).toEqual([d, { act: 'send', why: 'menu' }]);
    // How a picture looks may come while it is on its way: nobody wrote anything meanwhile.
    const drawn = { ...picture, thumb: 'data:image/webp;base64,AA' };
    api.send.mockImplementationOnce(async () => { drafts.set('t', { images: [drawn] }); return { ok: false, why: 'menu', key: 'k1' }; });
    await sending.send('t', 'alone');
    expect(drafts.get('t')).toEqual({ ...d, images: [drawn] });
    drafts.set('t', d);
    has = undefined;
    answers({ send: { ok: false, why: 'pictures', key: 'k1' }, takeBack: { ok: true, message: { text: '/compact the cart', as: 'command', images: [picture] } } });
    await sending.send('t');
    expect([drafts.get('t'), said()]).toEqual([d, { act: 'send', why: 'pictures' }]);
  });

  test('nor does a line for the shell take any: main isn’t asked, and it can go without them', async () => {
    const d = of({ text: 'npm test', shell: true, images: [picture] });
    drafts.set('t', d);
    await sending.send('t');
    expect([api.send.mock.calls.length, drafts.get('t'), said()]).toEqual([0, d, { act: 'send', why: 'pictures' }]);
    await sending.send('t', 'alone');
    expect([api.send.mock.calls, drafts.get('t'), said()]).toEqual([[['t', { text: 'npm test', as: 'shell', images: [] }]], of({ images: [picture] }), null]);
  });

  test('one with more pictures than it can take stays in the field', async () => {
    const all = Array.from({ length: 21 }, (_, i) => ({ ...picture, path: `/p/${i}.png` }));
    drafts.set('t', { text: 'Which one?', images: all });
    await sending.send('t');
    expect([api.send.mock.calls.length, drafts.get('t').images, said()]).toEqual([0, all, { act: 'send', why: 'many' }]);
    drafts.set('t', { images: all.slice(1) });
    await sending.send('t');
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  test('a picture that is still on its way into the field goes too, however soon it is sent', async () => {
    let there = (): void => {};
    drafts.set('t', { text: 'What is this?' });
    drafts.expects('t', new Promise<void>((done) => { there = done; }), () => { drafts.set('t', { images: [picture] }); return true; });
    const going = [sending.send('t'), sending.send('t')];
    await Promise.resolve();
    expect(api.send).not.toHaveBeenCalled();
    there();
    await Promise.all(going);
    expect([api.send.mock.calls, drafts.get('t')]).toEqual([[['t', words('What is this?', [picture])]], EMPTY]);
  });

  test('as long as one that was sent can’t go yet, it is told what it waits for', async () => {
    const ends: (() => void)[] = [], waits = () => { drafts.expects('t', new Promise<void>((done) => { ends.push(done); }), () => true); }, by = () => sending.holds.get('t')?.by ?? null;
    drafts.set('t', { text: 'What is this?' });
    waits();
    expect(by()).toBeNull();
    const going = [sending.send('t')];
    drafts.set('t', { text: 'What is this? And that?' });
    waits();
    going.push(sending.send('t'));
    expect([by(), sending.holds.get('u')]).toEqual(['picture', undefined]);
    // The first has gone; the second waits for one more.
    ends[0]!();
    await going[0];
    expect([api.send.mock.calls.length, by()]).toEqual([1, 'picture']);
    ends[1]!();
    await going[1];
    expect([api.send.mock.calls.length, by()]).toEqual([2, null]);
    // And for the mode that was chosen, whether that comes or not.
    for (const ok of [true, false]) {
      let done = (_: Moded): void => {};
      api.mode.mockImplementationOnce(() => new Promise((end) => { done = end; }));
      const change = sending.mode('t', 'plan');
      drafts.set('t', { text: 'Go on' });
      expect(by()).toBeNull();
      const sent = sending.send('t');
      expect(by()).toBe('mode');
      done(ok ? { ok } : { ok, why: 'busy' });
      await Promise.all([change, sent]);
      expect([by(), drafts.get('t').text]).toEqual([null, ok ? '' : 'Go on']);
    }
    // One that goes at once waits for nothing.
    const said: unknown[] = [], off = sending.holds.on('t', () => { said.push(by()); });
    await sending.send('t');
    off();
    expect(said).toEqual([]);
  });

  test('what is typed after it, while it still waits to go, is of the next one', async () => {
    let there = (): void => {};
    const waits = () => { drafts.expects('t', new Promise<void>((done) => { there = done; }), () => true); }, more = { n: 2, text: lines(60) };
    drafts.set('t', { text: `Why?\n${LOG}`, pastes: [log], images: [picture] });
    waits();
    const going = [sending.send('t')];
    drafts.set('t', { text: `Why?\n${LOG} And [Pasted text #2 +60 lines]`, pastes: [log, more] });
    going.push(sending.send('t'));
    drafts.set('t', { text: `Why?\n${LOG} And [Pasted text #2 +60 lines]?` });
    there();
    await Promise.all(going);
    expect([api.send.mock.calls.map(([, m]) => m), drafts.get('t'), said()]).toEqual([[words(`Why?\n«${log.text}»`, [picture]), words(` And «${more.text}»`)], of({ text: '?', pastes: [log, more] }), null]);
    // Pressed twice, it was for the same one.
    drafts.set('t', { ...EMPTY, text: 'Fix the cart' });
    waits();
    const twice = [sending.send('t'), sending.send('t')];
    drafts.set('t', { text: 'Fix the cart, th' });
    there();
    await Promise.all(twice);
    expect([api.send.mock.calls.length, api.send.mock.lastCall, drafts.get('t').text, said()]).toEqual([3, ['t', words('Fix the cart')], ', th', null]);
  });

  /** Sent in a mode that takes its time: what is done in the field meanwhile, then the mode is there. */
  const sentThen = async (text: Partial<Draft>, meanwhile: () => void): Promise<void> => {
    let done = (_: Moded): void => {};
    api.mode.mockImplementationOnce(() => new Promise((end) => { done = end; }));
    const change = sending.mode('t', 'plan');
    drafts.set('t', { ...EMPTY, ...text });
    const sent = sending.send('t');
    meanwhile();
    done({ ok: true });
    await Promise.all([change, sent]);
  };
  const mended = { act: 'send', why: 'mended' };

  test('one that is changed meanwhile isn’t sent, half mended or as it was: it is said until it is sent again', async () => {
    const other = { ...picture, path: '/p/b.png' };
    for (const [was, to] of [
      [{ text: 'delete the tmp folder' }, { text: 'do NOT delete the tmp fol' }], [{ text: 'delete the tmp folder' }, { text: 'delete the tmp fold' }],
      [{ text: 'rm -r tmp', shell: true }, { shell: false }], [{ text: 'What is this?', images: [picture, other] }, { images: [other] }]
    ] as [Partial<Draft>, Partial<Draft>][]) {
      let at: unknown;
      await sentThen(was, () => { drafts.set('t', to); at = [said(), sending.holds.get('t')]; });
      // As soon as it is another one: it waits for nothing any more.
      expect([at, api.send.mock.calls.length, drafts.get('t'), said()]).toEqual([[mended, undefined], 0, of({ ...was, ...to }), mended]);
    }
    // Written on, it is still so; sent, it goes as it is.
    drafts.set('t', { ...EMPTY, text: 'do NOT delete the tmp folder' });
    expect(said()).toEqual(mended);
    await sending.send('t');
    expect([api.send.mock.calls, said()]).toEqual([[['t', words('do NOT delete the tmp folder')]], null]);
    // Sent again while it still waits, that is what is told.
    let at: unknown;
    await sentThen({ text: 'Tidy it' }, () => { drafts.set('t', { text: 'Tidy it all' }); drafts.set('t', { text: 'idy it all' }); void sending.send('t'); at = [said(), sending.holds.get('t')?.by]; });
    expect([at, api.send.mock.lastCall, said()]).toEqual([[null, 'mode'], ['t', words('idy it all')], null]);
  });

  test('taken out of the field meanwhile it isn’t sent, and nothing is left to say', async () => {
    await sentThen({ text: 'delete the tmp folder' }, () => { drafts.set('t', EMPTY); });
    expect([api.send.mock.calls.length, said()]).toEqual([0, null]);
    await sentThen({ text: 'delete the tmp folder' }, () => { drafts.set('t', { text: 'delete' }); });
    expect(said()).toEqual(mended);
    drafts.set('t', EMPTY);
    expect(said()).toBeNull();
    // How a picture looks is no change of it.
    await sentThen({ text: 'What is this?', images: [picture] }, () => { drafts.set('t', { images: [{ ...picture, thumb: 'data:,' }] }); });
    expect([api.send.mock.calls.length, said()]).toEqual([1, null]);
  });

  test('what was on its way when it was sent goes with it, wherever that is put; what is given later is of the next one', async () => {
    const other = { ...picture, path: '/p/b.png' }, ends: (() => void)[] = [];
    /** Something on its way; it does that to the field. */
    const comes = (does: () => void) => { drafts.expects('t', new Promise<void>((end) => { ends.push(end); }), () => { does(); return true; }); }, there = async (n: number) => { ends[n]!(); await Promise.resolve(); await Promise.resolve(); };
    const puts = (at: number, put: string) => { const { text } = drafts.get('t'); drafts.set('t', { text: text.slice(0, at) + put + text.slice(at) }); };
    const sent = () => api.send.mock.lastCall![1];
    // A file and a picture out of a web page, dropped together.
    drafts.set('t', { text: 'Look at this' });
    comes(() => { drafts.set('t', { images: [picture] }); puts(12, ' @notes.md '); });
    let going = [sending.send('t')];
    drafts.set('t', { text: 'Look at this and' });
    await there(0);
    await Promise.all(going);
    expect([sent(), drafts.get('t')]).toEqual([words('Look at this @notes.md ', [picture]), of({ text: ' and' })]);
    // In the middle of a line for the shell; and one more after that Enter.
    drafts.set('t', { ...EMPTY, text: 'open  now', shell: true });
    comes(() => { puts(5, '/p/a.png'); });
    going = [sending.send('t')];
    comes(() => { drafts.set('t', { images: [other] }); });
    going.push(sending.send('t'));
    await there(1);
    await going[0];
    expect([sent(), drafts.get('t').text]).toEqual([{ text: 'open /p/a.png now', as: 'shell', images: [] }, '']);
    await there(2);
    await going[1];
    expect([api.send.mock.calls.length, drafts.get('t').images]).toEqual([2, [other]]);
    // Put behind words of the next one, it isn't where it was meant to be.
    drafts.set('t', { ...EMPTY, text: 'Look at' });
    comes(() => { puts(12, '@notes.md'); });
    const last = sending.send('t');
    drafts.set('t', { text: 'Look at this' });
    await there(3);
    await last;
    expect([api.send.mock.calls.length, drafts.get('t').text, said()]).toEqual([2, 'Look at this@notes.md', mended]);
  });

  test('without a picture that was on its way, and can’t be there, it isn’t sent', async () => {
    drafts.set('t', { text: 'What is this?' });
    drafts.expects('t', Promise.resolve(), () => false);
    await sending.send('t');
    expect([api.send.mock.calls.length, drafts.get('t').text, said()]).toEqual([0, 'What is this?', { act: 'send', why: 'image' }]);
    await sending.send('t');
    expect([api.send.mock.lastCall, said()]).toEqual([['t', words('What is this?')], null]);
  });

  test('a text no message can hold stays in the field, and it is said why', async () => {
    const long = { n: 1, text: `${'x'.repeat(MOST_TEXT)}` }, d = { text: 'a [Pasted text #1]', pastes: [long] };
    drafts.set('t', d);
    await sending.send('t');
    expect([api.send.mock.calls.length, drafts.get('t').text, said()]).toEqual([0, 'a [Pasted text #1]', { act: 'send', why: 'long' }]);
    // As long as one can be.
    drafts.set('t', { text: '[Pasted text #1]' });
    await sending.send('t');
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  test('one that didn’t go in is in the field again as it was, and it is said why until something is written', async () => {
    const d = of({ text: `Why?\n${LOG}`, pastes: [log], images: [picture] });
    answers({ send: { ok: false, why: 'changed', key: 'k1' }, takeBack: { ok: true, message: words(`Why?\n«${log.text}»`, [picture]) } });
    drafts.set('t', d);
    await sending.send('t');
    expect(api.takeBack.mock.calls).toEqual([['t', 'k1']]);
    expect([drafts.get('t'), said()]).toEqual([d, { act: 'send', why: 'changed' }]);
    drafts.set('t', { text: `Why??\n${LOG}` });
    expect(said()).toBeNull();
  });

  test('what is said is over for good once the field changes: with the same words in it again, nothing is', async () => {
    const drawn = { ...picture, thumb: 'data:image/webp;base64,AA' };
    /** Something is written after it, and taken away again. */
    const changes = () => { const is = drafts.get('t'); drafts.set('t', { text: `${is.text}?` }); const then = said(); drafts.set('t', is); return [then, said()]; };
    answers({ stop: null, send: null });
    for (const does of [() => sending.stop('t', 'stop'), () => sending.takeBack('t', 'k1'), () => sending.send('t')]) {
      drafts.set('t', { text: 'continue', images: [picture] });
      await does();
      const its = said();
      expect(its).not.toBeNull();
      // How a picture looks comes when it is drawn: nobody wrote that.
      drafts.set('t', { images: [drawn] });
      expect([said(), changes()]).toEqual([its, [null, null]]);
    }
    // It went after all: written once more, it is another one.
    await sending.send('t');
    expect(said()).toEqual({ act: 'send', why: 'lost' });
    answers({ send: { ok: true, waits: null } });
    await sending.send('t');
    drafts.set('t', { text: 'continue', images: [picture] });
    expect([api.send.mock.calls.length, said()]).toEqual([3, null]);
    // What another terminal's field holds is nothing to it; and one can be told that it is over.
    answers({ stop: null });
    await sending.stop('t', 'stop');
    drafts.set('u', { text: 'continue' });
    expect(said()).toEqual({ act: 'stop', why: 'lost' });
    sending.hush('t');
    expect(said()).toBeNull();
    // Said twice of one field, then of the next: the first has no part in that.
    has = { all: [], whole: true };
    drafts.set('t', { text: '/tidy', images: [] });
    await sending.send('t');
    await sending.send('t');
    drafts.set('t', { text: '/tidy up', images: [picture] });
    await sending.send('t');
    drafts.set('t', { images: [drawn] });
    expect(said()).toEqual({ act: 'send', why: 'unknown' });
  });

  test('with something new in the field it stays in its row, and so does one that may be there already', async () => {
    answers({ send: { ok: false, why: 'silent', key: 'k1' } });
    drafts.set('t', { text: 'First' });
    const going = sending.send('t');
    drafts.set('t', { text: 'And' });
    await going;
    expect([api.takeBack.mock.calls.length, drafts.get('t').text, said()]).toEqual([0, 'And', null]);
    for (const why of ['typed', 'unsure'] as const) {
      answers({ send: { ok: false, why, key: 'k2' } });
      drafts.set('t', EMPTY);
      drafts.set('t', { text: 'Again' });
      await sending.send('t');
      expect([api.takeBack.mock.calls.length, drafts.get('t')]).toEqual([0, EMPTY]);
    }
  });

  test('what is written while it comes back stays, after it', async () => {
    answers({ send: { ok: false, why: 'changed', key: 'k1' } });
    api.takeBack.mockImplementation(async () => { drafts.set('t', { text: 'And' }); return { ok: true, message: words('First') }; });
    drafts.set('t', { text: 'First' });
    await sending.send('t');
    expect([drafts.get('t').text, said()]).toEqual(['First\nAnd', { act: 'send', why: 'changed' }]);
  });

  test('not taken back, it is in its row still', async () => {
    answers({ send: { ok: false, why: 'silent', key: 'k1' }, takeBack: { ok: false, why: 'went' } });
    drafts.set('t', { text: 'First' });
    await sending.send('t');
    expect([drafts.get('t'), said()]).toEqual([EMPTY, null]);
  });

  test('nobody took it: it is back, before what was written since', async () => {
    const d = of({ text: `See ${LOG}`, pastes: [log] });
    for (const no of [async () => null, async () => { throw new Error('gone'); }]) {
      api.send.mockImplementation(no);
      drafts.set('t', EMPTY);
      drafts.set('t', d);
      await sending.send('t');
      expect([drafts.get('t'), said()]).toEqual([d, { act: 'send', why: 'lost' }]);
      const again = sending.send('t');
      drafts.set('t', { text: 'And' });
      await again;
      expect(drafts.get('t')).toEqual(of({ text: `See ${LOG}\nAnd`, pastes: [log] }));
    }
  });

  test('refused at the door, there being too much there already: it is back too, and nothing is there to be asked for', async () => {
    const d = of({ text: `See ${LOG}`, pastes: [log] });
    answers({ send: { ok: false, why: 'full' } });
    drafts.set('t', d);
    const sent = sending.send('t');
    drafts.set('t', { text: 'And' });
    await sent;
    expect([drafts.get('t'), said(), api.takeBack.mock.calls]).toEqual([of({ text: `See ${LOG}\nAnd`, pastes: [log] }), { act: 'send', why: 'full' }, []]);
    // Nor is what was given from around the field.
    drafts.set('t', { text: 'And' });
    expect([await sending.command('t', '/model'), await sending.tell('t', 'Try again', () => {}), api.takeBack.mock.calls]).toEqual([false, false, []]);
    expect([drafts.get('t').text, said()]).toEqual(['And', { act: 'send', why: 'full' }]);
  });
});

describe('and back', () => {
  test('a message taken back is in the field, before what is written there', async () => {
    answers({ takeBack: { ok: true, message: words('Use tabs') } });
    expect(await sending.takeBack('t', 'k1')).toBe(true);
    expect([api.takeBack.mock.lastCall, drafts.get('t')]).toEqual([['t', 'k1'], of({ text: 'Use tabs' })]);
    answers({ takeBack: { ok: true, message: { text: 'npm test', as: 'shell', images: [] } } });
    await sending.takeBack('t', 'k2');
    expect(drafts.get('t')).toEqual(of({ text: '!npm test\nUse tabs' }));
    drafts.set('t', EMPTY);
    await sending.takeBack('t', 'k2');
    expect(drafts.get('t')).toEqual(of({ text: 'npm test', shell: true }));
  });

  test('a command doesn’t take what is written there for its own words', async () => {
    answers({ takeBack: { ok: true, message: { text: '/compact', as: 'command', images: [] } } });
    drafts.set('t', { text: 'Use tabs' });
    await sending.takeBack('t', 'k1');
    expect(drafts.get('t')).toEqual(of({ text: 'Use tabs\n/compact' }));
    drafts.set('t', EMPTY);
    await sending.takeBack('t', 'k1');
    expect(drafts.get('t')).toEqual(of({ text: '/compact' }));
  });

  test('one written here comes back with its pastes folded, as it was written', async () => {
    const d = of({ text: `Why?\n${LOG}`, pastes: [log] });
    drafts.set('t', d);
    await sending.send('t');
    answers({ takeBack: { ok: true, message: words(`Why?\n«${log.text}»`) } });
    await sending.takeBack('t', 'k1');
    expect(drafts.get('t')).toEqual(d);
  });

  test('one from elsewhere, too: with what was pasted in it known, and folded where it is long', async () => {
    answers({ takeBack: { ok: true, message: words(`Why?\n«${log.text}»\nor «${some.text}»`) } });
    await sending.takeBack('t', 'k1');
    expect(drafts.get('t')).toEqual(of({ text: `Why?\n${LOG}\nor ${some.text}`, pastes: [log, some] }));
  });

  test('of all those written here it is the one that comes back: its text, its kind, its pictures', async () => {
    const pasted = of({ text: LOG, pastes: [log] }), other = { ...picture, name: 'other.png' };
    const all: Draft[] = [of({ text: log.text }), pasted, of({ text: LOG, pastes: [log], shell: true }), of({ text: LOG, pastes: [log], images: [picture] }), of({ text: 'Then' })];
    for (const d of all) { drafts.set('t', d); await sending.send('t'); }
    const back = async (message: Written) => { answers({ takeBack: { ok: true, message } }); drafts.set('t', EMPTY); await sending.takeBack('t', 'k'); return drafts.get('t'); };
    // The same text typed and then pasted: as it was written last.
    expect(await back(words(log.text))).toEqual(pasted);
    expect(await back({ ...words(log.text), as: 'shell' })).toEqual(all[2]);
    expect(await back(words(log.text, [picture]))).toEqual(all[3]);
    expect(await back(words('Then'))).toEqual(all[4]);
    // Written in another window, or before Atelier started again.
    expect(await back(words('From there', [other]))).toEqual(of({ text: 'From there', images: [other] }));
    // Typed after it was pasted, too.
    drafts.set('t', of({ text: log.text }));
    await sending.send('t');
    expect(await back(words(log.text))).toEqual(of({ text: log.text }));
  });

  test('of the same words sent with other pictures, or by another session, it is its own pictures that come back', async () => {
    const [cart, checkout] = ['cart', 'checkout'].map((name) => ({ path: `/p/${name}.png`, name: `${name}.png`, thumb: 'data:image/webp;base64,AA' }));
    const back = async (id: string, message: Written) => { answers({ takeBack: { ok: true, message } }); drafts.set(id, EMPTY); await sending.takeBack(id, 'k'); return drafts.get(id); };
    for (const text of ['And this one?', '', `And this one? ${LOG}`]) {
      const pastes = text.includes(LOG) ? [log] : [], m = (its: Written['images'][number]): Written => (pastes.length > 0 ? words(`And this one? «${log.text}»`, [its]) : words(text, [its]));
      for (const [id, its] of [['t', cart!], ['t', checkout!], ['u', checkout!]] as const) { drafts.set(id, of({ text, pastes, images: [its] })); await sending.send(id); }
      expect(await back('t', m(cart!))).toEqual(of({ text, pastes, images: [cart!] }));
      expect(await back('t', m(checkout!))).toEqual(of({ text, pastes, images: [checkout!] }));
    }
  });

  test('one that can’t be told again from what was sent comes back as it was written, however much was sent by others since', async () => {
    const third = { ...log, n: 3 }, d = of({ text: 'See [Pasted text #3 +42 lines]', pastes: [third] }), many = async (id: string, n: number, its: (i: number) => Draft) => { for (let i = 0; i < n; i++) { drafts.set(id, its(i)); await sending.send(id); } };
    const back = async (message: Written) => { answers({ takeBack: { ok: true, message } }); drafts.set('t', EMPTY); await sending.takeBack('t', 'k'); return drafts.get('t'); };
    drafts.set('t', of({ text: ' exit\n' }));
    await sending.send('t');
    drafts.set('t', d);
    await sending.send('t');
    // Neither what another session sends, nor what is told by its words alone, takes its place.
    await many('u', 60, (i) => of({ text: `${i} [Pasted text #3 +42 lines]`, pastes: [third] }));
    await many('t', 60, (i) => of({ text: `${i}` }));
    expect([await back(words(`See «${log.text}»`)), await back({ text: '/exit', as: 'command', images: [] })]).toEqual([d, of({ text: ' exit\n' })]);
    // Sent in two ways, and by another session in a third: each with its own pictures.
    for (const [id, n, its] of [['t', 5, 'cart'], ['t', 6, 'checkout'], ['u', 7, 'cart']] as const) { drafts.set(id, of({ text: `See [Pasted text #${n} +42 lines]`, pastes: [{ ...log, n }], images: [{ ...picture, path: `/p/${its}.png` }] })); await sending.send(id); }
    expect([(await back(words(`See «${log.text}»`, [{ ...picture, path: '/p/cart.png' }]))).text, (await back(words(`See «${log.text}»`, [{ ...picture, path: '/p/checkout.png' }]))).text]).toEqual(['See [Pasted text #5 +42 lines]', 'See [Pasted text #6 +42 lines]']);
    // Of its own, the last ones.
    await many('t', 20, (i) => of({ text: `${i} [Pasted text #3 +42 lines]`, pastes: [third] }));
    expect([(await back(words(`0 «${log.text}»`))).text, (await back(words(`See «${log.text}»`))).text]).toEqual(['0 [Pasted text #3 +42 lines]', `See ${LOG}`]);
  });

  test('asked for twice it comes back once, and nothing is said of it', async () => {
    const ends: ((r: Taken) => void)[] = [];
    api.takeBack.mockImplementation(() => new Promise((ok) => { ends.push(ok); }));
    const both = [sending.takeBack('t', 'k1'), sending.takeBack('t', 'k1')];
    expect([api.takeBack.mock.calls.length, sending.taking.get('t'), sending.taking.get('u')]).toEqual([1, ['k1'], undefined]);
    ends[0]!({ ok: true, message: words('Use tabs') });
    expect([await Promise.all(both), drafts.get('t').text, said(), sending.taking.get('t')]).toEqual([[true, false], 'Use tabs', null, undefined]);
    // Another one is no such thing, nor is the same one later on.
    const others = [sending.takeBack('t', 'k2'), sending.takeBack('t', 'k3')];
    expect([api.takeBack.mock.calls.length, sending.taking.get('t')]).toEqual([3, ['k2', 'k3']]);
    ends[1]!({ ok: false, why: 'menu' });
    await others[0];
    expect(sending.taking.get('t')).toEqual(['k3']);
    ends[2]!({ ok: false, why: 'menu' });
    await others[1];
    void sending.takeBack('t', 'k2');
    expect(api.takeBack).toHaveBeenCalledTimes(4);
    // Nor is one that comes back by itself taken once more: it didn't go in.
    answers({ send: { ok: false, why: 'changed', key: 'k5' } });
    drafts.set('t', { text: 'Fix it' });
    const going = sending.send('t');
    await vi.waitFor(() => { expect(api.takeBack).toHaveBeenCalledTimes(5); });
    expect(await sending.takeBack('t', 'k5')).toBe(false);
    ends.at(-1)!({ ok: true, message: words('Fix it') });
    await going;
    expect([api.takeBack.mock.calls.length, drafts.get('t').text, said()]).toEqual([5, 'Fix it', { act: 'send', why: 'changed' }]);
  });

  test('one that can’t be taken back says why, unless it has gone in', async () => {
    answers({ takeBack: { ok: false, why: 'menu' } });
    expect(await sending.takeBack('t', 'k1')).toBe(false);
    expect(said()).toEqual({ act: 'back', why: 'menu' });
    answers({ takeBack: { ok: false, why: 'went' } });
    await sending.takeBack('t', 'k1');
    expect(said()).toEqual({ act: 'back', why: 'went' });
    answers({ takeBack: null });
    await sending.takeBack('t', 'k1');
    expect(said()).toEqual({ act: 'back', why: 'lost' });
  });

  test('a stop gives back the message Claude had said nothing to, where the field has room for it', async () => {
    answers({ stop: { ok: true, key: 'k1' }, takeBack: { ok: true, message: words('Fix it') } });
    await sending.stop('t', 'stop');
    expect([api.stop.mock.lastCall, api.takeBack.mock.lastCall, drafts.get('t').text, said()]).toEqual([['t', 'stop'], ['t', 'k1'], 'Fix it', null]);
    api.takeBack.mockClear();
    await sending.stop('t', 'send');
    expect([api.stop.mock.lastCall, api.takeBack.mock.calls.length, drafts.get('t').text]).toEqual([['t', 'send'], 0, 'Fix it']);
  });

  test('a stop that didn’t come through says why; where there was nothing to stop, nothing', async () => {
    const after = async (r: Halted | null) => { answers({ stop: r }); await sending.stop('t', 'stop'); return said(); };
    expect(await after({ ok: false, why: 'silent' })).toEqual({ act: 'stop', why: 'silent' });
    expect(await after({ ok: false, why: 'idle' })).toBeNull();
    expect(await after(null)).toEqual({ act: 'stop', why: 'lost' });
    expect(await after({ ok: true, stays: true })).toEqual({ act: 'stop', why: 'stays' });
    expect(await after({ ok: true })).toBeNull();
  });
});

describe('the permission mode', () => {
  const changing = () => sending.changing.get('t');
  afterEach(() => { vi.useRealTimers(); });

  test('is changed by main; until the chosen one is told it is on its way', async () => {
    vi.useFakeTimers();
    let done = (_: Moded | null): void => {};
    api.mode.mockImplementation(() => new Promise((ok) => { done = ok; }));
    answers({ stop: { ok: false, why: 'silent' } });
    await sending.stop('t', 'stop');
    const change = sending.mode('t', 'plan');
    // What was said before isn't about this.
    expect([api.mode.mock.calls, changing(), said()]).toEqual([[['t', 'plan']], { to: 'plan', is: 'going' }, null]);
    done({ ok: true });
    expect([await change, changing(), said()]).toEqual([true, { to: 'plan', is: 'done' }, null]);
    // Its own report is a little behind the answer; and it may be another by then.
    await vi.advanceTimersByTimeAsync(1000);
    expect(changing()).toBeUndefined();
  });

  test('not changed, it says why and which one was wanted; a later choice isn’t undone by an earlier one’s end', async () => {
    vi.useFakeTimers();
    for (const r of [{ ok: false, why: 'request', from: 'default' }, { ok: false, why: 'not-offered', from: null }, { ok: false, why: 'busy' }] as const) {
      answers({ mode: r });
      expect([await sending.mode('t', 'auto'), sending.notices.get('t')]).toMatchObject([false, { act: 'mode', why: r.why, to: 'auto', from: (r as { from?: string | null }).from ?? null, of: EMPTY }]);
      // What it went through is told a little behind the answer, too: none of that is where it was to be.
      expect(changing()).toEqual({ to: 'auto', is: 'not' });
      await vi.advanceTimersByTimeAsync(1000);
      expect(changing()).toBeUndefined();
    }
    answers({ mode: null });
    await sending.mode('t', 'auto');
    expect(said()).toEqual({ act: 'mode', why: 'lost' });
    api.mode.mockImplementation(async () => { throw new Error('gone'); });
    await sending.mode('t', 'plan');
    expect(said()).toEqual({ act: 'mode', why: 'lost' });
    answers({ mode: { ok: true } });
    await sending.mode('t', 'plan');
    await vi.advanceTimersByTimeAsync(200);
    await sending.mode('t', 'auto');
    await vi.advanceTimersByTimeAsync(200);
    expect(changing()).toEqual({ to: 'auto', is: 'done' });
    // Chosen while the one before is still going, it is the one that counts.
    const ends: ((r: Moded | null) => void)[] = [];
    api.mode.mockImplementation(() => new Promise((ok) => { ends.push(ok); }));
    const both = [sending.mode('t', 'plan'), sending.mode('t', 'default')];
    ends[0]!({ ok: false, why: 'silent', from: 'auto' });
    expect([await both[0], changing(), said()]).toEqual([false, { to: 'default', is: 'going' }, null]);
    ends[1]!({ ok: true });
    expect([await both[1], changing(), said()]).toEqual([true, { to: 'default', is: 'done' }, null]);
  });

  test('a message sent while it changes goes once it is the one chosen, and doesn’t where it isn’t', async () => {
    const order: string[] = [], ends: ((r: Moded | null) => void)[] = [];
    api.mode.mockImplementation((_: string, to: string) => { order.push(to); return new Promise((ok) => { ends.push(ok); }); });
    api.send.mockImplementation(async (_: string, m: Written) => { order.push(m.text); return { ok: true, waits: null }; });
    drafts.set('t', { text: 'Clean it all up' });
    void sending.mode('t', 'default');
    const going = sending.send('t');
    await Promise.resolve();
    expect([order, drafts.get('t').text]).toEqual([['default'], 'Clean it all up']);
    ends[0]!({ ok: true });
    await going;
    expect([order, drafts.get('t')]).toEqual([['default', 'Clean it all up'], EMPTY]);

    drafts.set('t', { text: 'And this' });
    void sending.mode('t', 'plan');
    const other = sending.send('t');
    ends[1]!({ ok: false, why: 'silent' });
    await other;
    expect([order.length, drafts.get('t').text, said()]).toEqual([3, 'And this', { act: 'mode', why: 'silent' }]);
    // Another session's is none of its business.
    void sending.mode('u', 'plan');
    ends[2]!({ ok: false, why: 'silent' });
    drafts.set('v', { text: 'Go on' });
    await sending.send('v');
    expect(order.at(-1)).toBe('Go on');
  });

  test('not changed, that is said for as long as nothing goes to Claude: whatever is written meanwhile', async () => {
    vi.useFakeTimers();
    const not = { act: 'mode', why: 'silent' };
    answers({ mode: { ok: false, why: 'silent', from: 'default' }, stop: { ok: true } });
    drafts.set('t', { text: 'Clean it' });
    await sending.mode('t', 'plan');
    drafts.set('t', { text: 'Clean it all' });
    await sending.stop('t', 'stop');
    expect(said()).toEqual(not);
    // An Enter that comes as it is said was for the other mode: nobody has read it yet.
    await vi.advanceTimersByTimeAsync(1200);
    await sending.send('t');
    expect([api.send.mock.calls.length, drafts.get('t').text, said()]).toEqual([0, 'Clean it all', not]);
    // Later on it goes, whatever the mode is: that has been said.
    await vi.advanceTimersByTimeAsync(400);
    drafts.set('t', { text: 'Clean it all up' });
    expect(said()).toEqual(not);
    await sending.send('t');
    expect([api.send.mock.lastCall, said()]).toEqual([['t', words('Clean it all up')], null]);
    // Another that is chosen is another matter.
    await sending.mode('t', 'plan');
    answers({ mode: { ok: true } });
    await sending.mode('t', 'auto');
    expect(said()).toBeNull();
    drafts.set('t', { text: 'And this' });
    await sending.send('t');
    expect(api.send.mock.lastCall).toEqual(['t', words('And this')]);
  });

  test('the next one has no name before Claude Code tells it: none is said to be on its way, and a message waits for it all the same', async () => {
    const ends: ((r: Moded | null) => void)[] = [];
    api.mode.mockImplementation(() => new Promise((ok) => { ends.push(ok); }));
    const both = [sending.mode('t', 'plan'), sending.mode('t', null)];
    expect([api.mode.mock.calls, changing()]).toEqual([[['t', 'plan'], ['t', null]], undefined]);
    drafts.set('t', { text: 'Go on' });
    const sent = sending.send('t');
    ends[0]!({ ok: true });
    expect([await both[0], changing(), api.send.mock.calls.length]).toEqual([true, undefined, 0]);
    ends[1]!({ ok: true });
    await sent;
    expect([await both[1], changing(), api.send.mock.calls.length]).toEqual([true, undefined, 1]);
    answers({ mode: { ok: false, why: 'menu', from: 'plan' } });
    expect([await sending.mode('t', null), sending.notices.get('t'), changing()]).toEqual([false, { act: 'mode', why: 'menu', of: EMPTY, at: expect.any(Number) }, undefined]);
  });
});

test('a plan that went on in another mode is told with the one that was chosen', () => {
  sending.unlike('t', 'auto');
  expect(sending.notices.get('t')).toEqual({ act: 'mode', why: 'other', to: 'auto', of: drafts.get('t'), at: expect.any(Number) });
});

describe('what is written in the terminal', () => {
  test('is offered, and taken when asked for: after what is in the field', async () => {
    answers({ draft: { text: 'fix the tests', shell: false } });
    await sending.look('t');
    expect([api.draft.mock.lastCall, sending.offers.get('t')]).toEqual([['t', false], { text: 'fix the tests', shell: false }]);
    drafts.set('t', { text: 'Please' });
    await sending.take('t');
    expect([api.draft.mock.lastCall, drafts.get('t').text, sending.offers.get('t')]).toEqual([['t', true], 'Please\nfix the tests', undefined]);
    answers({ draft: { text: 'npm test', shell: true } });
    drafts.set('t', EMPTY);
    await sending.take('t');
    expect(drafts.get('t')).toEqual(of({ text: 'npm test', shell: true }));
  });

  test('gone meanwhile, or one that only the terminal can send: the field is as it was', async () => {
    drafts.set('t', { text: 'Please' });
    answers({ draft: { text: null, shell: false } });
    await sending.look('t');
    expect(sending.offers.get('t')).toEqual({ text: null, shell: false });
    await sending.take('t');
    expect([drafts.get('t').text, sending.offers.get('t')]).toEqual(['Please', { text: null, shell: false }]);
    answers({ draft: null });
    await sending.take('t');
    expect([drafts.get('t').text, sending.offers.get('t')]).toEqual(['Please', undefined]);
    // Nobody can tell.
    api.draft.mockImplementation(async () => { throw new Error('gone'); });
    await sending.look('t');
    expect(sending.offers.get('t')).toBeUndefined();
  });

  test('a message sent leaves it there, and it isn’t offered any more', async () => {
    answers({ draft: { text: 'fix the tests', shell: false } });
    await sending.look('t');
    drafts.set('t', { text: 'Another thing' });
    await sending.send('t');
    expect(sending.offers.get('t')).toBeUndefined();
  });
});

test('that a command is given is told as it goes, with the field as it is from then on; words open nothing', async () => {
  const given: string[] = [];
  sending = new Sending(() => api as never, drafts, { of: () => has, ask: () => {} }, (id) => { given.push(`${id}: ${drafts.get(id).text}`); });
  drafts.set('t', of({ text: '/model' }));
  const going = sending.send('t');
  expect(given).toEqual(['t: ']);
  await going;
  drafts.set('t', of({ text: 'Fix it' }));
  await sending.send('t');
  has = { whole: true, all: [command('model')] };
  drafts.set('t', of({ text: '/nonesuch' }));
  await sending.send('t');
  drafts.set('t', of({ text: 'Half a message' }));
  await sending.command('t', '/login');
  expect(given).toEqual(['t: ', 't: Half a message']);
});

describe('a command given from around the field', () => {
  test('goes by itself: what is written there stays', async () => {
    drafts.set('t', { text: 'Half a message', images: [picture] });
    const d = drafts.get('t');
    expect(await sending.command('t', '/login')).toBe(true);
    expect([api.send.mock.calls, drafts.get('t') === d, said()]).toEqual([[['t', { text: '/login', as: 'command', images: [] }]], true, null]);
    // It waits for its turn, where the others do.
    answers({ send: { ok: true, waits: 'answer' } });
    expect([await sending.command('t', '/compact'), said()]).toEqual([true, null]);
  });

  test('that didn’t go in isn’t kept for later: it is said by its name', async () => {
    drafts.set('t', { text: 'Half a message' });
    answers({ send: { ok: false, why: 'menu', key: 'k1' } });
    expect(await sending.command('t', '/model')).toBe(false);
    expect([api.takeBack.mock.calls, said(), sending.notices.get('t')?.command, drafts.get('t').text]).toEqual([[['t', 'k1']], { act: 'send', why: 'menu' }, '/model', 'Half a message']);
    // The next one that goes says nothing of it.
    answers({ send: { ok: true, waits: null } });
    await sending.command('t', '/model');
    expect(said()).toBeNull();
    for (const lost of [async () => null, async () => { throw new Error('no'); }]) {
      api.send.mockImplementation(lost);
      expect([await sending.command('t', '/model'), said()]).toEqual([false, { act: 'send', why: 'lost' }]);
    }
  });

  test('that may be there after all stays in line, for the person to look first', async () => {
    for (const why of ['typed', 'unsure'] as const) {
      answers({ send: { ok: false, why, key: 'k1' } });
      expect([await sending.command('t', '/model'), said()]).toEqual([false, null]);
    }
    expect(api.takeBack).not.toHaveBeenCalled();
  });
});

describe('words said from around the field', () => {
  test('go by themselves, and once however often they are asked for: what is written there stays', async () => {
    drafts.set('t', { text: 'Half a message', images: [picture] });
    const d = drafts.get('t');
    let went!: (r: Said) => void;
    api.send.mockImplementationOnce(() => new Promise<Said>((ok) => { went = ok; }));
    const goes = vi.fn(), both = [sending.tell('t', 'Try again', goes), sending.tell('t', 'Try again', goes)];
    expect(goes).toHaveBeenCalledTimes(1);
    expect(await both[1]).toBe(false);
    went({ ok: true, waits: null });
    expect([await both[0], api.send.mock.calls, drafts.get('t') === d, said()]).toEqual([true, [['t', words('Try again')]], true, null]);
    expect(await sending.tell('t', 'Try again', goes)).toBe(true);
  });

  test('go in the mode that was chosen, or not at all', async () => {
    let there!: (r: Moded) => void;
    api.mode.mockImplementationOnce(() => new Promise<Moded>((ok) => { there = ok; }));
    const goes = vi.fn(), change = sending.mode('t', 'plan'), told = sending.tell('t', 'Try again', goes);
    expect([sending.holds.get('t')?.by, api.send.mock.calls.length, goes.mock.calls.length]).toEqual(['mode', 0, 0]);
    there({ ok: true });
    await change;
    expect([await told, api.send.mock.calls.length, goes.mock.calls.length]).toEqual([true, 1, 1]);
    answers({ mode: { ok: false, why: 'silent', from: 'plan' } });
    const no = sending.mode('t', 'auto');
    expect([await sending.tell('t', 'Try again', goes), await no, api.send.mock.calls.length, said()]).toEqual([false, false, 1, { act: 'mode', why: 'silent' }]);
    // Nobody has read that yet.
    expect([await sending.tell('t', 'Try again', goes), api.send.mock.calls.length, goes.mock.calls.length]).toEqual([false, 1, 1]);
  });

  test('that didn’t go in aren’t kept for later: why is said', async () => {
    answers({ send: { ok: false, why: 'menu', key: 'k1' } });
    expect([await sending.tell('t', 'Try again', () => {}), api.takeBack.mock.calls, said(), sending.notices.get('t')?.command]).toEqual([false, [['t', 'k1']], { act: 'send', why: 'menu' }, undefined]);
  });
});
