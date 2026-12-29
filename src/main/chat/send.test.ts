import type { ScheduledPrompt } from '@shared/scheduled-prompts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatBox, T } from '../../../tests/support/chat-box';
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
/** The keys typed. */
const keys = (c: Box) => c.claude.got.filter((g) => !['hold', 'read', 'fill', 'expect', 'free'].includes(g));
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

describe('a message from the chat', () => {
  it('is put in the box as it was written, read back, and sent with one Enter while the checks wait', async () => {
    const c = chatBox();
    expect(await put(c, { text: 'Add a test\nfor the cart' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text]).toEqual([['Add a test\nfor the cart'], '']);
    expect(c.claude.got).toEqual(['hold', 'read', 'fill', 'expect', 'Enter', 'free']);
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

  it('two in a hurry go one after the other, in their order; one that can’t doesn’t stop the next', async () => {
    const c = chatBox();
    c.claude.instead('enter', () => {});
    const all = [go(c, { text: 'One' }), go(c, { text: 'Two' }), go(c, { text: 'Three' })];
    expect(await settled(Promise.all(all))).toEqual([{ ok: false, why: 'silent' }, { ok: true, waits: false }, { ok: true, waits: false }]);
    expect(c.claude.went).toEqual(['Two', 'Three']);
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
    c.schedules.length = 0;
    c.claude.before('expect', () => c.schedules.push(due));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'schedule' });
    none(c);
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

describe('after its Enter', () => {
  it('nothing in two seconds: it is taken out of the box, with no second Enter', async () => {
    for (const [m, typed] of [[{ text: 'Go on' }, []], [{ text: 'ls', as: 'shell' }, [paste('!ls ')]], [{ text: '', images: ['/tmp/a.png'] }, [paste('/tmp/a.png')]]] as const) {
      const c = chatBox();
      c.claude.instead('enter', () => {});
      expect(await put(c, m)).toEqual({ ok: false, why: 'silent' });
      expect([keys(c), c.claude.text, c.claude.went]).toEqual([[...typed, 'Enter'], '', []]);
      letGo(c);
    }
    // What a person does there meanwhile is no answer to it.
    const c = chatBox();
    c.claude.instead('enter', () => { c.said({ t: 'box', by: 'history' }); });
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'silent' });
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

  it('nor do they go in line, where it would take them for one without a word when their turn comes: a path may', async () => {
    const c = chatBox();
    c.claude.is('busy');
    expect(await put(c, { text: '/clear is what I typed' })).toEqual({ ok: false, why: 'command' });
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
    // What was changed in the middle of the message is no draft of anybody's: the message is in the chat.
    const e = chatBox();
    e.claude.before('enter', () => { e.claude.text = 'Go no '; });
    expect(await put(e, { text: 'Go on' })).toEqual({ ok: false, why: 'changed' });
    expect([e.claude.went, e.claude.text]).toEqual([[], '']);
    // Nor does a command come back: Claude Code doesn't put one it stopped in the box again.
    const d = chatBox();
    d.claude.before('enter', () => { d.claude.text += ' x'; });
    expect(await put(d, { text: '/effort high', as: 'command', names: ['effort'] })).toEqual({ ok: false, why: 'changed' });
    expect([d.claude.went, d.claude.text]).toEqual([[], '']);
  });
});

describe('what a person left in the terminal’s box', () => {
  it('is put aside for the message, and back after it', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft ';
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([['Go on'], 'My own draft ', false]);
    expect(await put(c, { text: '/effort high', as: 'command', names: ['effort'] })).toEqual({ ok: true, waits: false });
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
    c.claude.instead('fill', () => ({ why: 'dialog' }));
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: false, why: 'menu' });
    expect([c.claude.got, c.claude.text, c.claude.shell]).toEqual([['hold', 'read', 'fill', 'read', 'free'], 'git sta', true]);
  });

  it('a command for the shell is one again, with nothing run', async () => {
    const c = chatBox();
    c.claude.text = 'git sta';
    c.claude.shell = true;
    expect(await put(c, { text: 'Go on' })).toEqual({ ok: true, waits: false });
    expect([c.claude.went, c.claude.text, c.claude.shell]).toEqual([['Go on'], 'git sta', true]);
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
    expect(await put(c, { text: '/config', as: 'command', names: ['config'] })).toEqual({ ok: true, waits: false, left: 'My own draft' });
    const d = chatBox();
    d.claude.text = 'My own draft';
    d.claude.before('fill', () => {});
    d.claude.instead('fill', () => ({ why: 'dialog' }));
    expect(await put(d, { text: 'Go on' })).toEqual({ ok: true, waits: false, left: 'My own draft' });
  });
});

describe('a command', () => {
  it('goes by any name it may be called, with its words', async () => {
    const c = chatBox();
    expect(await put(c, { text: '/cost', as: 'command', names: ['cost', 'usage'] })).toEqual({ ok: true, waits: false });
    expect(await put(c, { text: '/tidy my cart.md\nand say so ', as: 'command' })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual(['/usage', '/tidy my cart.md\nand say so']);
  });

  it('that would become another is stopped', async () => {
    const c = chatBox();
    expect(await put(c, { text: '/cost', as: 'command', names: ['cost'] })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text]).toEqual([[], '']);
  });

  it('while Claude works runs at once or waits in line, whichever it is', async () => {
    const c = chatBox();
    c.claude.is('busy');
    expect(await put(c, { text: '/effort high', as: 'command' })).toEqual({ ok: true, waits: false });
    expect(await put(c, { text: '/compact', as: 'command' })).toEqual({ ok: true, waits: true });
    expect([c.claude.went, c.claude.line]).toEqual([['/effort high'], ['/compact']]);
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
    expect(c.claude.got.filter((g) => g === 'fill')).toHaveLength(2);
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

  it('isn’t run where the box didn’t turn to the shell, nor becomes words', async () => {
    const c = chatBox();
    c.claude.instead('paste', () => { c.claude.text = '!ls'; });
    expect(await put(c, { text: 'ls', as: 'shell' })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text, c.claude.got.includes('Enter')]).toEqual([[], '', false]);
  });

  it('is stopped if by its Enter the box isn’t the shell’s any more: Claude never reads it as words', async () => {
    const c = chatBox();
    c.claude.before('enter', () => { c.claude.shell = false; });
    expect(await put(c, { text: 'ls', as: 'shell' })).toEqual({ ok: false, why: 'changed' });
    expect([c.claude.went, c.claude.text]).toEqual([[], '']);
  });

  it('isn’t typed over a request that comes just before', async () => {
    const c = chatBox();
    c.claude.before('fill', () => c.claude.opens('permission prompt'));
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

describe('pictures', () => {
  it('go first, each once the box shows the one before, and then the words', async () => {
    const c = chatBox();
    expect(await put(c, { text: 'What are these?', images: ['/tmp/a.png', '/tmp/b.jpg'] })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual(['[Image #1][Image #2] What are these?']);
    expect(keys(c)).toEqual([paste('/tmp/a.png'), paste('/tmp/b.jpg'), 'Enter']);
    letGo(c);
  });

  it('go with no words too', async () => {
    const c = chatBox();
    expect(await put(c, { text: '', images: ['/tmp/a.png'] })).toEqual({ ok: true, waits: false });
    expect(c.claude.went).toEqual(['[Image #1]']);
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
