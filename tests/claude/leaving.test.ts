import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeMenu } from '../../src/main/chat/close';
import { leave } from '../../src/main/chat/leave';
import { send } from '../../src/main/chat/send';
import { panelSeen } from '../../src/renderer/chat/panel';
import { chat } from './chat';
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

  it('one in which nothing was said begins again under its own id: there is nothing to resume until something is', async () => {
    const c = await chat({ renderer, script }), id = c.session()!.session_id;
    /** Ended, and started again so; the message is the next one of the same conversation. */
    const goesOn = async (flag: string, text: string) => {
      // Its screen may say for a moment longer that it works.
      await c.until('its leave', async () => (await c.does.leave('a1')).ok);
      await c.until('its end', () => c.over());
      await c.again([flag, id]);
      await c.until('its bridge', () => c.live().bridge === 'on');
      await c.until('its session', () => c.session()?.session_id === id && !c.ended());
      expect(await c.say(text)).toEqual({ ok: true, waits: null });
      await c.rests();
      return [c.session()!.session_id === id, ...await c.went()];
    };
    expect(existsSync(c.session()!.transcript_path)).toBe(false);
    expect(await goesOn('--session-id', 'Hello')).toEqual([true, 'Hello']);
    expect(await goesOn('--resume', 'And then')).toEqual([true, 'Hello', 'And then']);
  }, 90_000);

  it('between two of its sessions there is none until all that is run at the end of one is over: it hasn’t left', async () => {
    const slow = { type: 'command', command: `"${process.execPath}" -e "setTimeout(() => {}, 4000)"`, timeout: 10 };
    const c = await claude({ renderer, script, settings: { hooks: { SessionEnd: [{ hooks: [slow] }] } } }), first = c.session()!.session_id;
    await go(c, '/clear');
    await c.until('its end', () => c.ended());
    const from = Date.now();
    await c.until('another session', () => c.session()!.session_id !== first);
    expect([Date.now() - from > 2500, c.over()]).toEqual([true, false]);
  }, 60_000);
});
