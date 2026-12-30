import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeMenu } from '../../src/main/chat/close';
import { leave } from '../../src/main/chat/leave';
import { send } from '../../src/main/chat/send';
import { panelSeen } from '../../src/renderer/chat/panel';
import { claude, KIND, VERSION, type Claude } from './claude';
import { run, say, type Script } from './model';
import { box, prompts, rest, status } from './seen';

// How Claude Code ends when the chat asks it to.

const script: Script = { Wait: [[run('sleep 3', 'Wait')], [say('Waited.')]], Serve: [[run('sleep 60', 'Serve the shop', { run_in_background: true })], [say('It runs.')]] };
const go = (c: Claude, text: string) => send(c.hand, 'a1', { text, as: text.startsWith('/') ? 'command' : 'words', images: [] });
/** Its bridge went with it. */
async function isOver(c: Claude): Promise<void> {
  for (const end = Date.now() + 5000; c.bridges.at(-1) !== null; await c.sleep(20)) if (Date.now() > end) throw new Error(`Still there\n${c.screen()}`);
}

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`Claude Code ${VERSION}, ended from the chat, %s`, (renderer) => {
  it('is over at once; what a person had in its box is known', async () => {
    const c = await claude({ renderer, script });
    c.key('And the footer');
    await c.until('the words in its box', async () => (await box(c)) === 'And the footer');
    const from = Date.now();
    expect(await leave(c.hand, 'a1', () => status(c) === 'busy')).toEqual({ ok: true, left: 'And the footer' });
    expect(Date.now() - from).toBeLessThan(1500);
    await isOver(c);
  }, 60_000);

  it('by its command written in the chat too', async () => {
    const c = await claude({ renderer, script });
    expect(await go(c, '/exit')).toEqual({ ok: true, waits: false });
    await isOver(c);
  }, 60_000);

  it('never while it works: its turn goes on, and nothing was typed', async () => {
    const c = await claude({ renderer, script, args: ['--allowedTools', 'Bash'] });
    await go(c, 'Wait');
    await c.until('its command', () => c.said.some((m) => m.t === 'row'));
    expect(await leave(c.hand, 'a1', () => status(c) === 'busy')).toEqual({ ok: false, why: 'working' });
    await rest(c);
    expect([c.said.findLast((m) => m.t === 'end'), prompts(c), await box(c)]).toMatchObject([{ how: 'answer' }, ['Wait'], '']);
    // Nor a command for the shell, which is no turn of Claude's.
    expect(await send(c.hand, 'a1', { text: 'sleep 1; echo done > done.txt', as: 'shell', images: [] })).toMatchObject({ ok: true });
    await c.until('its command', () => status(c) === 'busy');
    expect(await leave(c.hand, 'a1', () => status(c) === 'busy')).toEqual({ ok: false, why: 'working' });
    await c.until('all of it', () => existsSync(join(c.project, 'done.txt')));
  }, 60_000);

  it('with something of its own running behind it asks first', async () => {
    const c = await claude({ renderer, script, args: ['--allowedTools', 'Bash'] });
    await go(c, 'Serve');
    await c.until('its answer', () => c.said.some((m) => m.t === 'end'));
    await rest(c);
    expect(await leave(c.hand, 'a1', () => status(c) === 'busy')).toEqual({ ok: true });
    await c.until('its question', () => status(c) === 'waiting' && panelSeen(c.lines()) && c.screen().includes('Background work is running'));
    expect(await closeMenu(c.hand, 'a1')).toEqual({ ok: true });
    await rest(c);
    expect(c.bridges.at(-1)).not.toBeNull();
  }, 60_000);
});
