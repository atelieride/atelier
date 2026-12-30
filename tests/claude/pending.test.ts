import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SendAs } from '@shared/chat/text';
import { describe, expect, it } from 'vitest';
import { marked, pasted } from '../support/pasted';
import { chat, words, type Chat } from './chat';
import { BIN, KIND, VERSION } from './claude';
import { run, say, type Script } from './model';
import { PICTURE } from './seen';

const as = (text: string, how: SendAs) => ({ text, as: how, images: [] });
const IN = { ok: true, waits: null }, STEP = { ok: true, waits: 'step' }, WORKING = { ok: true, waits: 'working' };
const WAIT: Script = { Wait: [[run('sleep 2', 'Wait')], [say('Waited.')]], '': [] }, BASH = ['--allowedTools', 'Bash'];
/** Claude is at its command. */
const atWork = async (c: Chat) => {
  await c.until('its command', () => c.live().blocks.some((b) => b.tool !== null && b.row !== null));
  await c.until('its prompt, read', async () => (await c.waiting()).length === 0);
};

/** With what was pasted between angle quotes. */
const LOG = Array.from({ length: 40 }, (_, i) => `at step ${i}: è ok 👍🏽`).join('\n'), TRACE = LOG.replaceAll('step', 'line'), MANY = Array.from({ length: 900 }, (_, i) => `line ${i} of a long one`).join('\n');
const its = (text: string) => ({ ...words(''), ...pasted(text) });

const LONG = [run('sleep 20', 'Wait')], key = async (c: Chat, text: string) => (await c.view()).pending.find((p) => p.text === text)!.key;

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`what waits for Claude Code ${VERSION}, %s`, (renderer) => {
  it('goes in in the order it was written, each once', async () => {
    const c = await chat({ renderer, args: BASH, script: WAIT }), picture = join(c.home, 'a.png');
    writeFileSync(picture, PICTURE);
    expect(await c.say('Wait')).toEqual(IN);
    await atWork(c);
    expect(await c.say('One')).toEqual(STEP);
    expect(await c.say({ ...words('What is this?'), images: [{ path: picture, name: 'a.png', thumb: null }] })).toEqual(STEP);
    for (const m of [as('/context', 'command'), words('/compact is a command, is it?'), as('echo x', 'shell'), words('Two')]) expect([m.text, await c.say(m)]).toEqual([m.text, WORKING]);
    expect(await c.waiting()).toEqual(['step: One', 'step: What is this?', 'working: /context', 'working: /compact is a command, is it?', 'working: echo x', 'working: Two']);
    await c.rests();
    // Words that Claude Code takes for a command of its own: Atelier stops it, which the terminal says too, and the person has them again.
    expect(await c.went()).toEqual(['Wait', 'One', '[Image #1] What is this?', '/context', '/compact', '!echo x', 'Two']);
    expect(await c.waiting()).toEqual(['stopped: /compact is a command, is it? (command)']);
  });

  it('is the person’s once Claude is stopped, and goes in again when they say so', async () => {
    const c = await chat({ renderer, args: BASH, script: { Wait: [LONG, [say('Waited.')]], '': [] } });
    await c.say('Wait');
    await atWork(c);
    for (const m of ['One', 'Two\n\nand a half']) expect(await c.say(m)).toEqual(STEP);
    expect(await c.say(as('/context', 'command'))).toEqual(WORKING);
    expect(await c.does.stop('a1', 'stop')).toEqual({ ok: true });
    expect(await c.waiting()).toEqual(['stopped: One', 'stopped: Two\n\nand a half', 'stopped: /context']);
    await c.sleep(2500);
    expect(await c.waiting()).toEqual(['stopped: One', 'stopped: Two\n\nand a half', 'stopped: /context']);
    expect(await c.does.takeBack('a1', await key(c, 'One'))).toEqual({ ok: true, message: words('One') });
    c.does.send('a1');
    await c.until('nothing waits', async () => (await c.waiting()).length === 0);
    await c.rests();
    expect((await c.went()).filter((p) => !p.startsWith('[Request'))).toEqual(['Wait', 'Two\n\nand a half', '/context']);
  });

  it('comes back from Claude Code’s own line, the others stay there; also what was written in the terminal', async () => {
    const c = await chat({ renderer, args: BASH, script: WAIT });
    await c.say('Wait');
    await atWork(c);
    for (const m of ['One', 'Two']) expect(await c.say(m)).toEqual(STEP);
    await c.type('From here');
    await c.until('all three', async () => (await c.waiting()).join() === 'step: One,step: Two,step: From here');
    expect(await c.does.takeBack('a1', await key(c, 'Two'))).toEqual({ ok: true, message: words('Two') });
    expect((await c.waiting()).toSorted()).toEqual(['step: From here', 'step: One']);
    await c.rests();
    expect([(await c.went()).toSorted(), await c.waiting()]).toEqual([['From here', 'One', 'Wait'], []]);
  });

  it('keeps what was pasted apart, the chat’s and the terminal’s, wherever it goes', async () => {
    const c = await chat({ renderer, args: BASH, script: { Wait: [LONG, [say('Waited.')]], '': [] } }), waits = async () => (await c.view()).pending.map((p) => marked(p));
    const all = [`See:«${LOG}»so?`, `«/clear\n${TRACE}»`, `${MANY} «${LOG}»`, 'Two\nlines'], theirs = `From here: «${TRACE}» and so`;
    await c.say('Wait');
    await atWork(c);
    for (const text of all) expect(await c.say(its(text))).toEqual(STEP);
    // In the terminal, whole lines: with the last one's break.
    c.key('From here: ');
    c.key(`\x1b[200~${TRACE.replaceAll('\n', '\r')}\r\x1b[201~`);
    await c.until('its label', async () => /\+40 lines\]$/.test((await c.does.draft('a1', false))?.text ?? 'x') || c.lines().some((l) => /Pasted text #\d+ \+40 lines/.test(l)));
    c.key(' and so');
    await c.sleep(300);
    c.key('\r');
    await c.until('all of them, read', async () => (await c.view()).pending.length === 5);
    expect(await waits()).toEqual([...all, theirs]);
    // One is taken back from among them; all come back; and go in as they were.
    const two = (await c.view()).pending[1]!.key, back = await c.does.takeBack('a1', two);
    expect([back.ok && marked(back.message), await waits()]).toEqual([all[1], [all[0], all[2], all[3], theirs]]);
    await c.sleep(500);
    expect(await waits()).toEqual([all[0], all[2], all[3], theirs]);
    expect(await c.does.stop('a1', 'stop')).toEqual({ ok: true });
    expect([await c.waiting().then((w) => w.map((x) => x.split(':')[0])), await waits()]).toEqual([Array(4).fill('stopped'), [all[0], all[2], all[3], theirs]]);
    c.does.send('a1');
    await c.until('nothing waits', async () => (await c.waiting()).length === 0, 30_000);
    await c.rests();
    // Right behind a paste words are told on a line of their own.
    const went = (await c.view()).turns.flatMap((t) => (t.prompt && !t.left ? [marked(t.prompt)] : []));
    expect(went.slice(1)).toEqual([`See:«${LOG}»\nso?`, all[2], all[3], theirs]);
  });

  it('what was pasted in a prompt Claude had said nothing to is there too when it is stopped', async () => {
    const c = await chat({ renderer, script: { '': [{ blocks: [say('Yes.')], wait: 5000 }] } });
    for (const text of [`See:«${LOG}»so?`, `«${LOG}\n»\n«${TRACE}»`, `${MANY} «${LOG}» so`, `So «${LOG}» ${MANY}`]) {
      expect([text.slice(0, 40), await c.say(its(text))]).toEqual([text.slice(0, 40), IN]);
      await c.sleep(300);
      const done = await c.does.stop('a1', 'stop') as { ok: true; key: string }, back = await c.does.takeBack('a1', done.key);
      expect([text.slice(0, 40), done.ok, back.ok && marked(back.message)]).toEqual([text.slice(0, 40), true, text]);
      expect(await c.waiting()).toEqual([]);
      await c.sleep(300);
    }
  });

  it('a prompt Claude had said nothing to is the person’s again when it is stopped', async () => {
    const c = await chat({ renderer, script: { '': [{ blocks: [say('Yes.')], wait: 5000 }] } });
    expect(await c.say('Go on\nwith this')).toEqual(IN);
    await c.sleep(300);
    const done = await c.does.stop('a1', 'stop');
    expect(done).toEqual({ ok: true, key: await key(c, 'Go on\nwith this') });
    expect(await c.does.takeBack('a1', (done as { key: string }).key)).toEqual({ ok: true, message: words('Go on\nwith this') });
    expect(await c.waiting()).toEqual([]);
  });

  it('goes into the session its own /clear begins', async () => {
    const c = await chat({ renderer, args: BASH, script: WAIT }), first = c.session()!.session_id;
    await c.say('Wait');
    await atWork(c);
    expect([await c.say(as('/clear', 'command')), await c.say('Hello')]).toEqual([WORKING, WORKING]);
    await c.until('another session', () => c.session()!.session_id !== first);
    await c.until('its words', async () => (await c.went()).includes('Hello'));
    await c.rests();
    expect([await c.waiting(), (await c.went()).at(-1)]).toEqual([[], 'Hello']);
  });

  it('and a Claude that has only just begun has it once it is there', async () => {
    const said: unknown[] = [];
    const c = await chat({ renderer, script: { '': [] }, first: ({ does }) => { void does.say('a1', words('Hello')).then((s) => said.push(s)); } });
    await c.until('its words', async () => (await c.went()).includes('Hello'));
    await c.rests();
    expect([said, await c.went(), await c.waiting()]).toEqual([[{ ok: true, waits: 'waking' }], ['Hello'], []]);
  });
});

describe.skipIf(!BIN).each(['fullscreen', 'classic'] as const)(`what waits for a Claude Code ${VERSION} with no bridge, %s`, (renderer) => {
  it('goes in once Claude rests, in its order', async () => {
    const c = await chat({ bridge: false, renderer, args: BASH, script: WAIT });
    expect(await c.say('Wait')).toEqual(IN);
    await c.until('it works', () => /esc to interrupt/.test(c.screen()));
    // One is as long as it can be to be drawn whole, the next a letter more; the last ones have what nobody sees.
    const all = ['One\nand a half', 'x'.repeat(799), 'y'.repeat(800), `${'\t'.repeat(3)}${'z'.repeat(790)}`, `/clear is where?\n${LOG}`, '\u202aSome\u202c mar\u200bks'];
    for (const m of [...all.map(words), as('echo x', 'shell'), words('Two')]) expect([m.text.slice(0, 20), await c.say(m)]).toEqual([m.text.slice(0, 20), WORKING]);
    await c.until('its last words', async () => (await c.went()).includes('Two'), 60_000);
    await c.rests();
    expect([await c.went(), await c.waiting()]).toEqual([['Wait', ...all.map((x) => x.replaceAll('\t', '    ').replace(/[\u202a\u202c\u200b]/g, '').trim()), '!echo x', 'Two'], []]);
  });

  it('is stopped as in the terminal, and what waited is the person’s', async () => {
    const c = await chat({ bridge: false, renderer, args: BASH, script: { Wait: [LONG, [say('Waited.')]], '': [] } });
    await c.say('Wait');
    await c.until('it works', () => /esc to interrupt/.test(c.screen()));
    expect(await c.say('One')).toEqual(WORKING);
    await c.sleep(500);
    expect(await c.does.stop('a1', 'stop')).toEqual({ ok: true });
    await c.until('it rests', () => !/esc to interrupt/.test(c.screen()));
    await c.sleep(1500);
    expect(await c.waiting()).toEqual(['stopped: One']);
  });
});
