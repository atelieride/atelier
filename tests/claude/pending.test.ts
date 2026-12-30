import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SendAs } from '@shared/chat/text';
import { describe, expect, it } from 'vitest';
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
    for (const m of [words('One\nand a half'), as('echo x', 'shell'), words('Two')]) expect([m.text, await c.say(m)]).toEqual([m.text, WORKING]);
    await c.until('its last words', async () => (await c.went()).includes('Two'), 30_000);
    await c.rests();
    expect([(await c.went()).map((p) => p.replace(/<\/?pasted_content[^>]*>/g, '').trim()), await c.waiting()]).toEqual([['Wait', 'One\nand a half', '!echo x', 'Two'], []]);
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
