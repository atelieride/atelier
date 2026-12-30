import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { changeMode } from '../../src/main/chat/mode';
import { send, type Outgoing } from '../../src/main/chat/send';
import { stop, takeBack, type Theirs } from '../../src/main/chat/stop';
import { claude, KIND, VERSION, type Claude } from './claude';
import { WINDOWS } from './home';
import { run, say, type Script } from './model';
import { box, mode, PICTURE, prompts, queued, rest, status } from './seen';

const words = (text: string, images: string[] = []): Outgoing => ({ text, as: 'words', images });
/** The chat's own message, as Claude Code has it in line. */
const mine = (text: string, images: string[] = []): Theirs => ({ text: images.map(() => '[Image #1] ').join('') + text, mine: words(text, images) });
const go = (c: Claude, m: Outgoing | string) => send(c.hand, 'a1', typeof m === 'string' ? words(m) : m);
const stopped = (c: Claude, line: Theirs[] = [], prompt: Theirs | null = null, how: 'stop' | 'send' = 'stop') => stop(c.hand, 'a1', () => ({ prompt, line }), how);
const change = (c: Claude, to: string) => changeMode(c.hand, 'a1', to);
/** Claude is at its command. */
const atWork = (c: Claude) => c.until('its command', () => c.said.some((m) => m.t === 'row'));
const LONG = Array.from({ length: 60 }, (_, i) => `line ${i} of a long message, which goes on and on`).join('\n'), LETTERS = 'Words that go on. '.repeat(700);
const BYPASS = { args: ['--allow-dangerously-skip-permissions'], settings: { skipDangerousModePermissionPrompt: true, permissions: { disableAutoMode: 'disable' } } };
const WAIT: Script = { Wait: [[run('sleep 3; touch late.txt', 'Wait')], [say('Waited.')]] }, BASH = ['--allowedTools', 'Bash'];

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`Claude Code ${VERSION}, stopped from the chat, %s`, (renderer) => {
  it('stops at once, with what it runs', async () => {
    const c = await claude({ renderer, args: BASH, script: { ...WAIT, Tell: [{ blocks: [say(LETTERS)], pace: 20 }] } });
    expect(await stopped(c)).toEqual({ ok: false, why: 'idle' });
    await go(c, 'Wait');
    await atWork(c);
    await c.sleep(500);
    const from = Date.now();
    expect(await stopped(c)).toEqual({ ok: true });
    expect([Date.now() - from < 1000, status(c)]).toEqual([true, 'idle']);
    // At rest already: its end is told a moment after.
    await c.until('its end', () => c.said.some((m) => m.t === 'end' && m.how === 'aborted'));
    await c.sleep(3500);
    expect(existsSync(join(c.project, 'late.txt'))).toBe(false);
    // While it writes, with something of a person's in the box.
    await go(c, 'Tell');
    await c.until('its words', () => c.said.filter((m) => m.t === 'text').length > 5);
    c.key('mine');
    await c.until('the draft', async () => await box(c) === 'mine');
    expect(await stopped(c)).toEqual({ ok: true });
    expect([status(c), await box(c)]).toEqual(['idle', 'mine']);
  });

  it('with one key, however late it gets to it, or a hook to its end: the next would clear a draft, or open a menu', async () => {
    const deaf = { type: 'command', command: process.execPath, args: ['-e', "for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => {}); setTimeout(() => {}, 4000);"] };
    const c = await claude({ renderer, args: BASH, settings: { hooks: { PreToolUse: [{ hooks: [deaf] }] } }, script: { Wait: [[run('sleep 20', 'Wait')], [say('Waited.')]] } });
    for (const late of WINDOWS ? [0] : [0, 900]) {
      await go(c, 'Wait');
      await c.until('its command', () => c.said.findLastIndex((m) => m.t === 'row') > c.said.findLastIndex((m) => m.t === 'turn'));
      await c.order({ t: 'fill', text: 'mine' });
      await c.sleep(300);
      const from = Date.now(), done = await stop(c.hand, 'a1', () => { if (late > 0) c.freeze(late); return { prompt: null, line: [] }; }, 'stop');
      expect([late, done, Date.now() - from < late + 600, status(c), await box(c)]).toEqual([late, { ok: true }, true, 'idle', 'mine']);
      await c.sleep(2500);
      expect([late, status(c), await box(c)]).toEqual([late, 'idle', 'mine']);
      await c.order({ t: 'fill', text: '' });
    }
  });

  it('also where something else takes the first keys: vim, its transcript, a panel', async () => {
    const c = await claude({ renderer, settings: { editorMode: 'vim' }, args: BASH, script: { Wait: [[run('sleep 20', 'Wait')], [say('Waited.')]] } });
    for (const first of ['', '\x0f', '/model']) {
      await go(c, 'Wait');
      await c.until('its command', () => c.said.findLastIndex((m) => m.t === 'row') > c.said.findLastIndex((m) => m.t === 'turn'));
      if (first.startsWith('/')) { await send(c.hand, 'a1', { text: first, as: 'command', images: [] }); await c.until('its panel', async () => !(await c.order({ t: 'read' })).ok); } else c.key(first);
      await c.sleep(400);
      expect([first, await stopped(c)]).toEqual([first, { ok: true }]);
      expect([status(c), await box(c)]).toEqual(['idle', '']);
      // And nothing of its own is open then.
      expect(await go(c, 'Hello')).toEqual({ ok: true, waits: false });
      await rest(c);
    }
  });

  it('gives back a message it had said nothing to, as it was, and leaves none in the terminal', async () => {
    const c = await claude({ renderer, script: { '': [{ blocks: [say('Yes.')], wait: 5000 }] } }), picture = join(c.home, 'a.png');
    writeFileSync(picture, PICTURE);
    for (const m of [words('Go on\nwith this '), words('What is this?', [picture]), words(LONG), words('/nonesuch is no command')]) {
      expect(await go(c, m)).toEqual({ ok: true, waits: false });
      await c.sleep(300);
      expect(await stopped(c, [], { text: m.images.length > 0 ? '[Image #1] What is this?' : m.text, mine: m })).toEqual({ ok: true, prompt: m });
      expect([status(c), await box(c)]).toEqual(['idle', '']);
    }
    // Written in the terminal; with a picture only that can send it.
    c.key('From here');
    await c.until('the words', async () => await box(c) === 'From here');
    c.key('\r');
    await c.sleep(300);
    expect(await stopped(c)).toEqual({ ok: true, prompt: words('From here') });
    c.key(`\x1b[200~${picture}\x1b[201~`);
    await c.until('its label', async () => /^\[Image #\d+\]/.test(await box(c) ?? ''));
    c.key('and this');
    await c.sleep(200);
    c.key('\r');
    await c.sleep(300);
    expect(await stopped(c)).toEqual({ ok: true, stays: true });
    expect(await box(c)).toMatch(/^\[Image #\d+\] ?and this$/);
  });

  it('gives back a command that runs, of its own and for the shell', async () => {
    const c = await claude({ renderer, script: { Go: [[say('Hello.')]], 'CRITICAL: Respond with TEXT ONLY': [{ blocks: [say(`<summary>${LETTERS}</summary>`)], pace: 40 }] } });
    expect(await go(c, { text: 'sleep 20', as: 'shell', images: [] })).toMatchObject({ ok: true });
    await c.sleep(400);
    expect(await stopped(c)).toEqual({ ok: true, prompt: { text: 'sleep 20', as: 'shell', images: [] } });
    expect(await box(c)).toBe('');
    await go(c, 'Go');
    await rest(c);
    expect(await go(c, { text: '/compact', as: 'command', images: [] })).toMatchObject({ ok: true });
    await c.sleep(600);
    expect(await stopped(c)).toEqual({ ok: true, prompt: { text: '/compact', as: 'command', images: [] } });
    expect([status(c), await box(c)]).toEqual(['idle', '']);
  });

  it('takes back what is in line first: nothing of it goes in, and a draft stays', async () => {
    const c = await claude({ renderer, args: BASH, script: { Wait: [[run('sleep 20', 'Wait')], [say('Waited.')]], After: [[say('Yes.')]] } }), picture = join(c.home, 'a.png');
    writeFileSync(picture, PICTURE);
    await go(c, 'Wait');
    await atWork(c);
    const line = [words('One'), words(LONG), words('What is this?', [picture]), words(LETTERS), words('Two\n\nand a half')];
    for (const m of line) expect(await go(c, m)).toEqual({ ok: true, waits: true });
    c.key('mine');
    await c.until('the draft', async () => await box(c) === 'mine');
    expect(await stopped(c, line.map((m) => mine(m.text, [...m.images])))).toEqual({ ok: true, line: line.map((m, of) => ({ of, ...m })) });
    expect([status(c), await box(c), c.counts()]).toEqual(['idle', 'mine', true]);
    await c.order({ t: 'fill', text: '' });
    await go(c, 'After');
    await rest(c);
    await c.until('its line', () => prompts(c).includes('After'));
    expect([prompts(c), queued(c)]).toEqual([['Wait', '[Request interrupted by user for tool use]', 'After'], []]);
  });

  it('with commands among it, written in the terminal', async () => {
    const c = await claude({ renderer, args: BASH, script: { Wait: [[run('sleep 20', 'Wait')], [say('Waited.')]] } });
    await go(c, 'Wait');
    await atWork(c);
    for (const text of ['One', '/context', '!echo x', 'Two']) { c.key(text.slice(0, 1)); await c.sleep(100); c.key(text.slice(1)); await c.sleep(200); c.key(' \r'); await c.sleep(300); }
    expect(await stopped(c, [{ text: 'One', mine: null }, { text: null, mine: null }, { text: 'echo x', mine: null }, { text: 'Two', mine: null }])).toEqual({ ok: true, line: [
      { of: 0, text: 'One', as: 'words', images: [] }, { of: 1, text: '/context', as: 'command', images: [] }, { of: 2, text: 'echo x', as: 'shell', images: [] }, { of: 3, text: 'Two', as: 'words', images: [] }
    ] });
    expect([status(c), await box(c)]).toEqual(['idle', '']);
  });

  it('declines the request that is open; what is in line comes back then too', async () => {
    const c = await claude({ renderer, script: { Make: [[say(LETTERS.slice(0, 900)), run('touch made.txt', 'Make a file')], [say('Made.')]], One: [{ blocks: [say('Yes.')], wait: 5000 }] } });
    await go(c, 'Make');
    await c.until('its words', () => c.said.some((m) => m.t === 'text'));
    expect([await go(c, 'One'), await go(c, 'Two')]).toEqual([{ ok: true, waits: true }, { ok: true, waits: true }]);
    await c.until('its request', () => /Do you want to proceed/.test(c.screen()));
    expect(await stopped(c, [mine('One'), mine('Two')])).toEqual({ ok: true, line: [{ of: 0, ...words('One') }, { of: 1, ...words('Two') }] });
    expect([status(c), await box(c), existsSync(join(c.project, 'made.txt'))]).toEqual(['idle', '', false]);
  });

  it('or goes on with it at once, when that is asked', async () => {
    const c = await claude({ renderer, args: BASH, script: { Wait: [[run('sleep 20', 'Wait')], [say('Waited.')]], One: [[say('Yes.')]] } });
    await go(c, 'Wait');
    await atWork(c);
    await go(c, 'One');
    expect(await stopped(c, [mine('One')], null, 'send')).toEqual({ ok: true });
    await rest(c);
    await c.until('the answer', () => prompts(c).includes('One'));
    expect(c.ends()).toBe(2);
  });

  it('a message is taken back from the line, and the others go in at their time, in their order', async () => {
    const c = await claude({ renderer, args: BASH, script: { Wait: [[run('sleep 3', 'Wait')], [say('Waited.')]] } }), picture = join(c.home, 'a.png');
    writeFileSync(picture, PICTURE);
    await go(c, 'Wait');
    await atWork(c);
    const line = [words('What is this?', [picture]), words('Two'), words('Three')];
    for (const m of line) await go(c, m);
    expect(await takeBack(c.hand, 'a1', () => ({ line: line.map((m) => mine(m.text, [...m.images])), which: 1 }))).toEqual({ ok: true, message: words('Two'), again: [{ of: 0, ...words('What is this?', [picture]) }, { of: 2, ...words('Three') }] });
    expect(await box(c)).toBe('');
    await rest(c);
    await c.until('the others', () => queued(c).length === 2);
    expect(queued(c).map((p) => (typeof p === 'string' ? p : JSON.stringify(p)))).toEqual([expect.stringMatching(/What is this\?/), 'Three']);
    // They are in, and nothing is in line any more.
    expect(await takeBack(c.hand, 'a1', () => ({ line: [mine('Three')], which: 0 }))).toEqual({ ok: false, why: 'went' });
    expect([await box(c), c.counts()]).toEqual(['', false]);
  });
});

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`Claude Code ${VERSION}, its mode chosen in the chat, %s`, (renderer) => {
  it('is in it, from any other, with a draft in the box', async () => {
    const c = await claude({ renderer, ...BYPASS, script: {} });
    // Nothing is in the box, nor for who only follows the keys; and what is there stays there for both.
    expect([await change(c, 'plan'), await box(c), c.counts()]).toEqual([{ ok: true }, '', false]);
    c.key('mine');
    await c.until('the draft', async () => await box(c) === 'mine');
    for (const to of ['plan', 'acceptEdits', 'default', 'acceptEdits', 'plan', 'default', 'default']) {
      expect([to, await change(c, to), mode(c), await box(c), c.counts()]).toEqual([to, { ok: true }, to, 'mine', true]);
    }
    // What this session doesn't have leaves it as it was.
    await change(c, 'plan');
    expect([await change(c, 'auto'), mode(c)]).toEqual([{ ok: false, why: 'not-offered', from: 'plan' }, 'plan']);
    // From where the keys don't reach the box, too.
    c.key('\x0f');
    await c.sleep(400);
    expect([await change(c, 'default'), mode(c), await box(c)]).toEqual([{ ok: true }, 'default', 'mine']);
  });

  it('allows nothing on the way: what comes meanwhile is asked, and a request that is open has no key', async () => {
    // It is in the mode that would run anything for a second and a half, and the command comes meanwhile.
    const c = await claude({ renderer, ...BYPASS, slow: (m) => (m.t === 'mode' && m.mode === 'bypassPermissions' ? 1500 : 0), script: { Make: [[say(LETTERS.slice(0, 200)), run("sh -c 'echo made > made.txt'", 'Make a file')], [say('Made.')]] } });
    expect(await change(c, 'plan')).toEqual({ ok: true });
    await go(c, 'Make');
    await c.until('its words', () => c.said.some((m) => m.t === 'text'));
    expect([await change(c, 'default'), mode(c)]).toEqual([{ ok: true }, 'default']);
    await c.until('its request', () => /Do you want to proceed/.test(c.screen()));
    expect(existsSync(join(c.project, 'made.txt'))).toBe(false);
    expect([await change(c, 'plan'), mode(c), status(c)]).toEqual([{ ok: false, why: 'request', from: 'default' }, 'default', 'waiting']);
  });
});
