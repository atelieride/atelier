import { pastedIn } from '@shared/prompt-text';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { block, chatBox, ESC, T, UP } from '../../../tests/support/chat-box';
import { pasted } from '../../../tests/support/pasted';
import { send, type Outgoing } from './send';
import { stop, takeBack, type Theirs } from './stop';

const START = Date.parse('2026-12-29T18:00:00.000Z');
beforeEach(() => { vi.useFakeTimers({ now: START }); });
afterEach(() => { vi.useRealTimers(); });

const LONG = Array.from({ length: 900 }, (_, i) => `line ${i} of a long one`).join('\n');
const settled = async <X,>(p: Promise<X>): Promise<X> => { await vi.runAllTimersAsync(); return p; };
type Box = ReturnType<typeof chatBox>;
/** Written in the terminal. */
const there = (text: string | null): Theirs => ({ text, mine: null });
/** The chat's own. */
const mine = (text: string, images: string[] = []): Theirs => ({ text: images.map((_, i) => `[Image #${i + 7}] `).join('') + text, mine: { text, as: 'words', images } });
const LOG = Array.from({ length: 40 }, (_, i) => `at step ${i}`).join('\n'), TRACE = LOG.replaceAll('step', 'line');
/** With something pasted between its words; how the terminal's box shows it, whose number is anyone's; and the message it is again. */
const about = (before: string, after: string, n = 3) => {
  const its = pasted(`${before}«${LOG}»${after}`);
  return { its, shown: `${before}[Pasted text #${n} +39 lines]${after}`, again: { ...its, as: 'words' as const, images: [] } };
};
const stopped = (c: Box, line: Theirs[] = [], how: 'stop' | 'send' = 'stop', prompt: Theirs | null = null) => settled(stop(c.hand, T, () => ({ prompt, line }), how));
/** The keys typed, those left out that show whether they get to the box, or that something is in it. */
const keys = (c: Box) => c.claude.got.filter((g) => !['hold', 'read', 'empty', 'fill', 'expect', 'free', 'sign', 'signs', 'mark'].includes(g));
/** Its Claude gets to the first of these keys so much later. */
const late = (c: Box, key: string, ms: number): void => {
  const types = c.claude.key.bind(c.claude);
  c.claude.key = (data) => { if (data === key) { c.claude.key = types; c.claude.stalls(ms); } types(data); };
};
/** Nothing is left behind: no check held, no terminal kept. */
const letGo = (c: Box) => expect([c.claude.held, c.lock.hold(T), c.lock.release(T)]).toEqual([false, null, undefined]);

describe('Stop', () => {
  it('is one Esc, and Claude is at rest', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    expect(await stopped(c)).toEqual({ ok: true });
    expect([keys(c), c.claude.at, c.claude.text]).toEqual([[ESC], null, '']);
    letGo(c);
  });

  it('leaves what a person has in the terminal’s box', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.text = '[Image #1] mine';
    expect(await stopped(c)).toEqual({ ok: true });
    expect([keys(c), c.claude.text]).toEqual([[ESC], '[Image #1] mine']);
  });

  it('is pressed again while the same turn goes on: vim, a list or a panel take the first', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.escapes = 2;
    c.claude.over = true;
    const from = Date.now(), done = stop(c.hand, T, () => ({ prompt: null, line: [] }), 'stop').then((r) => [r, Date.now() - from < 1200]);
    expect(await settled(done)).toEqual([{ ok: true }, true]);
    expect([keys(c), c.claude.at]).toEqual([[ESC, ESC, ESC, ESC], null]);
  });

  it('is one where a hook goes on that doesn’t end when it is told to: Claude rests, though its turn isn’t over for a while', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.ends = 1500;
    c.claude.text = 'My own draft';
    const from = Date.now(), done = stop(c.hand, T, () => ({ prompt: null, line: [] }), 'stop').then((r) => [r, Date.now() - from < 300]);
    expect(await settled(done)).toEqual([{ ok: true }, true]);
    expect([keys(c), c.claude.text, c.claude.over]).toEqual([[ESC], 'My own draft', false]);
    // Pressed again in that while there is nothing to stop.
    const d = chatBox();
    d.claude.works('Add a test');
    d.claude.ends = 1500;
    void stop(d.hand, T, () => ({ prompt: null, line: [] }), 'stop');
    await vi.advanceTimersByTimeAsync(400);
    expect(d.lives.of(T).turn).not.toBeNull();
    expect(await stopped(d)).toEqual({ ok: false, why: 'idle' });
    expect(keys(d)).toEqual([ESC]);
  });

  it('is one for a Claude that is late: twice in a moment would clear a draft, or open a menu', async () => {
    for (const ms of [200, 700, 1800]) {
      const c = chatBox();
      c.claude.works('Add a test');
      c.claude.text = 'My own draft';
      late(c, ESC, ms);
      expect(await stopped(c)).toEqual({ ok: true });
      expect([ms, keys(c), c.claude.at, c.claude.text]).toEqual([ms, [ESC], null, 'My own draft']);
      letGo(c);
    }
  });

  it('is one for a Claude that gets to nothing any more, and that is said', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    late(c, ESC, 60_000);
    const from = Date.now(), done = stop(c.hand, T, () => ({ prompt: null, line: [] }), 'stop').then((r) => [r, Date.now() - from < 4000]);
    expect(await settled(done)).toEqual([{ ok: false, why: 'silent' }, true]);
    expect(keys(c)).toEqual([ESC]);
  });

  it('is pressed with the checks waiting, each time', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.escapes = 3;
    expect(await stopped(c)).toEqual({ ok: true });
    expect(c.claude.got.filter((g) => g === 'hold' || g === ESC)).toEqual(['hold', ESC, 'hold', ESC, 'hold', ESC, 'hold', ESC]);
  });

  it('goes where the bridge takes no orders just now', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.instead('hold', () => {});
    expect(await stopped(c, [mine('One')])).toEqual({ ok: true });
    // The box isn't touched.
    expect([keys(c), c.claude.at, c.claude.got.includes('empty')]).toEqual([[ESC], null, false]);
    letGo(c);
  });

  it('goes beside somebody else who types there, a phone or the voice, after a moment', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One');
    c.lock.hold(T);
    const from = Date.now(), done = stop(c.hand, T, () => ({ prompt: null, line: [mine('One')] }), 'stop').then((r) => [r, Date.now() - from < 1500]);
    // What was in line went in as Claude stopped, and was stopped at once: where they type it is left alone.
    expect(await settled(done)).toEqual([{ ok: true, stays: true }, true]);
    expect([keys(c), c.claude.at, c.claude.text, c.claude.got.includes('empty')]).toEqual([[ESC, ESC], null, 'One', false]);
    expect(c.lock.hold(T)).not.toBeNull();
  });

  it('is waited for by no message of the chat’s: one that is being put in the box is over', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    // Its picture is still being read.
    c.claude.instead('paste', () => {});
    const sending = send(c.hand, T, { text: 'What is this?', as: 'words', images: ['/tmp/a.png'] });
    await vi.advanceTimersByTimeAsync(500);
    const from = Date.now(), done = stop(c.hand, T, () => ({ prompt: null, line: [] }), 'stop').then((r) => [r, Date.now() - from]);
    const [r, ms] = await settled(done);
    expect(r).toEqual({ ok: true });
    expect(ms).toBeLessThan(1500);
    expect([await sending, c.claude.went, c.claude.text]).toEqual([{ ok: false, why: 'busy' }, [], '']);
    // Nor one that waits for a person who types there to be done.
    const d = chatBox();
    d.claude.works('Add a test');
    d.types('x');
    const waiting = send(d.hand, T, { text: 'One', as: 'words', images: [] });
    await vi.advanceTimersByTimeAsync(100);
    const since = Date.now(), over = stop(d.hand, T, () => ({ prompt: null, line: [] }), 'stop').then((x) => [x, Date.now() - since < 300]);
    expect(await settled(over)).toEqual([{ ok: true }, true]);
    expect([await waiting, d.claude.text, keys(d)]).toEqual([{ ok: false, why: 'busy' }, 'x', ['x', ESC]]);
  });

  it('is one where agents go on behind: they aren’t stopped, and Claude Code never says that it rests', async () => {
    const c = chatBox();
    c.claude.agents = true;
    c.claude.works('Add a test');
    const from = Date.now(), done = stop(c.hand, T, () => ({ prompt: null, line: [] }), 'stop').then((r) => [r, Date.now() - from < 300]);
    expect(await settled(done)).toEqual([{ ok: true }, true]);
    expect([keys(c), c.claude.at]).toEqual([[ESC], null]);
  });

  it('that never comes says so', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.escapes = 99;
    expect(await stopped(c)).toEqual({ ok: false, why: 'silent' });
    expect(keys(c)).toHaveLength(6);
    letGo(c);
  });

  it('declines the request that is open, and presses nothing else on it', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.opens('permission prompt');
    await vi.advanceTimersByTimeAsync(600);
    expect(await stopped(c)).toEqual({ ok: true });
    expect([c.claude.answered, c.claude.at]).toEqual([[ESC], null]);
  });

  it('goes while a scheduled prompt has the terminal', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.schedules.push({ id: 'p', terminalId: T, sessionId: 's1', projectRoot: '/p', title: 'Shop', text: 'Go on', at: START, ifBusy: 'wait', createdAt: START, status: 'armed', armedUntil: START });
    expect(await stopped(c, [mine('One')])).toEqual({ ok: true });
    expect(c.claude.at).toBeNull();
  });

  it('with nothing to stop does nothing; of what runs behind, twice in a second would open a menu', async () => {
    const c = chatBox();
    expect(await stopped(c)).toEqual({ ok: false, why: 'idle' });
    expect(keys(c)).toEqual([]);
    c.claude.is('busy');
    expect(await stopped(c)).toEqual({ ok: false, why: 'silent' });
    expect([keys(c), c.claude.over]).toEqual([[ESC, ESC], false]);
    // Something is open at rest: the Esc would only close it, or decline what an agent asks.
    for (const what of ['dialog open', 'permission prompt']) {
      const d = chatBox();
      d.claude.is('waiting', what);
      expect([await stopped(d), keys(d)]).toEqual([{ ok: false, why: 'idle' }, []]);
    }
  });

  it('isn’t for another session, nor where the bridge is gone', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    const asked = stop(c.hand, T, () => ({ prompt: null, line: [] }), 'stop');
    c.session('s2');
    expect(await settled(asked)).toEqual({ ok: false, why: 'gone' });
    expect(keys(c)).toEqual([]);
    const d = chatBox();
    d.claude.works('Add a test');
    d.cut();
    expect(await stopped(d)).toEqual({ ok: false, why: 'gone' });
  });
});

describe('a message Claude had said nothing to', () => {
  it('comes back, as it was written, and is out of the terminal’s box', async () => {
    const c = chatBox();
    c.claude.works('Add a test\nfor the cart', 0);
    expect(await stopped(c, [], 'stop', mine('Add a test\nfor the cart '))).toEqual({ ok: true, prompt: { text: 'Add a test\nfor the cart ', as: 'words', images: [] } });
    expect(c.claude.text).toBe('');
    letGo(c);
  });

  it('also where that is told before that Claude rests: which comes first is anyone’s guess', async () => {
    const c = chatBox();
    c.claude.last = true;
    c.claude.works('Add a test', 0);
    expect(await stopped(c, [], 'stop', mine('Add a test'))).toEqual({ ok: true, prompt: { text: 'Add a test', as: 'words', images: [] } });
    expect([keys(c), c.claude.text]).toEqual([[ESC], '']);
    letGo(c);
  });

  it('with its pictures, when they are the chat’s', async () => {
    const c = chatBox();
    c.claude.works('[Image #3] [Image #4] What are these?', 0);
    expect(await stopped(c, [], 'stop', mine('What are these?', ['/tmp/a.png', '/tmp/b.png']))).toEqual({ ok: true, prompt: { text: 'What are these?', as: 'words', images: ['/tmp/a.png', '/tmp/b.png'] } });
    expect(c.claude.text).toBe('');
  });

  it('also one too long to be shown whole, when it is the chat’s', async () => {
    const c = chatBox();
    c.claude.works(LONG, 0);
    expect(await stopped(c, [], 'stop', mine(LONG))).toEqual({ ok: true, prompt: { text: LONG, as: 'words', images: [] } });
    expect(c.claude.text).toBe('');
    const d = chatBox();
    d.claude.works(LONG, 0);
    expect(await stopped(d)).toEqual({ ok: true, stays: true });
    expect(d.claude.text).toMatch(/Truncated text/);
  });

  it('stays in the terminal’s box where nobody else could put it back', async () => {
    for (const text of ['[Image #3] What is this?', 'look: [Pasted text #1 +39 lines]']) {
      const c = chatBox();
      c.claude.works(text, 0);
      expect(await stopped(c, [], 'stop', there(text))).toEqual({ ok: true, stays: true });
      expect(c.claude.text).toBe(text);
    }
  });

  it('with what was pasted in it, which the box shows a label of, wherever it was written', async () => {
    const { its, shown, again } = about('Look at this: ', ' and tell me');
    for (const mine of [again, null]) {
      const c = chatBox();
      c.claude.works(shown, 0);
      expect(await stopped(c, [], 'stop', { ...its, mine })).toEqual({ ok: true, prompt: again });
      expect(c.claude.text).toBe('');
    }
    // A break at the end of what was pasted, and one right behind it, aren't there any more: the chat's own is known all the same.
    for (const marked of [`«${LOG}\n»\n«${TRACE}»`, `See:\n«${LOG}\n\n»\n\nso?`, `«${LOG}»so?`]) {
      const m: Outgoing = { ...pasted(marked), as: 'words', images: [] };
      for (const known of [{ ...m, mine: m }, null]) {
        const c = chatBox();
        await settled(send(c.hand, T, m));
        const told = c.claude.went.at(-1)!, theirs = known ?? { ...pastedIn(told), mine: null };
        c.claude.works(told, 0);
        expect(await stopped(c, [], 'stop', theirs)).toEqual({ ok: true, prompt: known ? m : { ...pastedIn(told), as: 'words', images: [] } });
        expect(c.claude.text).toBe('');
      }
    }
    // A picture pasted in the terminal with it stays there, and it too.
    const c = chatBox(), other = about('[Image #1] Look: ', '');
    c.claude.works(other.shown, 0);
    expect(await stopped(c, [], 'stop', { ...other.its, mine: null })).toEqual({ ok: true, stays: true });
    expect(c.claude.text).toBe(other.shown);
  });

  it('stays there too where nobody can see whether it is words or a line for the shell, or what it is', async () => {
    const c = chatBox();
    c.claude.runs('npm test', 12, true);
    c.unreadable();
    expect(await stopped(c)).toEqual({ ok: true, stays: true });
    expect([c.claude.text, c.claude.shell]).toEqual(['npm test', true]);
    const d = chatBox();
    d.claude.works('Go', 0);
    d.claude.instead('read', () => ({ why: 'dialog' }));
    expect(await stopped(d, [], 'stop', mine('Go'))).toEqual({ ok: true, stays: true });
    expect(d.claude.text).toBe('Go');
  });

  it('and beside the letters of a person who types there', async () => {
    const c = chatBox();
    c.claude.works('Go', 0);
    c.claude.before('read', () => c.types(' x'));
    expect(await stopped(c, [], 'stop', mine('Go'))).toEqual({ ok: true, stays: true });
    expect(c.claude.text).toBe('Go x');
  });

  it('that nobody told of comes back as it is', async () => {
    for (const text of [' /nonesuch is what I typed', '/usr/bin/env fails']) {
      const c = chatBox();
      c.claude.works(text, 0);
      expect(await stopped(c, [], 'stop', mine('Something else'))).toEqual({ ok: true, prompt: { text, as: 'words', images: [] } });
    }
  });

  it('so does a command, one for the shell, and a prompt that a hook was looking at', async () => {
    for (const [text, ms, shell, as] of [['/compact ', 12, false, 'command'], ['sleep 9', 12, true, 'shell'], ['Go', 315, false, 'words']] as const) {
      const c = chatBox();
      c.claude.runs(text, ms, shell);
      expect(await stopped(c)).toEqual({ ok: true, prompt: { text: text.trim(), as, images: [] } });
      expect([keys(c), c.claude.text, c.claude.shell]).toEqual([[ESC], '', false]);
    }
  });
});

describe('what is in line when Claude is stopped', () => {
  it('comes back, each message as it was written, and none goes in', async () => {
    for (const texts of [['One'], ['One', 'Two\nand a half', '/usr/bin/env fails', 'What is [Image #1]?']]) {
      const c = chatBox(), from = Date.now();
      c.claude.works('Add a test');
      // The blank that makes words of a path stays with it.
      c.claude.line.push(...texts.map((t) => t.replace(/^\//, ' /')));
      const done = stop(c.hand, T, () => ({ prompt: null, line: texts.map((t) => mine(t)) }), 'stop').then((r) => [r, Date.now() - from < 250]);
      expect(await settled(done)).toEqual([{ ok: true, line: texts.map((text, of) => ({ of, text, as: 'words', images: [] })) }, true]);
      expect([c.claude.went, c.claude.line, c.claude.text, keys(c)]).toEqual([[], [], '', [UP, ESC]]);
      letGo(c);
    }
  });

  it('with pictures, commands, and what was written in the terminal', async () => {
    for (const atOnce of [false, true]) {
      const c = chatBox();
      c.claude.atOnce = atOnce;
      c.claude.works('Add a test');
      c.claude.line.push('One', '[Image #1] What is this?', '/tidy my cart\nand /my own', 'Two\n/usr/bin/env', '/context ', '!npm test ', 'Three\nand a half');
      expect(await stopped(c, [there('One'), mine('What is this?', ['/tmp/a.png']), there(null), mine('Two\n/usr/bin/env'), there(null), there('npm test'), there('Three\nand a half')])).toEqual({ ok: true, line: [
        { of: 0, text: 'One', as: 'words', images: [] },
        { of: 1, text: 'What is this?', as: 'words', images: ['/tmp/a.png'] },
        { of: 2, text: '/tidy my cart\nand /my own', as: 'command', images: [] },
        { of: 3, text: 'Two\n/usr/bin/env', as: 'words', images: [] },
        { of: 4, text: '/context', as: 'command', images: [] },
        { of: 5, text: 'npm test', as: 'shell', images: [] },
        { of: 6, text: 'Three\nand a half', as: 'words', images: [] }
      ] });
      expect([c.claude.went, c.claude.line, c.claude.text]).toEqual([[], [], '']);
    }
  });

  it('too long to be shown whole is known by how it begins, how long it is, and its end', async () => {
    const texts = ['One', LONG, `${LONG} `, 'Two\n\nand a half '];
    for (const line of [texts, texts.slice(2)]) {
      const c = chatBox();
      c.claude.works('Add a test');
      c.claude.line.push(...line.map((t) => t.trim()));
      expect(await stopped(c, texts.map((t) => mine(t)))).toEqual({ ok: true, line: line.map((text, i) => ({ of: texts.length - line.length + i, text, as: 'words', images: [] })) });
      expect([c.claude.went, c.claude.text]).toEqual([[], '']);
    }
    // With pictures, whose numbers are others.
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push(`[Image #1] ${LONG}`, '[Image #2] What is this?', LONG);
    expect(await stopped(c, [mine(LONG, ['/tmp/a.png']), mine('What is this?', ['/tmp/b.png']), there(LONG)])).toEqual({ ok: true, line: [
      { of: 0, text: LONG, as: 'words', images: ['/tmp/a.png'] }, { of: 1, text: 'What is this?', as: 'words', images: ['/tmp/b.png'] }, { of: 2, text: LONG, as: 'words', images: [] }
    ] });
  });

  it('with what was pasted, each its own, however many lines that has', async () => {
    const one = about('Look: ', '\nand tell me', 1), two = about('', '', 2), three = about('Or this:\n', 'so?', 4), all = [there('One'), { ...one.its, mine: null }, { ...two.its, mine: two.again }, mine('Two\nand a half'), { ...three.its, mine: three.again }];
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', one.shown, two.shown, 'Two\nand a half', three.shown);
    expect(await stopped(c, all)).toEqual({ ok: true, line: [
      { of: 0, text: 'One', as: 'words', images: [] }, { of: 1, ...one.again }, { of: 2, ...two.again }, { of: 3, text: 'Two\nand a half', as: 'words', images: [] }, { of: 4, ...three.again }
    ] });
    expect([c.claude.went, c.claude.line, c.claude.text]).toEqual([[], [], '']);
    // All together too long to be shown: of what is out of sight every line is counted, those that were pasted too.
    for (const line of [[one, null], [null, two, one, null], [null, one]]) {
      const d = chatBox();
      d.claude.works('Add a test');
      // As it went in there, for the box to know what its labels stand for.
      for (const m of [one, two]) await settled(send(d.hand, T, m.again));
      const had = d.claude.line.splice(0);
      d.claude.line.push(...line.map((m) => (m === one ? had[0]! : m === two ? had[1]! : LONG)));
      expect(await stopped(d, line.map((m) => (m ? { ...m.its, mine: m === one ? null : m.again } : mine(LONG))))).toEqual({ ok: true, line: line.map((m, of) => ({ of, ...m?.again ?? { text: LONG, as: 'words', images: [] } })) });
      expect([d.claude.text, d.claude.line]).toEqual(['', []]);
    }
  });

  it('with what was pasted in the terminal, of which not every break is told', async () => {
    const written = [`${LOG}\n`, 'x'.repeat(900)].flatMap((its) => [`Look:«${its}»so`, `«${its}»\nso`, `«${its}» so`]);
    // Also where all of them together are too long to be shown: those of one way, then.
    for (const all of [written, ...written.map((one) => [one, LONG])]) {
      const c = chatBox();
      c.claude.works('Add a test');
      // Pasted there, and words typed behind it.
      for (const marked of all) {
        for (const [i, s] of marked.split(/[«»]/).entries()) { c.claude.key(i % 2 === 1 ? `\x1b[200~${s}\x1b[201~` : s); await vi.advanceTimersByTimeAsync(20); }
        c.claude.key('\r');
        await vi.advanceTimersByTimeAsync(20);
      }
      const line = c.claude.line.map((told) => { const { text, pasted: spans } = pastedIn(told); return { text, ...(spans.length > 0 ? { pasted: spans } : {}) }; });
      expect(line).toHaveLength(all.length);
      expect(await stopped(c, line.map((its) => ({ ...its, mine: null })))).toEqual({ ok: true, line: line.map((its, of) => ({ of, ...its, as: 'words', images: [] })) });
      expect([c.claude.text, c.claude.line]).toEqual(['', []]);
    }
  });

  it('that isn’t what was told of comes back all the same, in one piece', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('Nobody\nsaid', 'One');
    expect(await stopped(c, [mine('One')])).toEqual({ ok: true, line: [{ of: null, text: 'Nobody\nsaid', as: 'words', images: [] }, { of: 0, text: 'One', as: 'words', images: [] }] });
    // Of a command it is known only that it is there: no line of another is taken for one.
    const e = chatBox();
    e.claude.works('Add a test');
    e.claude.line.push('/context', 'Nobody\n /said so\n/usr/said', 'One');
    expect(await stopped(e, [there(null), mine('One')])).toEqual({ ok: true, line: [
      { of: null, text: 'Nobody\n /said so\n/usr/said', as: 'words', images: [] }, { of: 0, text: '/context', as: 'command', images: [] }, { of: 1, text: 'One', as: 'words', images: [] }
    ] });
    // Nor does it matter when nothing of it is in line any more: the box is left as it was.
    const d = chatBox();
    d.claude.works('Add a test');
    d.claude.text = 'My own draft';
    expect(await stopped(d, [mine('One')])).toEqual({ ok: true });
    expect([keys(d), d.claude.text]).toEqual([[UP, ESC], 'My own draft']);
  });

  it('and the message Claude had said nothing to, both', async () => {
    const c = chatBox();
    c.claude.works('Go', 0);
    c.claude.line.push('One');
    expect(await stopped(c, [mine('One')], 'stop', mine('Go'))).toEqual({ ok: true, prompt: { text: 'Go', as: 'words', images: [] }, line: [{ of: 0, text: 'One', as: 'words', images: [] }] });
    expect([c.claude.went, c.claude.text]).toEqual([[], '']);
    // Also where they are the same words.
    const d = chatBox();
    d.claude.works('Go', 0);
    d.claude.line.push('Go');
    expect(await stopped(d, [mine('Go')], 'stop', mine('Go'))).toEqual({ ok: true, prompt: { text: 'Go', as: 'words', images: [] }, line: [{ of: 0, text: 'Go', as: 'words', images: [] }] });
  });

  it('isn’t looked for beside the letters of a person who types there; Claude is stopped all the same', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One');
    c.claude.before('sign', () => c.types('x'));
    expect(await stopped(c, [mine('One')])).toEqual({ ok: true });
    // It went in as Claude stopped, was stopped at once, and is in the conversation: the box wasn't empty.
    expect([keys(c), c.claude.went, c.claude.at, c.claude.text]).toEqual([['x', ESC, ESC], ['One'], null, 'x']);
    // What was out of the line before they began is the chat's.
    const d = chatBox();
    d.claude.works('Add a test');
    d.claude.line.push('One', '/context', 'Two');
    // For the look, for the first Up, and what that brought.
    for (let i = 0; i < 2; i++) d.claude.before('empty', () => {});
    d.claude.instead('empty', () => { d.claude.text = ''; d.types('x'); return { text: '' }; });
    expect(await stopped(d, [mine('One'), there(null), mine('Two')])).toEqual({ ok: true, line: [{ of: 2, text: 'Two', as: 'words', images: [] }] });
    expect([keys(d), d.claude.at, d.claude.text]).toEqual([[UP, 'x', ESC, ESC], null, 'x']);
  });

  it('and what they had there before, where it couldn’t be put back, is the chat’s', async () => {
    const c = chatBox();
    c.claude.works('Slow');
    c.claude.line.push('One');
    c.claude.text = 'My own draft';
    c.claude.before('sign', () => { c.types('x'); for (let i = 0; i < 4; i++) c.claude.instead('fill', () => ({ why: 'unanswered' })); });
    expect(await stopped(c, [mine('One')])).toMatchObject({ ok: true, left: 'My own draftx' });
  });

  it('isn’t under a request that comes just then: Claude is stopped at once', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One');
    let at = 0, after = Infinity;
    c.claude.before('empty', () => {});
    c.claude.before('empty', () => { at = Date.now(); c.claude.opens('permission prompt'); });
    const key = c.claude.key.bind(c.claude);
    c.claude.key = (data) => { if (data === ESC) after = Math.min(after, Date.now() - at); key(data); };
    await stopped(c, [mine('One')]);
    expect([keys(c).includes(UP), c.claude.at, after < 100]).toEqual([false, null, true]);
  });

  it('is waited for where Claude is late to give it back', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', '/context', 'Two');
    late(c, UP, 900);
    expect(await stopped(c, [mine('One'), there(null), mine('Two')])).toMatchObject({ ok: true, line: [{ text: 'One' }, { text: '/context' }, { text: 'Two' }] });
    expect([keys(c), c.claude.went, c.claude.text]).toEqual([[UP, UP, ESC], [], '']);
  });

  it('that comes back when nobody waits for it any more is in the terminal’s box', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.text = 'My own draft';
    c.claude.line.push('One');
    late(c, UP, 9000);
    expect(await stopped(c, [mine('One')])).toEqual({ ok: false, why: 'silent', stays: true, left: 'My own draft' });
    await vi.runAllTimersAsync();
    expect([keys(c).filter((k) => k === UP), c.claude.text]).toEqual([[UP], 'One']);
  });

  it('with Stop and send is one Esc behind a hook that doesn’t end; else what goes in then is stopped once it is there', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.ends = 1500;
    c.claude.line.push('One');
    expect(await stopped(c, [mine('One')], 'send')).toEqual({ ok: true });
    expect([keys(c), c.claude.went, c.claude.at]).toEqual([[ESC], ['One'], 'One']);
    const d = chatBox();
    d.claude.works('Add a test');
    d.claude.ends = 1500;
    d.claude.line.push('One');
    expect(await stopped(d, [])).toEqual({ ok: true, prompt: { text: 'One', as: 'words', images: [] } });
    expect([keys(d), d.claude.at, d.claude.text]).toEqual([[ESC, ESC], null, '']);
  });

  it('leaves a person’s draft as it was', async () => {
    const c = chatBox();
    c.claude.works('Add a test', 0);
    c.claude.line.push('One');
    c.claude.text = 'My own draft ';
    expect(await stopped(c, [mine('One')], 'stop', mine('Add a test'))).toMatchObject({ ok: true, prompt: { text: 'Add a test' }, line: [{ text: 'One' }] });
    expect(c.claude.text).toBe('My own draft ');
  });

  it('comes back too where it couldn’t be taken before: it goes in as Claude stops, and is stopped at once', async () => {
    // A request is open: an Up would be a key on it.
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', 'Two');
    c.claude.opens('permission prompt');
    await vi.advanceTimersByTimeAsync(600);
    expect(await stopped(c, [mine('One'), mine('Two')])).toEqual({ ok: true, line: [{ of: 0, text: 'One', as: 'words', images: [] }, { of: 1, text: 'Two', as: 'words', images: [] }] });
    expect([c.claude.answered, keys(c), c.claude.at, c.claude.text]).toEqual([[ESC], [ESC, ESC], null, '']);
    // Nobody had told of it yet.
    for (const hook of [0, 900]) {
      const d = chatBox();
      d.claude.hook = hook;
      d.claude.works('Add a test');
      d.claude.line.push('One');
      expect(await stopped(d, [])).toEqual({ ok: true, prompt: { text: 'One', as: 'words', images: [] } });
      expect([keys(d), d.claude.at]).toEqual([[ESC, ESC], null]);
    }
  });

  it('nor does it go in a little later, behind a hook that looks at it first, or with agents at work', async () => {
    for (const [agents, hook] of [[false, 0], [true, 0], [false, 3000], [true, 900]] as const) {
      const c = chatBox();
      Object.assign(c.claude, { agents, hook });
      c.claude.works('Add a test');
      c.claude.line.push('One');
      c.claude.opens('permission prompt');
      await vi.advanceTimersByTimeAsync(600);
      expect([agents, hook, await stopped(c, [mine('One')])]).toEqual([agents, hook, { ok: true, line: [{ of: 0, text: 'One', as: 'words', images: [] }] }]);
      expect([c.claude.at, c.claude.text]).toEqual([null, '']);
    }
  });

  it('with a picture pasted in the terminal stays in the terminal’s box: nobody else could send it', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', '[Image #1] What is this?');
    expect(await stopped(c, [mine('One'), there('[Image #1] What is this?')])).toEqual({ ok: true, stays: true });
    expect([c.claude.went, c.claude.text, c.claude.at]).toEqual([[], 'One\n[Image #1] What is this?', null]);
    // What a person had there is given to the chat.
    const d = chatBox();
    d.claude.works('Add a test');
    d.claude.text = 'My own draft';
    d.claude.line.push('[Image #1] What is this?');
    expect(await stopped(d, [there('[Image #1] What is this?')])).toEqual({ ok: true, stays: true, left: 'My own draft' });
    expect(d.claude.text).toBe('[Image #1] What is this?');
  });

  it('is told also when Claude can’t be stopped', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One');
    c.claude.escapes = 99;
    expect(await stopped(c, [mine('One')])).toEqual({ ok: false, why: 'silent', line: [{ of: 0, text: 'One', as: 'words', images: [] }] });
  });

  it('goes at once with Stop and send', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', 'Two');
    expect(await stopped(c, [mine('One'), mine('Two')], 'send')).toEqual({ ok: true });
    expect([keys(c), c.claude.went, c.claude.at]).toEqual([[ESC], ['One\nTwo'], 'One\nTwo']);
    // Behind a hook too: the Esc that would hurry it would stop it.
    const d = chatBox();
    d.claude.hook = 900;
    d.claude.works('Add a test');
    d.claude.line.push('One');
    expect(await stopped(d, [mine('One')], 'send')).toEqual({ ok: true });
    expect([keys(d), d.claude.went, d.claude.at]).toEqual([[ESC], ['One'], 'One']);
  });
});

describe('a message taken back from the line', () => {
  it('is known as it is when its turn comes: what goes in line until then is as well', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One');
    const line = [mine('One')], first = send(c.hand, T, { text: 'Two', as: 'words', images: [] }).then(() => { line.push(mine('Two')); });
    const back = takeBack(c.hand, T, () => ({ line, which: line.length - 1 }));
    await vi.runAllTimersAsync();
    await first;
    expect(await back).toEqual({ ok: true, message: { text: 'Two', as: 'words', images: [] }, again: [{ of: 0, text: 'One', as: 'words', images: [] }] });
  });

  it('isn’t, while a person types there: later it can be', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One');
    c.claude.text = 'My own draft ';
    c.claude.before('sign', () => c.types('x'));
    expect(await taken(c, [mine('One')], 0)).toEqual({ ok: false, why: 'busy' });
    expect([c.claude.line, c.claude.text, keys(c)]).toEqual([['One'], 'My own draft x', ['x']]);
    letGo(c);
  });

  const taken = (c: Box, line: Theirs[], which: number) => settled(takeBack(c.hand, T, () => ({ line, which })));

  it('is out of it, and the others are in it again, in their order', async () => {
    for (const which of [0, 1, 2]) {
      const c = chatBox(), texts = ['One', 'Two\nand a half', 'Three'];
      c.claude.works('Add a test');
      c.claude.line.push(...texts);
      expect(await taken(c, texts.map((t) => mine(t)), which)).toEqual({ ok: true, message: { text: texts[which], as: 'words', images: [] }, again: [0, 1, 2].filter((i) => i !== which).map((of) => ({ of, text: texts[of], as: 'words', images: [] })) });
      expect([c.claude.line, c.claude.text, c.claude.at, c.claude.went]).toEqual([texts.filter((_, i) => i !== which), '', 'Add a test', []]);
      letGo(c);
    }
  });

  it('leaves nothing that who follows the keys takes for a draft; and one that is there is one still', async () => {
    for (const draft of ['', 'My own draft']) for (const how of ['stop', 'back'] as const) {
      const c = chatBox();
      if (draft) { c.types(draft); await vi.advanceTimersByTimeAsync(2000); }
      c.claude.works('Add a test');
      c.claude.line.push('One', 'Two');
      const line = [mine('One'), mine('Two')];
      expect(how === 'stop' ? await stopped(c, line) : await taken(c, line, 0)).toMatchObject({ ok: true });
      expect([how, c.claude.line, c.claude.text, c.counts()]).toEqual([how, how === 'stop' ? [] : ['Two'], draft, draft !== '']);
    }
  });

  it('leaves alone what is behind a command, and a person’s draft', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', '/context', 'Two', 'Three');
    c.claude.text = 'My own draft';
    const line = [mine('One'), there(null), mine('Two'), mine('Three')];
    expect(await taken(c, line, 2)).toEqual({ ok: true, message: { text: 'Two', as: 'words', images: [] }, again: [{ of: 3, text: 'Three', as: 'words', images: [] }] });
    expect([c.claude.line, c.claude.text, keys(c).filter((k) => k === UP)]).toEqual([['One', '/context', 'Three'], 'My own draft', [UP]]);
    // A command from the terminal, that nobody had read before, is known from then on.
    c.claude.line.splice(0, 9, '/context', 'Two');
    c.claude.atOnce = true;
    expect(await taken(c, [there(null), mine('Two')], 1)).toEqual({ ok: true, message: { text: 'Two', as: 'words', images: [] }, again: [{ of: 0, text: '/context', as: 'command', images: [] }] });
    expect(c.claude.line).toEqual(['/context']);
  });

  it('with its pictures; those of the others go in line again', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('[Image #1] What is this?', '[Image #2] And this?');
    expect(await taken(c, [mine('What is this?', ['/tmp/a.png']), mine('And this?', ['/tmp/b.png'])], 1)).toEqual({ ok: true, message: { text: 'And this?', as: 'words', images: ['/tmp/b.png'] }, again: [{ of: 0, text: 'What is this?', as: 'words', images: ['/tmp/a.png'] }] });
    expect(c.claude.line).toEqual(['[Image #1] What is this?']);
    // However long they take, the checks wait all the while.
    const d = chatBox(), all = ['a', 'b', 'c', 'd', 'e'].map((n) => mine(`This is ${n}`, [`/tmp/${n}.png`]));
    d.claude.works('Add a test');
    d.claude.line.push(...all.map((t, i) => t.text!.replace(/#\d+/, `#${i}`)));
    for (const n of [6, 7, 8, 9]) d.claude.instead('paste', () => { setTimeout(() => { d.claude.text = `[Image #${n}]`; }, 1900); });
    expect(await taken(d, all, 0)).toMatchObject({ ok: true, message: { text: 'This is a', as: 'words', images: ['/tmp/a.png'] }, again: [{ of: 1 }, { of: 2 }, { of: 3 }, { of: 4 }] });
    expect(d.claude.line).toEqual(['[Image #6] This is b', '[Image #7] This is c', '[Image #8] This is d', '[Image #9] This is e']);
  });

  it('with what was pasted in it; that of the others goes in line again as a paste', async () => {
    const one = about('Look: ', ' and tell me', 1), two = about('Or ', '', 2), c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push(one.shown, two.shown);
    expect(await taken(c, [{ ...one.its, mine: null }, { ...two.its, mine: two.again }], 1)).toEqual({ ok: true, message: two.again, again: [{ of: 0, ...one.again }] });
    expect([c.claude.line, c.claude.text]).toEqual([[`Look: ${block(LOG)}\n and tell me`], '']);
  });

  it('that went in meanwhile isn’t there to take', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    expect(await taken(c, [mine('One')], 0)).toEqual({ ok: false, why: 'went' });
    c.claude.line.push('Two');
    expect(await taken(c, [mine('One'), mine('Two')], 0)).toEqual({ ok: false, why: 'went', again: [{ of: 1, text: 'Two', as: 'words', images: [] }] });
    expect([c.claude.line, c.claude.text]).toEqual([['Two'], '']);
    // Known to have, before anything was looked at.
    expect(await taken(c, [mine('Two')], -1)).toEqual({ ok: false, why: 'went' });
    expect([c.claude.line, c.claude.got.filter((k) => k === UP).length]).toEqual([['Two'], 3]);
  });

  it('isn’t, where a picture that nobody else could send is in line with it', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', '[Image #1] What is this?');
    expect(await taken(c, [mine('One'), there('[Image #1] What is this?')], 0)).toEqual({ ok: false, why: 'image' });
    expect([keys(c), c.claude.line]).toEqual([[], ['One', '[Image #1] What is this?']]);
    // One nobody had told of: all of it stays in the terminal's box.
    expect(await taken(c, [mine('One')], 0)).toEqual({ ok: false, why: 'image', stays: true });
    expect([c.claude.line, c.claude.text]).toEqual([[], 'One\n[Image #1] What is this?']);
  });

  it('gives the others too, where they can’t go in line again', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One', 'Two', 'Three', 'Four');
    c.claude.before('enter', () => {});
    c.claude.instead('enter', () => {});
    expect(await taken(c, [mine('One'), mine('Two'), mine('Three'), mine('Four')], 1)).toEqual({ ok: true, message: { text: 'Two', as: 'words', images: [] }, line: [
      { of: 2, text: 'Three', as: 'words', images: [] }, { of: 3, text: 'Four', as: 'words', images: [] }
    ], again: [{ of: 0, text: 'One', as: 'words', images: [] }] });
    expect([c.claude.line, c.claude.text]).toEqual([['One'], '']);
  });

  it('isn’t where Claude is too late to give it back: it is in the terminal’s box then', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.text = 'My own draft';
    c.claude.line.push('One');
    late(c, UP, 9000);
    expect(await taken(c, [mine('One')], 0)).toEqual({ ok: false, why: 'silent', stays: true, left: 'My own draft' });
    expect([keys(c), c.claude.text]).toEqual([[UP], 'One']);
  });

  it('isn’t while something is open', async () => {
    const c = chatBox();
    c.claude.works('Add a test');
    c.claude.line.push('One');
    c.claude.opens('permission prompt');
    expect(await taken(c, [mine('One')], 0)).toEqual({ ok: false, why: 'request' });
    expect([c.claude.answered, c.claude.line]).toEqual([[], ['One']]);
  });
});
