import { describe, expect, it } from 'vitest';
import { closeMenu } from '../../src/main/chat/close';
import { send } from '../../src/main/chat/send';
import { panelSeen, peekEnd, peekTop } from '../../src/renderer/chat/panel';
import { claude, KIND, VERSION, type Claude } from './claude';
import { run, say, type Script } from './model';
import { box, rest, status } from './seen';

// What Claude Code opens over its prompt's box: whether its bridge tells of it, how it is drawn, and how it is closed.

const LONG = ['Before the rule.', '---', 'Press esc to close', '| a | b |\n|---|---|\n| 1 | 2 |', ...Array.from({ length: 30 }, (_, i) => `Paragraph ${i}: the total of the cart is computed once.`)].join('\n\n');
const script: Script = { Tell: [[say(LONG)]], Wait: [[run('sleep 6', 'Wait')], [say('Waited.')]], Clean: [[run('rm -rf dist', 'Remove what was built')], [say('Cleaned.')]] };
const go = (c: Claude, text: string) => send(c.hand, 'a1', { text, as: text.startsWith('/') ? 'command' : 'words', images: [] });
const isOpen = (c: Claude) => c.until('something open', async () => (await c.order({ t: 'read' })).why === 'dialog');
/** It is on the screen as a panel is, under a line of its own: its first words. */
const drawn = (c: Claude) => c.until('its panel', () => { const rows = c.lines(), top = peekTop(rows); return panelSeen(rows) && top !== null && rows.slice(top + 1).find((r) => r.trim() !== '')?.trim(); });
/** What the bridge told of how the session is, from there on. */
const told = (c: Claude, from: number) => c.said.slice(from).flatMap((m) => (m.t === 'state' ? [m.for ?? m.status] : []));
const PANELS: [string, RegExp][] = [
  ['/config', /Config/], ['/model', /^Select model/], ['/permissions', /Permissions/], ['/status', /Status/], ['/usage', /Usage/], ['/help', /Claude Code|general/i], ['/theme', /Theme/i], ['/hooks', /Hooks/i], ['/memory', /Memory/i], ['/login', /Login/]
];

describe.skipIf(KIND !== 'full').each(['fullscreen', 'classic'] as const)(`what Claude Code ${VERSION} opens, %s`, (renderer) => {
  it('at rest is told, drawn under a line of its own, and closed by Esc', async () => {
    const c = await claude({ renderer, script });
    await go(c, 'Tell');
    await c.sleep(300);
    await rest(c);
    expect(panelSeen(c.lines()), 'its words').toBe(false);
    for (const [name, title] of PANELS) {
      const from = c.said.length;
      expect(await go(c, name), name).toEqual({ ok: true, waits: false });
      await isOpen(c);
      expect(await drawn(c), name).toMatch(title);
      expect(peekEnd(c.lines(), renderer === 'fullscreen'), name).toBeGreaterThan(peekTop(c.lines())! + 3);
      expect(told(c, from), name).toContain('dialog open');
      expect(await closeMenu(c.hand, 'a1'), name).toEqual({ ok: true });
      await rest(c);
      await c.until(`${name} gone`, () => !panelSeen(c.lines()));
      expect(await box(c), name).toBe('');
    }
  }, 120_000);

  it('while Claude works is drawn, and told by nobody; closed, Claude goes on', async () => {
    const c = await claude({ renderer, script, args: ['--allowedTools', 'Bash'] });
    for (const name of ['/model', '/permissions', '/btw what is this?']) {
      await go(c, 'Wait');
      await c.until('its command', () => c.said.findLastIndex((m) => m.t === 'row') > c.said.findLastIndex((m) => m.t === 'turn'));
      const from = c.said.length;
      expect(panelSeen(c.lines())).toBe(false);
      expect(await go(c, name), name).toEqual({ ok: true, waits: false });
      await isOpen(c);
      await c.until(`${name}, drawn`, () => panelSeen(c.lines()));
      expect(told(c, from), name).not.toContain('dialog open');
      // Another one doesn't take its place.
      expect(await go(c, '/status'), name).toEqual({ ok: false, why: 'menu' });
      expect(await closeMenu(c.hand, 'a1'), name).toEqual({ ok: true });
      await c.until(`${name} gone`, () => !panelSeen(c.lines()));
      await rest(c);
      expect(c.said.findLast((m) => m.t === 'end'), name).toMatchObject({ how: 'answer' });
    }
  }, 120_000);

  it('a request isn’t one, and Atelier’s own Esc never answers it: not even one that comes under a panel', async () => {
    const c = await claude({ renderer, script });
    await go(c, 'Clean');
    await c.until('the request', () => status(c) === 'waiting' && c.screen().includes('Do you want to proceed?'));
    expect([panelSeen(c.lines()), await closeMenu(c.hand, 'a1')]).toEqual([false, { ok: false, why: 'request' }]);
    expect([status(c), c.screen().includes('Do you want to proceed?')]).toEqual(['waiting', true]);
    c.key('\x1b');
    await rest(c);
    // Its panel is still what is drawn, and has the keys.
    await go(c, 'Clean');
    await go(c, '/model');
    await isOpen(c);
    if (status(c) !== 'waiting') await c.until('the request', () => status(c) === 'waiting');
    await c.sleep(300);
    if (panelSeen(c.lines())) {
      expect(await closeMenu(c.hand, 'a1')).toEqual({ ok: false, why: 'request' });
      expect(await drawn(c)).toMatch(/^Select model/);
      c.key('\x1b');
      await c.until('the request, drawn', () => c.screen().includes('Do you want to proceed?'));
      expect(status(c)).toBe('waiting');
    }
  }, 60_000);

  it('with nothing open no key is typed; and signing in is a command of its own', async () => {
    const c = await claude({ renderer, script, args: ['--allowedTools', 'Bash'] });
    await go(c, 'Wait');
    await c.until('its command', () => c.said.some((m) => m.t === 'row'));
    expect(await closeMenu(c.hand, 'a1')).toEqual({ ok: true });
    await rest(c);
    expect(c.said.findLast((m) => m.t === 'end')).toMatchObject({ how: 'answer' });
    expect((await c.order({ t: 'commands' })).commands?.map((x) => x.name)).toContain('login');
  }, 60_000);

  it('the question it may begin with is drawn as they are, and told by the bridge’s first words alone', async () => {
    const c = await claude({ renderer, script, settings: { permissions: { defaultMode: 'acceptEdits' } } });
    expect(await drawn(c)).toMatch(/auto mode/i);
    expect([(await c.order({ t: 'read' })).why, c.said.find((m) => m.t === 'now'), told(c, 0)]).toMatchObject(['dialog', { status: 'waiting', for: 'dialog open' }, []]);
  }, 60_000);
});
