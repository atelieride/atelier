import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { block, chatBox, ESC, T } from '../../../tests/support/chat-box';
import { pasted } from '../../../tests/support/pasted';
import { send, type Outgoing, type Sent } from './send';

const START = Date.parse('2026-12-29T18:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const settled = async <X,>(p: Promise<X>): Promise<X> => { await vi.runAllTimersAsync(); return p; };
type Box = ReturnType<typeof chatBox>;
const go = (c: Box, m: Partial<Outgoing> & { text: string }): Promise<Sent> => send(c.hand, T, { as: 'words', images: [], ...m });
const put = (c: Box, m: Partial<Outgoing> & { text: string }): Promise<Sent> => settled(go(c, m));
/** Nothing is left behind: no check held, no terminal kept. */
const letGo = (c: Box) => expect([c.claude.held, c.lock.hold(T), c.lock.release(T)]).toEqual([false, null, undefined]);
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;
const LONG = Array.from({ length: 900 }, (_, i) => `line ${i} of a long one`).join('\n');
const LOG = Array.from({ length: 40 }, (_, i) => `at step ${i}: ok`).join('\n'), TRACE = LOG.replaceAll('step', 'line');
/** The keys typed, first those that show whether they get to the box. */
const typed = (c: Box) => c.claude.got.filter((g) => !['hold', 'read', 'empty', 'fill', 'expect', 'free'].includes(g));
const keys = (c: Box) => typed(c).filter((g) => !['sign', 'signs', 'mark'].includes(g));

describe('a message from the chat', () => {
  it('is put in the box as it was written, read back, and sent with one Enter while the checks wait', async () => {
    const c = chatBox();
    expect(await put(c, { text: 'Add a test\nfor the cart' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text]).toEqual([['Add a test\nfor the cart'], '']);
    expect(c.claude.got.filter((g) => g !== 'read')).toEqual(['hold', 'empty', 'sign', 'fill', 'expect', 'Enter', 'free']);
    // Nothing was there before it: nothing is looked for after it.
    expect(c.claude.got.slice(-2)).toEqual(['Enter', 'free']);
    letGo(c);
  });

  it('that looks like a command goes as words, when there is none of that name', async () => {
    const c = chatBox();
    expect(await put(c, { text: '/nonesuch is what I typed' })).toEqual({ ok: true, waits: false });
    expect(await put(c, { text: '!important' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.shell]).toEqual([['/nonesuch is what I typed', '!important'], false]);
  });

  it('while Claude works it waits in Claude Code’s own line', async () => {
    const c = chatBox();
    c.claude.is('busy');
    expect(await put(c, { text: 'And the footer' })).toEqual({ ok: true, waits: true });
    expect([c.claude.line, c.claude.went]).toEqual([['And the footer'], []]);
  });

  it('while a context is compacted, or a command runs in the shell, Claude Code only says that the box was taken', async () => {
    const c = chatBox();
    c.claude.is('busy');
    c.claude.instead('enter', () => { c.claude.text = ''; c.said({ t: 'box', by: 'clear' }); });
    const sent = go(c, { text: 'And the footer' });
    await vi.advanceTimersByTimeAsync(150);
    expect(await Promise.race([sent, 'not yet'])).toBe('not yet');
    await vi.advanceTimersByTimeAsync(150);
    expect(await Promise.race([sent, 'not yet'])).toEqual({ ok: true, waits: true });
    letGo(c);
  });

  it('behind one of the shell’s that runs, with something of a person’s in line: when that ends as this one goes in, both do', async () => {
    for (const [as, its] of [['words', 'And then this'], ['shell', '!And then this']] as const) for (const first of ['First of all', '/context', '!ls']) {
      const c = chatBox();
      c.claude.runs('sleep 2', 12, true);
      c.claude.goesIn(first, first.startsWith('!') ? 'shell' : first.startsWith('/') ? 'command' : 'words');
      c.claude.before('enter', () => { setTimeout(() => c.claude.drains(), 100); });
      expect([first, await put(c, { text: 'And then this', as })]).toEqual([first, { ok: true, waits: true }]);
      expect([c.claude.went, c.claude.line, c.claude.text]).toEqual([[first, its], [], '']);
      letGo(c);
    }
  });

  it('two in a hurry go one after the other, in their order; one that can’t doesn’t stop the next', async () => {
    const c = chatBox();
    c.claude.instead('enter', () => {});
    const all = [go(c, { text: 'One' }), go(c, { text: 'Two' }), go(c, { text: 'Three' })];
    expect(await settled(Promise.all(all))).toEqual([{ ok: false, why: 'silent' }, { ok: true, waits: false }, { ok: true, waits: false }]);
    expect(c.claude.went).toEqual(['Two', 'Three']);
  });

  it('of more than ten thousand characters is shown by its beginning and its end, and goes whole', async () => {
    for (const late of [0, 2, 30]) for (const [m, went] of [[{ text: LONG }, LONG], [{ text: LONG, images: ['/tmp/a.png'] }, `[Image #1] ${LONG}`], [{ text: LONG, as: 'shell' }, `!${LONG}`], [{ text: `/tidy ${LONG}`, as: 'command' }, `/tidy ${LONG}`], [{ text: `/tidy ${LONG}`, as: 'command', images: ['/tmp/a.png'] }, `/tidy ${LONG} [Image #1]`]] as const) {
      const c = chatBox();
      c.claude.shortens = late;
      expect(await put(c, m)).toEqual({ ok: true, waits: false });
      expect([c.claude.went[0] === went, c.claude.went.length, c.claude.text]).toEqual([true, 1, '']);
      letGo(c);
    }
    // Of a version that puts a blank of its own before a picture.
    const its = chatBox();
    Object.assign(its.claude, { shortens: 2, spaced: true });
    expect([await put(its, { text: `/tidy ${LONG}`, as: 'command', images: ['/tmp/a.png'] }), its.claude.went[0] === `/tidy ${LONG}  [Image #1]`]).toEqual([{ ok: true, waits: false }, true]);
    letGo(its);
    // One that is a sign too short for that isn't waited for.
    const c = chatBox(), from = Date.now();
    expect(await settled(go(c, { text: LONG.slice(0, 9_999) }).then((r) => [r, Date.now() - from < 100]))).toEqual([{ ok: true, waits: false }, true]);
  });

  it('that long is never shortened in the middle of a sign, which Claude Code would lose: a blank before it, or after, moves the place', async () => {
    const family = '👨‍👩‍👧‍👦', x = (n: number) => 'x'.repeat(n);
    for (const text of ['👍'.repeat(6000), `a${'👍'.repeat(6000)}`, ...Array.from({ length: 12 }, (_, i) => `${x(489 + i)}${family}${x(9_500)}${family}${x(488 + i)}`)]) for (const images of [[], ['/tmp/a.png']]) {
      const c = chatBox();
      expect(await put(c, { text, images })).toEqual({ ok: true, waits: false });
      expect(c.claude.went[0]!.replace(/^\[Image #1\]/, '').trim() === text).toBe(true);
      // Of a command a blank before its name makes no words.
      const its = `/tidy ${text.slice(6)}`, d = chatBox();
      if (!text.startsWith('x')) continue;
      expect(await put(d, { text: its, as: 'command' })).toEqual({ ok: true, waits: false });
      expect(d.claude.went[0] === its).toBe(true);
    }
    // Where no sign is cut there is none.
    const c = chatBox();
    await put(c, { text: LONG });
    expect(c.claude.went[0] === LONG).toBe(true);
  });

  it('that long, by a Claude Code that shows it all', async () => {
    const c = chatBox();
    c.claude.shortens = null;
    expect(await put(c, { text: LONG })).toEqual({ ok: true, waits: false });
    expect(c.claude.went[0] === LONG).toBe(true);
  });

  it('the bridge is told it once: whole as well only where the box shows less of it', async () => {
    const c = chatBox(), told = vi.spyOn(c.claude, 'order');
    await put(c, { text: 'Add a test' });
    await put(c, { text: LONG });
    const [short, long] = told.mock.calls.flatMap(([m]) => (m.t === 'expect' ? [m] : []));
    expect([short!.text, short!.whole]).toEqual(['Add a test ', undefined]);
    expect([long!.text.length < 1100, long!.whole === `${LONG} `]).toEqual([true, true]);
  });

  it('with nothing in it isn’t one', async () => {
    const c = chatBox();
    expect(await put(c, { text: ' \u0007\n' })).toEqual({ ok: false, why: 'changed' });
    expect(c.claude.got).toEqual([]);
  });
});

describe('nothing is sent', () => {
  const none = (c: Box, box = '') => { expect([keys(c), c.claude.went, c.claude.line, c.claude.answered, c.claude.text]).toEqual([[], [], [], [], box]); letGo(c); };

  it('with a request or a menu open', async () => {
    for (const [what, why] of [['permission prompt', 'request'], ['input needed', 'request'], ['dialog open', 'menu']] as const) {
      const c = chatBox();
      c.claude.opens(what);
      await vi.runAllTimersAsync();
      expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why });
      expect(c.claude.got).toEqual(['hold', 'free']);
      none(c);
    }
  });

  it('when a request comes after the look: what was put there is taken out', async () => {
    for (const at of ['fill', 'expect'] as const) {
      const c = chatBox();
      c.claude.before(at, () => c.claude.opens('permission prompt'));
      expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'request' });
      none(c);
    }
  });

  it('while a scheduled prompt has the terminal, also one that comes meanwhile', async () => {
    const due: ScheduledPrompt = { id: 'p', terminalId: T, sessionId: 's1', projectRoot: '/p', title: 'Shop', text: 'Go on', at: START, ifBusy: 'wait', createdAt: START, status: 'armed', armedUntil: START };
    const c = chatBox();
    c.schedules.push(due);
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'schedule' });
    for (const at of ['empty', 'expect'] as const) {
      c.schedules.length = 0;
      c.claude.before(at, () => c.schedules.push(due));
      const from = Date.now();
      expect(await settled(go(c, { text: 'Go on' }).then((r) => [r, Date.now() - from < 100]))).toEqual([{ ok: false, why: 'schedule' }, true]);
      expect(typed(c)).toEqual(at === 'empty' ? [] : ['sign']);
      none(c);
    }
  });

  it('to another session than the one it was written for', async () => {
    const c = chatBox();
    c.claude.before('expect', () => c.session('s2'));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'gone' });
    none(c);
  });

  it('when the box doesn’t hold what was written', async () => {
    const c = chatBox();
    c.claude.before('fill', () => { setTimeout(() => { c.claude.text += ' x'; }, 0); });
    // Somebody typed there between the two.
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    none(c, 'x');
    const d = chatBox();
    d.claude.instead('fill', () => { d.claude.text = 'Go'; return { text: 'Go' }; });
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    none(d);
  });

  it('when what is left out of a long one isn’t as much as it should be, nor when its end isn’t its own', async () => {
    for (const other of [LONG.replace('\nline 400 ', ' line 400 '), LONG.replace('899', '898')]) {
      const c = chatBox();
      c.claude.before('fill', () => { setTimeout(() => { c.claude.text = other; }, 0); });
      expect(await put(c, { text: LONG })).toEqual({ ok: false, why: 'changed' });
      expect([keys(c), c.claude.went]).toEqual([[], []]);
    }
  });

  it('where the bridge stops answering, at any step', async () => {
    for (const at of ['read', 'fill', 'expect'] as const) {
      const c = chatBox();
      c.claude.instead(at, () => {});
      expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'silent' });
      none(c);
    }
  });

  it('where it isn’t known whether the box took it: it is taken out once the bridge answers again', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.instead('fill', () => { c.claude.text = 'Go on '; });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'silent' });
    none(c, 'My own draft');
  });

  it('where its line is cut, at any step', async () => {
    for (const at of ['read', 'fill', 'expect'] as const) {
      const c = chatBox();
      c.claude.before(at, () => c.cut());
      expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'gone' });
      expect([keys(c), c.claude.went, c.lock.hold(T)]).toEqual([[], [], null]);
    }
  });
});

describe('while a person types in the terminal', () => {
  it('nothing is, over a draft that nobody can see to be words or a line for the shell', async () => {
    const c = chatBox();
    c.claude.shell = true;
    c.claude.text = 'ls -la';
    c.unreadable();
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'silent' });
    expect([c.claude.text, c.claude.shell, c.claude.got]).toEqual(['ls -la', true, ['hold', 'read', 'free']]);
    // There is nothing to put back in an empty one.
    c.claude.text = '';
    c.claude.shell = false;
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
  });

  it('it waits for them to be done', async () => {
    const c = chatBox();
    for (const x of 'mine') { c.types(x); await vi.advanceTimersByTimeAsync(300); }
    const from = Date.now();
    expect(await settled(go(c, { text: 'Go on' }).then((r) => [r, Date.now() - from > 1000]))).toEqual([{ ok: true, waits: false }, true]);
    expect([c.claude.went, c.claude.text]).toEqual([['Go on'], 'mine']);
  });

  it('nothing more is put there once they begin: what is there is taken out, and what they typed stays, behind their draft', async () => {
    for (const at of ['read', 'sign', 'fill', 'expect'] as const) for (const draft of ['', 'My own draft ']) {
      const c = chatBox();
      c.claude.text = draft;
      // Right after it was done: of that letter its answer says nothing.
      c.claude.instead(at, () => {
        if (at === 'fill' || at === 'sign') c.claude.text = at === 'fill' ? 'Go on ' : '\u200b';
        const { text } = c.claude;
        c.types('x');
        return { text };
      });
      const from = Date.now();
      expect([at, ...await settled(go(c, { text: 'Go on' }).then((r) => [r, Date.now() - from < 1000]))]).toEqual([at, { ok: false, why: 'changed' }, true]);
      expect([at, c.claude.went, c.claude.text, c.claude.got.filter((g) => g === 'Enter' || g === ESC)]).toEqual([at, [], `${draft}x`, []]);
      letGo(c);
    }
  });

  it('their Enter sends what is there, and then it isn’t sent again', async () => {
    const c = chatBox();
    c.claude.before('expect', () => queueMicrotask(() => c.types('\r')));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, keys(c), c.claude.text]).toEqual([['Go on'], ['Enter'], '']);
  });

  it('sent by an Enter of theirs before anybody could tell, it isn’t known to have gone in, nor not to', async () => {
    const c = chatBox();
    c.claude.instead('fill', () => { c.claude.text = 'Go on '; c.types('\r'); return { text: 'Go on ' }; });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'unsure' });
    expect([c.claude.went, keys(c)]).toEqual([['Go on'], ['Enter']]);
    // Nor by one that no window typed: a scheduled prompt's.
    const s = chatBox();
    s.claude.instead('fill', () => { s.claude.text = 'Go on '; s.claude.key('\r'); return { text: 'Go on ' }; });
    expect([await put(s, { text: 'Go on' }), s.claude.went]).toEqual([{ ok: false, why: 'unsure' }, ['Go on']]);
    // Of a box that they only emptied nothing more is known. One nobody touched has it still.
    const d = chatBox();
    d.claude.instead('fill', () => ({ text: 'Go no ' }));
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
  });

  it('between one part of the message and the next, it is theirs too, and nothing of the message stays', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft ';
    c.claude.before('paste', () => setTimeout(() => c.types('x'), 5));
    expect(await put(c, { text: 'What is this?', images: ['/tmp/a.png', '/tmp/b.png'] })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text, c.claude.pasted]).toEqual([[], 'My own draft x', ['/tmp/a.png']]);
    letGo(c);
    // Behind the first picture and its blank, and before the words.
    const d = chatBox();
    d.claude.before('paste', () => {});
    d.claude.before('paste', () => setTimeout(() => d.types('x'), 5));
    expect(await put(d, { text: 'What is this?', images: ['/tmp/a.png', '/tmp/b.png'] })).toEqual({ ok: false, why: 'changed' });
    expect([d.claude.went, d.claude.text]).toEqual([[], 'x']);
    // With something pasted among the words.
    const e = chatBox();
    e.claude.before('paste', () => setTimeout(() => e.types('x'), 2));
    expect(await put(e, pasted(`See: «${LOG}» and tell me`))).toEqual({ ok: false, why: 'changed' });
    expect([e.claude.went, e.claude.text]).toEqual([[], 'x']);
    // Before the box shows it, and before it is pasted.
    const g = chatBox();
    g.claude.before('paste', () => queueMicrotask(() => g.types('x')));
    expect(await put(g, pasted(`See: «${LOG}» and tell me`))).toEqual({ ok: false, why: 'changed' });
    expect([g.claude.went, g.claude.text]).toEqual([[], 'x']);
    const h = chatBox();
    h.claude.instead('fill', () => { h.claude.text = 'See: '; h.types('x'); return { text: 'See: ' }; });
    expect(await put(h, pasted(`See: «${LOG}» and tell me`))).toEqual({ ok: false, why: 'changed' });
    expect([h.claude.went, h.claude.text]).toEqual([[], 'x']);
    // Behind words that are there twice.
    const i = chatBox();
    i.claude.before('expect', () => i.types('x'));
    expect(await put(i, pasted(`Fix the cart «${LOG}» cart`))).toEqual({ ok: false, why: 'changed' });
    expect([i.claude.went, i.claude.text]).toEqual([[], 'x']);
    // What never comes isn't waited for.
    const f = chatBox();
    f.claude.instead('paste', () => { f.types('x'); });
    const from = Date.now();
    expect(await settled(go(f, { text: 'What is this?', images: ['/tmp/a.png'] }).then((r) => [r, Date.now() - from < 1500]))).toEqual([{ ok: false, why: 'changed' }, true]);
    expect(f.claude.text).toBe('x');
  });

  it('what they typed just then is put back whole', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft ';
    c.claude.instead('enter', () => {});
    // Before the box has it.
    c.claude.before('expect', () => setTimeout(() => { c.types(''); setTimeout(() => { c.claude.text += 'goes on'; }, 30); }, 1990));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'silent' });
    expect(c.claude.text).toBe('My own draft goes on');
    // As the message goes in: the box has it 30 ms later, or right after somebody read what is there.
    const d = chatBox();
    d.claude.text = 'My own draft ';
    d.claude.heard = () => {
      let there = false;
      const comes = () => { if (!there) { there = true; d.claude.text += 'goes on'; } };
      d.types('');
      setTimeout(comes, 30);
      d.claude.instead('read', () => { const { text } = d.claude; comes(); return { text }; });
    };
    expect([await put(d, { text: 'Go on' }), d.claude.text]).toEqual([{ ok: true, waits: false }, 'My own draft goes on']);
  });

  it('before a line for the shell is there, or as it comes: what they typed stays, and it isn’t run', async () => {
    const c = chatBox();
    c.claude.before('paste', () => queueMicrotask(() => c.types('x')));
    const from = Date.now();
    expect(await settled(go(c, { text: 'ls -la', as: 'shell' }).then((r) => [r, Date.now() - from < 600]))).toEqual([{ ok: false, why: 'changed' }, true]);
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([[], 'x', false]);
    const d = chatBox();
    d.claude.before('empty', () => {});
    d.claude.instead('empty', () => { d.claude.text = ''; d.types('x'); return { text: '' }; });
    expect(await put(d, { text: 'ls -la', as: 'shell' })).toEqual({ ok: false, why: 'changed' });
    expect([d.claude.went, d.claude.text, typed(d)]).toEqual([[], 'x', ['sign', 'x']]);
  });
});

describe('a view of Claude Code’s that has the keys', () => {
  it('is closed first: what is put in the box gets there, and its Enter wouldn’t', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.view = 'open';
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([typed(c), c.claude.went, c.claude.text]).toEqual([['sign', 'signs', ESC, 'sign', 'Enter', 'mark'], ['Go on'], 'My own draft']);
    letGo(c);
  });

  it('while Claude works too, where the screen shows no box: else an Esc would stop Claude', async () => {
    const c = chatBox();
    c.claude.is('busy');
    c.claude.view = 'open';
    expect(await put(c, { text: 'And the footer' })).toEqual({ ok: true, waits: true });
    expect([typed(c), c.claude.line]).toEqual([['sign', 'signs', ESC, 'sign', 'Enter'], ['And the footer']]);
    const d = chatBox();
    d.claude.is('busy');
    d.claude.text = 'My own draft';
    for (const its of ['sign', 'signs'] as const) d.claude.instead(its, () => {});
    expect(await put(d, { text: 'And the footer' })).toEqual({ ok: false, why: 'menu' });
    expect([typed(d), d.claude.line, d.claude.text]).toEqual([['sign', 'signs'], [], 'My own draft']);
  });

  it('that an Esc doesn’t close: nothing is sent, and no other key goes', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.view = 'stays';
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'menu' });
    expect([typed(c), c.claude.went, c.claude.text]).toEqual([['sign', 'signs', ESC, 'sign', 'signs'], [], 'My own draft']);
    letGo(c);
  });

  it('isn’t what letters beside the sign say: somebody types there, and an Esc would be one more key of theirs', async () => {
    for (const [there, left] of [['\u200ba ', 'a '], [' a\u200b', ' a'], ['a', 'a'], ['one two', 'one two']]) {
      const c = chatBox();
      c.claude.instead('sign', () => { c.claude.text = there!; });
      const from = Date.now();
      expect(await settled(go(c, { text: 'Go on' }).then((r) => [r, Date.now() - from < 100]))).toEqual([{ ok: false, why: 'changed' }, true]);
      expect([typed(c), c.claude.text]).toEqual([['sign'], left]);
      // What is there as it should be isn't put there again.
      expect(c.claude.got.includes('fill')).toBe(there !== left);
      letGo(c);
    }
    // In a view of Claude Code's they don't show at all.
    const c = chatBox();
    c.claude.view = 'open';
    c.claude.before('sign', () => c.types('q'));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    expect([typed(c), c.claude.view]).toEqual([['sign', 'q'], 'open']);
    // As its screen is looked at, while it works.
    const d = chatBox(), screen = d.claude.screen.bind(d.claude);
    d.claude.is('busy');
    d.claude.view = 'open';
    d.claude.screen = () => { d.types('q'); return screen(); };
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    expect([typed(d), d.claude.view]).toEqual([['sign', 'signs', 'q'], 'open']);
  });

  it('nor have vim’s other modes, where a letter is no word: the box is got to from them too', async () => {
    for (const [vim, its] of [['insert', ['sign']], ['normal', ['sign', 'signs']], ['visual', ['sign', 'signs', ESC, 'sign', 'signs']]] as const) {
      const c = chatBox();
      c.claude.vim = vim;
      expect([vim, await put(c, { text: 'Go on' })]).toEqual([vim, { ok: true, waits: false }]);
      expect([typed(c), c.claude.went, c.claude.text]).toEqual([[...its, 'Enter'], ['Go on'], '']);
    }
  });

  it('nor is the letter before the second sign anybody’s, where it is there alone for a moment', async () => {
    const c = chatBox();
    c.claude.instead('sign', () => {});
    c.claude.instead('signs', () => { c.claude.text = 'i'; setTimeout(() => { c.claude.text = 'i\u2060'; }, 50); });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([typed(c), c.claude.went, c.claude.text]).toEqual([['sign', 'signs', 'Enter'], ['Go on'], '']);
  });

  it('what showed it isn’t taken for anybody’s words where it got there after all', async () => {
    for (const [there, left] of [['\u200b', ''], ['\u200bi\u2060', ''], ['My own draft\u200bi\u2060', 'My own draft']] as const) {
      const c = chatBox();
      c.claude.text = there;
      expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
      expect([c.claude.went, c.claude.text]).toEqual([['Go on'], left]);
    }
  });

  it('isn’t closed over a request that comes meanwhile', async () => {
    const c = chatBox();
    c.claude.view = 'open';
    c.claude.before('sign', () => c.claude.opens('permission prompt'));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'request' });
    expect([typed(c), c.claude.answered]).toEqual([['sign'], []]);
  });
});

describe('who follows all that is typed there, and sees nothing of the box', () => {
  /** What a person typed there a while ago. */
  const wrote = async (c: Box, text: string) => { if (text) { c.types(text); await vi.advanceTimersByTimeAsync(2000); } };
  const ways: [string, Partial<Outgoing> & { text: string }, (c: Box) => void][] = [
    ['at rest', { text: 'Go on' }, () => {}],
    ['in line', { text: 'Go on' }, (c) => c.claude.works('Add a test')],
    ['a command', { text: '/effort high', as: 'command' }, () => {}],
    ['a line for the shell', { text: 'ls -la', as: 'shell' }, () => {}],
    ['words that are stopped', { text: 'exit' }, () => {}],
    ['closing a view first', { text: 'Go on' }, (c) => { c.claude.view = 'open'; }],
    ['where nothing gets to the box', { text: 'Go on' }, (c) => { c.claude.view = 'stays'; }],
    ['refused before its Enter', { text: 'Go on' }, (c) => c.claude.instead('expect', () => ({ why: 'free' }))]
  ];

  it('gets no key more once the session is over: a shell is there', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.before('fill', () => {});
    c.claude.before('fill', () => queueMicrotask(() => c.session(null)));
    await put(c, { text: 'Go on' });
    expect([c.claude.went, c.claude.text, typed(c)]).toEqual([['Go on'], 'My own draft', ['sign', 'Enter']]);
  });

  it('knows whether something is in it: behind a draft no scheduled prompt goes, and nothing waits for one that isn’t there', async () => {
    for (const draft of ['', 'My own draft']) for (const [name, m, first] of ways) {
      const c = chatBox();
      await wrote(c, draft);
      first(c);
      await put(c, m);
      expect([name, c.claude.text, c.counts()]).toEqual([name, draft, draft !== '']);
    }
  });

  it('is told of a draft that is back also as a scheduled prompt is about to go; never with a key on a request', async () => {
    const c = chatBox(), d = chatBox();
    await wrote(c, 'My own draft');
    c.claude.heard = () => c.schedules.push({ id: 'p', terminalId: T, sessionId: 's1', projectRoot: '/p', title: 'Shop', text: 'Go on', at: START, ifBusy: 'wait', createdAt: START, status: 'armed', armedUntil: Date.now() });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([c.claude.text, c.counts()]).toEqual(['My own draft', true]);
    await wrote(d, 'My own draft');
    // Told of before anything of it is drawn: the box can still be had.
    d.claude.heard = () => { d.claude.is('waiting', 'permission prompt'); };
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([d.claude.text, typed(d)]).toEqual(['My own draft', ['My own draft', 'sign', 'Enter']]);
  });
});

describe('after its Enter', () => {
  it('nothing in two seconds: it is taken out of the box, with no second Enter', async () => {
    for (const [m, typed] of [[{ text: 'Go on' }, []], [{ text: 'ls', as: 'shell' }, [paste('!ls ')]], [{ text: '', images: ['/tmp/a.png'] }, [paste('/tmp/a.png')]]] as const) {
      const c = chatBox();
      c.claude.instead('enter', () => {});
      expect(await put(c, m)).toEqual({ ok: false, why: 'silent' });
      expect([keys(c), c.claude.text, c.claude.went]).toEqual([[...typed, 'Enter'], '', []]);
      letGo(c);
    }
    const long = chatBox();
    long.claude.instead('enter', () => {});
    expect(await put(long, { text: LONG })).toEqual({ ok: false, why: 'silent' });
    expect([long.claude.text, long.claude.went]).toEqual(['', []]);
    // What a person does there meanwhile is no answer to it.
    const c = chatBox();
    c.claude.instead('enter', () => { c.said({ t: 'box', by: 'history' }); });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'silent' });
  });

  it('told of with not a word of its box: it went', async () => {
    const c = chatBox();
    c.claude.instead('enter', () => { c.claude.text = ''; c.said({ t: 'heard' }); });
    const from = Date.now();
    expect(await settled(go(c, { text: 'Go on' }).then((r) => [r, Date.now() - from < 1000]))).toEqual([{ ok: true, waits: false }, true]);
  });

  it('the box taken with not a word, by a Claude at rest: it can’t be told whether it went', async () => {
    const c = chatBox();
    c.claude.instead('enter', () => { c.claude.text = ''; c.said({ t: 'box', by: 'clear' }); });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'unsure' });
    // Nor when the bridge goes just then.
    const d = chatBox();
    d.claude.before('enter', () => d.cut());
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: false, why: 'unsure' });
    expect([...keys(c), ...keys(d)]).toEqual(['Enter', 'Enter']);
    letGo(c);
  });

  it('words that Claude Code takes for a command of its own are stopped, and nothing of them is left', async () => {
    for (const text of ['exit', ':q', '/clear is what I typed']) {
      const c = chatBox();
      c.claude.text = 'My own draft';
      expect(await put(c, { text })).toEqual({ ok: false, why: 'command' });
      expect([c.claude.went, c.claude.text]).toEqual([[], 'My own draft']);
    }
  });

  it('with something pasted in them too, at the first Enter: as words they would be the same', async () => {
    const c = chatBox();
    expect(await put(c, pasted(` /status is in «${LOG}»`))).toEqual({ ok: false, why: 'command' });
    expect([c.claude.went, c.claude.text, keys(c).filter((k) => k === 'Enter')]).toEqual([[], '', ['Enter']]);
  });

  it('nor do they go in line, where it would take them for one without a word when their turn comes: a path may', async () => {
    const c = chatBox();
    c.claude.is('busy');
    expect(await put(c, { text: '/clear is what I typed' })).toEqual({ ok: false, why: 'working' });
    expect([keys(c), c.claude.line, c.claude.text]).toEqual([[], [], '']);
    expect(await put(c, { text: '/usr/bin/env fails' })).toEqual({ ok: true, waits: true });
    expect(c.claude.line).toEqual(['/usr/bin/env fails']);
  });

  it('something else went in, and was stopped: what somebody typed stays in the box, without the message', async () => {
    const c = chatBox();
    c.claude.before('enter', () => { c.claude.text += 'and x'; });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text]).toEqual([[], 'and x']);
    letGo(c);
    const long = chatBox();
    long.claude.text = 'My own draft ';
    long.claude.before('enter', () => { long.claude.text = `see ${long.claude.text}and x`; });
    expect(await put(long, { text: LONG })).toEqual({ ok: false, why: 'changed' });
    expect([long.claude.went, long.claude.text]).toEqual([[], 'My own draft see  and x']);
    // What was changed in the middle of the message is no draft of anybody's: the message is in the chat.
    const e = chatBox();
    e.claude.before('enter', () => { e.claude.text = 'Go no '; });
    expect(await put(e, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    expect([e.claude.went, e.claude.text]).toEqual([[], '']);
    // Nor does a command come back: Claude Code doesn't put one it stopped in the box again.
    const d = chatBox();
    d.claude.before('enter', () => { d.claude.text += ' x'; });
    expect(await put(d, { text: '/effort high', as: 'command' })).toEqual({ ok: false, why: 'changed' });
    expect([d.claude.went, d.claude.text]).toEqual([[], '']);
  });
});

describe('what a person left in the terminal’s box', () => {
  it('is put aside for the message, and back after it', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft ';
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([['Go on'], 'My own draft ', false]);
    expect(await put(c, { text: '/effort high', as: 'command' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text]).toEqual([['Go on', '/effort high'], 'My own draft ']);
  });

  it('is put back also when the message isn’t sent, with what was typed there meanwhile', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft ';
    c.claude.instead('enter', () => {});
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'silent' });
    expect(c.claude.text).toBe('My own draft ');
    c.claude.before('enter', () => { c.claude.text += 'goes on'; });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    expect(c.claude.text).toBe('My own draft goes on');
    // Its blanks too, once the message went.
    c.claude.text = 'My own draft ';
    c.claude.before('enter', () => { setTimeout(() => { c.claude.text = 'goes on '; }, 11); });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect(c.claude.text).toBe('My own draft goes on ');
  });

  it('isn’t touched where nothing could be put in its place', async () => {
    const c = chatBox();
    c.claude.text = 'git sta';
    c.claude.shell = true;
    c.claude.instead('empty', () => ({ why: 'dialog' }));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'menu' });
    expect([c.claude.got, c.claude.text, c.claude.shell]).toEqual([['hold', 'read', 'empty', 'read', 'free'], 'git sta', true]);
    // Nor where it can't be emptied.
    const d = chatBox();
    d.claude.text = 'My own draft';
    d.claude.instead('empty', () => ({ text: d.claude.text }));
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: false, why: 'menu' });
    expect([typed(d), d.claude.text]).toEqual([[], 'My own draft']);
  });

  it('a command for the shell is one again, with nothing run', async () => {
    const c = chatBox();
    c.claude.text = 'git sta';
    c.claude.shell = true;
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([['Go on'], 'git sta', true]);
  });

  it('stays a command for the shell also where the same words couldn’t be sent', async () => {
    const c = chatBox();
    c.claude.text = 'ls ';
    c.claude.shell = true;
    c.claude.instead('enter', () => {});
    expect(await put(c, { text: 'ls' })).toEqual({ ok: false, why: 'silent' });
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([[], 'ls ', true]);
  });

  it('blanks alone are nobody’s draft', async () => {
    const c = chatBox();
    c.claude.text = '  ';
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect(c.claude.text).toBe('');
  });

  it('a long paste or a picture stays there, and nothing is sent: nobody could put them back', async () => {
    for (const text of ['look: [Pasted text #1 +39 lines]', '[Image #2] what is this?', '[...Truncated text #3 +430 lines...]']) {
      const c = chatBox();
      c.claude.text = text;
      expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'draft' });
      expect([c.claude.got, c.claude.text]).toEqual([['hold', 'read', 'free'], text]);
    }
  });

  it('is given to the chat where something opened over the box before it could go back', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.before('enter', () => { setTimeout(() => { c.claude.over = true; }, 12); });
    expect(await put(c, { text: '/config', as: 'command' })).toEqual({ ok: true, waits: false, left: 'My own draft' });
    const d = chatBox();
    d.claude.text = 'My own draft';
    d.claude.before('fill', () => {});
    d.claude.instead('fill', () => ({ why: 'dialog' }));
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: true, waits: false, left: 'My own draft' });
  });
});

describe('a command', () => {
  it('goes with its words', async () => {
    const c = chatBox();
    expect(await put(c, { text: '/usage', as: 'command' })).toEqual({ ok: true, waits: false });
    expect(await put(c, { text: '/tidy my cart.md\nand say so ', as: 'command' })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual(['/usage', '/tidy my cart.md\nand say so']);
  });

  it('that would become another is stopped', async () => {
    const c = chatBox();
    expect(await put(c, { text: '/cost', as: 'command' })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text]).toEqual([[], '']);
  });

  it('while Claude works runs at once or waits in line, whichever it is', async () => {
    const c = chatBox();
    c.claude.is('busy');
    expect(await put(c, { text: '/effort high', as: 'command' })).toEqual({ ok: true, waits: false });
    expect(await put(c, { text: '/compact', as: 'command' })).toEqual({ ok: true, waits: true });
    expect([c.claude.went, c.claude.line]).toEqual([['/effort high'], ['/compact']]);
  });

  it('that ends Claude Code has gone in as soon as the box is taken: nothing more is said', async () => {
    const c = chatBox(), sent = go(c, { text: '/exit', as: 'command' });
    await vi.advanceTimersByTimeAsync(400);
    expect(await Promise.race([sent, 'not yet'])).toEqual({ ok: true, waits: false });
    expect([c.claude.went, keys(c), c.lock.hold(T)]).toEqual([['/exit'], ['Enter'], null]);
    // Its bridge may go with it before it has told even that.
    const quick = chatBox();
    quick.claude.instead('enter', () => { setTimeout(() => { quick.claude.text = ''; quick.claude.exits!(); }, 30); });
    const went = go(quick, { text: '/exit', as: 'command' });
    await vi.advanceTimersByTimeAsync(100);
    expect(await Promise.race([went, 'not yet'])).toEqual({ ok: true, waits: false });
    // It asks first, with something of its own behind: it goes in as the others do.
    const asks = chatBox();
    asks.claude.exits = null;
    expect(await put(asks, { text: '/exit', as: 'command' })).toEqual({ ok: true, waits: false });
    expect([asks.claude.went, asks.lock.hold(T)]).toEqual([['/exit'], null]);
    // Its line cut under any other, nobody knows.
    const other = chatBox();
    other.claude.instead('enter', () => { other.cut(); });
    expect(await put(other, { text: '/context', as: 'command' })).toEqual({ ok: false, why: 'unsure' });
  });

  it('is one, or isn’t sent', async () => {
    const c = chatBox();
    expect(await put(c, { text: '/usr/bin/env', as: 'command' })).toEqual({ ok: false, why: 'changed' });
    expect(c.claude.got).toEqual([]);
  });
});

describe('a command for the shell', () => {
  it('is typed with its mark, which the box takes off: that is the proof that it is one; the rest is added to it', async () => {
    const c = chatBox();
    expect(await put(c, { text: '  # look\nls -la\necho done', as: 'shell' })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual(['!# look\nls -la\necho done']);
    expect(keys(c)).toEqual([paste('!# look'), 'Enter']);
    expect(c.claude.got.filter((g) => g === 'fill')).toHaveLength(1);
    letGo(c);
  });

  it('is typed only as far as it can’t be folded, nor a sign of it cut in two', async () => {
    const long = `echo ${'x'.repeat(2000)}`;
    for (const [text, first] of [[long, long.slice(0, 500)], ['echo 👨‍👩‍👧', 'echo'], ['printf \'a\tb\'', 'printf \''], ['è=1', 'è'], ['e\u0300=1', 'e'], ['👍=1', '👍']] as const) {
      const c = chatBox();
      expect(await put(c, { text, as: 'shell' })).toEqual({ ok: true, waits: false });
      expect([c.claude.went, keys(c)]).toEqual([[`!${text}`], [paste(`!${first}`), 'Enter']]);
    }
  });

  it('takes no pictures: it doesn’t go without them', async () => {
    const c = chatBox();
    expect(await put(c, { text: 'npm test', as: 'shell', images: ['/tmp/a.png'] })).toEqual({ ok: false, why: 'pictures' });
    expect(c.claude.got).toEqual([]);
  });

  it('that a person had there is the chat’s where it can’t be typed again: it isn’t words then, nor is the shell waiting for some', async () => {
    const c = chatBox();
    c.claude.shell = true;
    c.claude.text = '\tls -la';
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false, left: '\tls -la' });
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([['Go on'], '', false]);
  });

  it('isn’t run where the box didn’t turn to the shell, nor becomes words', async () => {
    const c = chatBox();
    c.claude.instead('paste', () => { c.claude.text = '!ls'; });
    expect(await put(c, { text: 'ls', as: 'shell' })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text, c.claude.got.filter((g) => g === 'expect' || g === 'Enter')]).toEqual([[], '', []]);
  });

  it('is stopped if by its Enter the box isn’t the shell’s any more: Claude never reads it as words', async () => {
    const c = chatBox();
    c.claude.before('enter', () => { c.claude.shell = false; });
    expect(await put(c, { text: 'ls', as: 'shell' })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text]).toEqual([[], '']);
  });

  it('isn’t typed over a request that comes just before', async () => {
    const c = chatBox();
    c.claude.before('empty', () => {});
    c.claude.before('empty', () => c.claude.opens('permission prompt'));
    expect(await put(c, { text: 'ls', as: 'shell' })).toEqual({ ok: false, why: 'request' });
    expect([keys(c), c.claude.answered]).toEqual([[], []]);
  });

  it('while Claude works waits in line', async () => {
    const c = chatBox();
    c.claude.is('busy');
    expect(await put(c, { text: 'ls', as: 'shell' })).toEqual({ ok: true, waits: true });
    expect(c.claude.line).toEqual(['!ls']);
  });

  it('leaves a person’s draft as it was', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    expect(await put(c, { text: 'ls', as: 'shell' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([['!ls'], 'My own draft', false]);
  });
});

describe('what was pasted', () => {
  it('goes as a paste too, between the words: Claude is told that it was', async () => {
    for (const late of [0, null]) {
      const c = chatBox();
      c.claude.shortens = late;
      expect(await put(c, pasted(`Look at this: «${LOG}» and tell me`))).toEqual({ ok: true, waits: false });
      expect([c.claude.went, c.claude.text]).toEqual([[`Look at this: ${block(LOG)}\n and tell me`], '']);
      expect(keys(c)).toEqual([paste(LOG.replaceAll('\n', '\r')), 'Enter']);
      letGo(c);
    }
  });

  it('more than one, first or last, with pictures before; the same one again goes as words', async () => {
    const c = chatBox();
    expect(await put(c, { ...pasted(`«${LOG}»«${TRACE}» or «${LOG}»`), images: ['/tmp/a.png'] })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual([`[Image #1] ${block(LOG)}${block(TRACE)}\n or ${LOG}`]);
    // On one line, or on two: only then does its label count the lines.
    for (const its of [TRACE, 'x'.repeat(900), `${'x'.repeat(900)}\ny`]) {
      expect(await put(c, pasted(`Then\n«${its}»`))).toEqual({ ok: true, waits: false });
      expect(c.claude.went.at(-1)).toBe(`Then\n${block(its)}`);
    }
    letGo(c);
  });

  it('beside words of more than ten thousand characters, on either side, all of it goes', async () => {
    // Between as many on both sides it is out of sight, and words like the others.
    for (const late of [0, 2, 30]) for (const [m, tags] of [[`${LONG} «${LOG}» so?`, 2], [`So «${LOG}» ${LONG}`, 2], [`«${LONG}» so?`, 2], [`${LONG} «${LOG}» ${LONG}`, 0]] as const) {
      const c = chatBox();
      c.claude.shortens = late;
      expect(await put(c, pasted(m))).toEqual({ ok: true, waits: false });
      const [went] = c.claude.went;
      const TAG = /<\/?pasted_content id="3c1f">/g;
      expect([c.claude.went.length, went!.match(TAG)?.length ?? 0, went!.replace(TAG, '').replace(/\s+/g, ' ').trim() === m.replace(/[«»]/g, '').replace(/\s+/g, ' ')]).toEqual([1, tags, true]);
      letGo(c);
    }
  });

  it('while Claude works it waits in line; also one that begins with a slash, which there is no command', async () => {
    const c = chatBox();
    c.claude.is('busy');
    expect(await put(c, pasted(`«/clear\n${LOG}»`))).toEqual({ ok: true, waits: true });
    expect([c.claude.line, c.claude.went]).toEqual([[block(`/clear\n${LOG}`)], []]);
  });

  it('with marks of direction in it goes at the first Enter', async () => {
    const c = chatBox();
    expect(await put(c, pasted(`See «\u202a${LOG}\u202c»`))).toEqual({ ok: true, waits: false });
    expect([c.claude.went, keys(c).filter((k) => k === 'Enter').length]).toEqual([[`See ${block(LOG)}`], 1]);
  });

  it('that isn’t shown as a paste is known to be goes as words, whole', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    for (const odd of [LOG, '[Pasted 40 lines]', '[Pasted text #1 +12 lines]', '']) {
      c.claude.instead('paste', () => { c.claude.text += odd; });
      expect(await put(c, pasted(`/nonesuch is in «${LOG}» isn’t it`))).toEqual({ ok: true, waits: false });
      expect([c.claude.went.at(-1), c.claude.text]).toEqual([`/nonesuch is in ${LOG} isn’t it`, 'My own draft']);
      // The checks wait from the beginning again: the first time took its part of their five seconds.
      const all = c.claude.got.splice(0), again = all.lastIndexOf('fill', all.indexOf('expect'));
      expect(all.slice(all.indexOf(paste(LOG.replaceAll('\n', '\r'))), again).filter((g) => g !== 'read')).toEqual([paste(LOG.replaceAll('\n', '\r')), 'hold']);
    }
    // Its pictures with it.
    c.claude.before('paste', () => {});
    c.claude.instead('paste', () => { c.claude.text += 'something else'; });
    expect(await put(c, { ...pasted(`See «${LOG}»`), images: ['/tmp/a.png'] })).toEqual({ ok: true, waits: false });
    expect(c.claude.went.at(-1)).toMatch(/^\[Image #\d+\] See at step 0/);
    letGo(c);
  });

  it('that would reach Claude as something else is stopped, and goes as words: once', async () => {
    const c = chatBox();
    c.claude.before('enter', () => { c.claude.text = c.claude.text.replace('See', 'Sea'); });
    expect(await put(c, pasted(`See «${LOG}»`))).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual([`See ${LOG}`]);
    // Nor does it as words: that is all.
    for (const _ of [1, 2]) c.claude.before('enter', () => { c.claude.text = c.claude.text.replace('See', 'Sea'); });
    expect(await put(c, pasted(`See «${LOG}»`))).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went.length, c.claude.text]).toEqual([1, '']);
    letGo(c);
  });

  it('isn’t typed over a request that comes before it, and nothing after it', async () => {
    const c = chatBox();
    c.claude.before('fill', () => c.claude.opens('permission prompt'));
    expect(await put(c, pasted(`See «${LOG}»`))).toEqual({ ok: false, why: 'request' });
    expect([keys(c), c.claude.answered]).toEqual([[], []]);
    const d = chatBox();
    d.claude.before('paste', () => d.claude.opens('permission prompt'));
    expect(await put(d, pasted(`See «${LOG}» now`))).toEqual({ ok: false, why: 'request' });
    expect([keys(d), d.claude.went]).toEqual([[paste(LOG.replaceAll('\n', '\r'))], []]);
  });

  it('beside what somebody types there meanwhile: nothing is sent, and that stays', async () => {
    const c = chatBox();
    c.claude.before('expect', () => { c.claude.text += ' and more'; });
    expect(await put(c, pasted(`See «${LOG}»`))).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text]).toEqual([[], 'and more']);
  });

  it('in a command’s words, and in a line for the shell, is words', async () => {
    const c = chatBox();
    expect(await put(c, { ...pasted(`/tidy «${LOG}»`), as: 'command' })).toEqual({ ok: true, waits: false });
    expect(await put(c, { ...pasted(`cat «${LOG}»`), as: 'shell' })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual([`/tidy ${LOG}`, `!cat ${LOG}`]);
  });
});

describe('pictures', () => {
  it('go first, each once the box shows the one before, and then the words', async () => {
    const c = chatBox();
    expect(await put(c, { text: 'What are these?', images: ['/tmp/a.png', '/tmp/b.jpg'] })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual(['[Image #1] [Image #2] What are these?']);
    expect(keys(c)).toEqual([paste('/tmp/a.png'), paste('/tmp/b.jpg'), 'Enter']);
    letGo(c);
  });

  it('go with no words too', async () => {
    const c = chatBox();
    expect(await put(c, { text: '', images: ['/tmp/a.png'] })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual(['[Image #1]']);
  });

  it('go behind a command’s own words: before them they would make words of it', async () => {
    for (const spaced of [false, true]) {
      const c = chatBox(), blank = spaced ? '  ' : ' ';
      c.claude.spaced = spaced;
      expect(await put(c, { text: '/tidy the cart', as: 'command', images: ['/tmp/a.png', '/tmp/b.jpg'] })).toEqual({ ok: true, waits: false });
      expect([c.claude.went, keys(c)]).toEqual([[`/tidy the cart${blank}[Image #1] [Image #2]`], [paste('/tmp/a.png'), paste('/tmp/b.jpg'), 'Enter']]);
      // One with no words of its own, one that has a label written in them, one that has the picture's path.
      for (const [text, went] of [['/tidy', '/tidy [Image #3]'], ['/tidy as in [Image #1]', `/tidy as in [Image #1]${blank}[Image #4]`], ['/tidy /tmp/a.png', `/tidy /tmp/a.png${blank}[Image #5]`]] as const) {
        expect(await put(c, { text, as: 'command', images: ['/tmp/a.png'] })).toEqual({ ok: true, waits: false });
        expect(c.claude.went.at(-1)).toBe(went);
      }
      letGo(c);
    }
  });

  it('of a command that Claude Code doesn’t take, or beside something typed there meanwhile: it isn’t sent, and the box is as it was', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.instead('paste', () => { c.claude.text += '/tmp/a.png'; });
    expect(await put(c, { text: '/tidy the cart', as: 'command', images: ['/tmp/a.png', '/tmp/b.png'] })).toEqual({ ok: false, why: 'image' });
    expect([keys(c), c.claude.went, c.claude.text]).toEqual([[paste('/tmp/a.png')], [], 'My own draft']);
    c.claude.instead('paste', () => { c.claude.text = '/tidy the cart, all of it [Image #1]'; });
    expect(await put(c, { text: '/tidy the cart', as: 'command', images: ['/tmp/a.png'] })).toEqual({ ok: false, why: 'image' });
    expect(c.claude.went).toEqual([]);
  });

  it('one that takes long is waited for, with the checks held all the while', async () => {
    const c = chatBox();
    c.claude.instead('paste', () => { setTimeout(() => { c.claude.text = '[Image #1]'; }, 7000); });
    const sent = go(c, { text: 'This one', images: ['/tmp/a.png'] });
    for (let s = 0; s < 7; s++) { await vi.advanceTimersByTimeAsync(990); expect(c.claude.held).toBe(true); }
    expect(await settled(sent)).toEqual({ ok: true, waits: false });
  });

  it('one that Claude Code doesn’t take: nothing is sent, and the box is as it was', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.instead('paste', () => { c.claude.text += '/tmp/a.png'; });
    // The box shows its path for a word like any other: there is nothing to wait for.
    const from = Date.now(), sent = go(c, { text: 'This one', images: ['/tmp/a.png', '/tmp/b.png'] }).then((r) => [r, Date.now() - from < 200]);
    expect(await settled(sent)).toEqual([{ ok: false, why: 'image' }, true]);
    expect([keys(c), c.claude.went, c.claude.text]).toEqual([[paste('/tmp/a.png')], [], 'My own draft']);
    letGo(c);
    c.claude.instead('paste', () => {});
    expect(await put(c, { text: 'This one', images: ['/tmp/a.png'] })).toEqual({ ok: false, why: 'image' });
    expect([c.claude.went, c.claude.text]).toEqual([[], 'My own draft']);
    // Whatever its path looks like.
    c.claude.instead('paste', () => { c.claude.text += '/tmp/#1.png'; });
    expect(await put(c, { text: 'This one', images: ['/tmp/#1.png'] })).toEqual({ ok: false, why: 'image' });
  });

  it('isn’t typed over a request that comes after the one before it', async () => {
    const c = chatBox();
    c.claude.instead('paste', () => { c.claude.text = '[Image #1]'; c.claude.opens('permission prompt'); });
    expect(await put(c, { text: 'These', images: ['/tmp/a.png', '/tmp/b.png'] })).toEqual({ ok: false, why: 'request' });
    expect([keys(c), c.claude.answered, c.claude.went]).toEqual([[paste('/tmp/a.png')], [], []]);
  });
});
