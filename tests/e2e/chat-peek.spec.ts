import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AtelierApi } from '../../src/shared/api';
import { shop, writeShop } from '../support/chat-story';
import { SHOTS, chat, claudeSession, command, face, field, launch, menu, missed, say, settled, stop, terminal, transcript, type Launched } from './chat-app';
import { MODELS, SETTINGS, Screen, seen, type Drawn } from './chat-screen';
import { talking, type Talk } from './chat-talk';
import { NO_PROBLEMS, layoutProblems, rested } from './layout';
import { look } from './shots';

// The terminal over the chat, for what lives there: a panel or a menu of Claude Code's own, or what it asks with every
// choice it offers.

test.skip(process.platform !== 'darwin', 'the fake Claude is a POSIX script; on Windows chat-real.manual.ts opens the panels');

const ESC = '\x1b', DOWN = '\x1b[B';
const sheet = (win: Page) => chat(win).getByRole('group', { name: 'Terminal' });
const dock = (win: Page) => chat(win).locator('.chat-dock');
const state = (win: Page) => dock(win).locator('.chat-now');
const words = (win: Page) => state(win).locator('.chat-now-w');
const button = (l: Locator, name: string) => l.getByRole('button', { name, exact: true });
/** The way to what Claude asks: its card's, or the state line's while it has none. */
const asked = (win: Page) => dock(win).getByRole('button', { name: /^(In|Show) Terminal$/ });
/** Every place the sheet has from now on. */
const moves = async (win: Page): Promise<() => Promise<string[]>> => {
  await still(win);
  await win.evaluate(() => {
    const w = window as unknown as { moved: string[] }, slot = document.querySelector<HTMLElement>('.terminal-slot[data-peek]')!, place = () => ['up', 'cut', 'bottom'].map((n) => slot.style.getPropertyValue(`--peek-${n}`)).join(' ');
    w.moved = [place()];
    new MutationObserver(() => { const now = place(); if (now.trim() && now !== w.moved.at(-1)) w.moved.push(now); }).observe(slot, { attributes: true, attributeFilter: ['style'] });
  });
  return () => win.evaluate(() => (window as unknown as { moved: string[] }).moved);
};
/** The bar of a session that is over. */
const over = (win: Page) => chat(win).getByRole('group', { name: 'A session that is over' });
/** The chat under the sheet can't be had. */
const away = (win: Page) => chat(win).locator('.chat-view, .chat-dock').evaluateAll((all) => all.map((e) => (e as HTMLElement).inert));
const set = (win: Page, to: object) => win.evaluate((v) => (window as unknown as { atelier: AtelierApi }).atelier.settings.set(v), to);
/** Who has the keyboard. */
const keys = (win: Page) => win.evaluate(() => {
  const e = document.activeElement;
  return !e || e === document.body ? 'nobody' : e.closest('[data-term-slot]') ? 'terminal' : e.closest('.chat-write') ? 'field' : e.getAttribute('aria-label') ?? e.className;
});

/** It has come all the way up. */
const still = (win: Page) => sheet(win).evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)).then(() => {}));
/** It is up, with its first words and its last ones there to be seen. */
const shows = async (win: Page, first: string, last: string): Promise<void> => {
  await expect(sheet(win)).toBeVisible();
  await still(win);
  await expect.poll(async () => { const { words: all = [], cut = [] } = (await seen(win)) ?? {}; return [all[0], all.at(-1), ...cut]; }).toEqual([first, last]);
  await settled(win);
};

interface Given { l: Launched; win: Page; t: Talk; screen: Screen }
/** `clocked`: the test has a hand in the page's clock, from the beginning. */
async function peeking(does: (o: Given) => Promise<void>, o: Parameters<typeof launch>[0] & { clocked?: true } = {}): Promise<void> {
  const screen = new Screen(), l = await launch({ size: [1166, 900], box: true, ...o, extra: { ...screen.env, ...o.extra } });
  try {
    writeShop(l.project);
    if (o.clocked) await l.win.clock.install();
    const t = await talking(l, 'Checkout totals', shop);
    screen.of = (await chat(l.win).getAttribute('data-chat'))!;
    await does({ l, win: l.win, t, screen });
  } finally {
    await stop(l);
  }
}
/** A command goes from the field. */
async function sends({ win, t }: Given, name: string): Promise<void> {
  const went = [...t.box.went, name];
  await win.keyboard.type(`${name} `);
  await win.keyboard.press('Enter');
  await expect.poll(() => t.box.went, { intervals: [10] }).toEqual(went);
}
/** One goes while the person is already somewhere else. */
async function goes({ win, t, screen }: Given, name: string): Promise<void> {
  const went = [...t.box.went, name];
  await win.evaluate(([id, text]) => (window as unknown as { atelier: AtelierApi }).atelier.chat.send(id!, { text: text!, as: 'command', images: [] }), [screen.of, name]);
  expect(t.box.went).toEqual(went);
}
/** What it opens, told and drawn. */
function opens({ t, screen }: Given, its: Drawn, levels = 1): void {
  t.box.opens('dialog open');
  t.box.levels = levels;
  screen.panel(its);
}
/** It is closed, by the keys that reach it: Claude Code draws its prompt's box again, and nothing is said of it any more. */
async function shuts({ win, t, screen }: Given): Promise<void> {
  await expect.poll(() => t.box.over, { intervals: [10] }).toBe(false);
  screen.shut();
  if (await chat(win).count() > 0) await expect(words(win)).not.toHaveText('Claude Code opened a menu');
  await settled(win);
}

test('a command that opens a panel brings the terminal up on it: the keys are the terminal’s, and the field’s again after', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o, before = screen.told().length;
    await sends(o, '/model');
    opens(o, MODELS);
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    await expect(sheet(win)).toContainText('This one lives in the terminal');
    // On its spot: what is open and nothing else, under the head, with the chat over it.
    const at = (await seen(win))!;
    expect([at.over >= 2, at.over < 14, at.under > 10, at.under < 40, at.head > 100], JSON.stringify(at)).toEqual([true, true, true, true, true]);
    await look(win, `${SHOTS}/peek-model.png`, { settle: 400 });
    expect([await keys(win), await away(win)]).toEqual(['terminal', [true, true]]);
    await win.keyboard.press('ArrowDown');
    await expect.poll(() => t.box.answered).toEqual([DOWN]);
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    await expect(terminal(win)).toHaveCount(0);
    expect([await keys(win), await away(win)]).toEqual(['field', [false, false]]);
    await win.keyboard.type('Now fix it');
    await expect(field(win)).toHaveValue('Now fix it');
    // Nothing was drawn again for another size.
    expect(new Set(screen.told().slice(before - 1)).size).toBe(1);
  });
});

test('its cross closes what a command opened, however many levels in it is, and leaves the terminal at its box', async () => {
  await peeking(async (o) => {
    const { win, t } = o;
    await sends(o, '/config');
    opens(o, SETTINGS, 2);
    await shows(win, 'Status   Config   Usage   Stats', 'enter to change · / to search · esc to go back');
    // What is said of it is never seen while it closes.
    await win.evaluate(() => {
      const w = window as unknown as { said: string[] }, line = document.querySelector('.chat-now')!;
      w.said = [];
      new MutationObserver(() => { w.said.push(line.textContent ?? ''); }).observe(line, { childList: true, subtree: true, characterData: true });
    });
    await button(sheet(win), 'Close').click();
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
    await shuts(o);
    expect(t.box.answered).toEqual([ESC, ESC]);
    await win.waitForTimeout(300);
    expect((await win.evaluate(() => (window as unknown as { said: string[] }).said)).filter((s) => s.includes('menu'))).toEqual([]);
    await expect(button(state(win), 'Show Terminal')).toHaveCount(0);
  });
});

test('all of the terminal is a click away, or the chat’s own keys', async () => {
  await peeking(async (o) => {
    const { l, win, t } = o;
    await sends(o, '/model');
    opens(o, MODELS);
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    await button(sheet(win), 'Open Terminal').click();
    await expect(chat(win)).toHaveCount(0);
    await expect(face(win, 'Terminal')).toBeChecked();
    // Whole, where it always is.
    await expect(terminal(win).locator('.xterm-rows')).toContainText('Paragraph 3');
    expect(await terminal(win).evaluate((e) => [e.getAttribute('data-peek'), getComputedStyle(e).translate, getComputedStyle(e).clipPath, getComputedStyle(e).zIndex])).toEqual([null, 'none', 'none', 'auto']);
    expect(await keys(win)).toBe('terminal');
    // Back at the chat it isn't up again by itself: what is open there is said, with the way to it.
    await face(win, 'Chat').click();
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
    await button(state(win), 'Show Terminal').click();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    expect(await keys(win)).toBe('terminal');
    await menu(l.app, 'Toggle Chat');
    await expect(chat(win)).toHaveCount(0);
    expect(await keys(win)).toBe('terminal');
    await win.keyboard.press('Escape');
    await shuts(o);
    expect(t.box.answered).toEqual([ESC]);
    await menu(l.app, 'Toggle Chat');
    await expect(chat(win)).toBeVisible();
    await expect(words(win)).not.toHaveText('Claude Code opened a menu');
    await expect(sheet(win)).toHaveCount(0);
  });
});

test('the older renderer draws it under all that was said: it is there, wherever that was scrolled to', async () => {
  await peeking(async (o) => {
    const { l, win, t, screen } = o, rows = terminal(win).locator('.xterm-rows');
    // With little said, half of the terminal is blank under it: it stands at the foot of the sheet all the same.
    screen.said(6);
    await sends(o, '/model');
    t.box.opens('dialog open');
    screen.older();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    const blank = await win.evaluate(() => { const all = [...document.querySelectorAll('.terminal-slot[data-peek] .xterm-rows > div')].map((r) => (r.textContent ?? '').trim()); return all.length - 1 - all.findLastIndex((r) => r !== ''); }), low = (await seen(win))!;
    expect([blank > 8, low.over >= 2, low.over < 14, low.under > 10, low.under < 40], JSON.stringify({ blank, ...low })).toEqual([true, true, true, true, true]);
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);

    await face(win, 'Terminal').click();
    screen.said(90);
    await expect(rows).toContainText('Paragraph 90:');
    await terminal(win).hover();
    await win.mouse.wheel(0, -500);
    await expect(rows).not.toContainText('Paragraph 90:');
    await menu(l.app, 'Toggle Chat');
    await expect(field(win)).toBeFocused();
    await sends(o, '/model');
    t.box.opens('dialog open');
    screen.older();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    const at = (await seen(win))!;
    expect([at.over >= 2, at.over < 14, at.under > 10, at.under < 40], JSON.stringify(at)).toEqual([true, true, true, true]);
    // Where that is in all of it says nothing here.
    await expect(terminal(win).locator('.xterm-scrollable-element > .scrollbar.vertical')).toBeHidden();
    await look(win, `${SHOTS}/peek-older.png`, { settle: 300 });
    // The terminal's own find is under the head, not behind it.
    await win.keyboard.press('Meta+f');
    const find = terminal(win).locator('.find-card');
    await expect(find.getByRole('textbox', { name: 'Find' })).toBeFocused();
    const [card, head] = await Promise.all([find.boundingBox(), sheet(win).locator('header').boundingBox()]);
    expect(card!.y).toBeGreaterThanOrEqual(head!.y + head!.height);
    await win.keyboard.press('Escape');
    await expect.poll(() => keys(win)).toBe('terminal');
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
  });
});

test('a session that ends while it is up leaves the terminal whole', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    await sends(o, '/model');
    opens(o, MODELS);
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    t.cut();
    await say(win, 'ev:session-end');
    screen.shut();
    await expect(sheet(win)).toHaveCount(0);
    await expect(over(win)).toBeVisible();
    expect(await away(win)).toEqual([false, false]);
    await face(win, 'Terminal').click();
    expect(await terminal(win).evaluate((e) => [e.getAttribute('data-peek'), getComputedStyle(e).clipPath])).toEqual([null, 'none']);
  });
});

test('one that is gone while it is up leaves the keyboard to its conversation: what is typed on isn’t for its shell', async () => {
  await peeking(async (o) => {
    const { win, t } = o;
    await sends(o, '/model');
    opens(o, MODELS);
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    expect(await keys(win)).toBe('terminal');
    t.cut();
    await say(win, 'ev:exit');
    await expect(sheet(win)).toHaveCount(0);
    await expect(over(win)).toBeVisible();
    expect(await keys(win)).toBe('field');
    await win.keyboard.type('echo stray');
    await expect(field(win)).toHaveValue('echo stray');
    // Asked for, the shell has the keyboard, and nothing of that.
    await face(win, 'Terminal').click();
    await expect.poll(() => keys(win)).toBe('terminal');
    await expect(terminal(win)).not.toContainText('stray');
  });
});

test('nor does it stay up for nothing once its Claude is gone', async () => {
  await peeking(async (o) => {
    const { win, t } = o;
    t.cut();
    await missed(win);
    await around(win, /^Next mode/);
    await expect(sheet(win)).toHaveCount(1);
    await expect.poll(() => keys(win)).toBe('terminal');
    await settled(win);
    await say(win, 'ev:exit');
    await expect(sheet(win)).toHaveCount(0);
    await expect(over(win)).toBeVisible();
    expect(await keys(win)).toBe('field');
    await win.keyboard.type('echo stray');
    await expect(field(win)).toHaveValue('echo stray');
  }, { clocked: true });
});

/** Held for longer than anything takes. */
async function holds(win: Page, key: string): Promise<void> {
  for (let i = 0; i < 30; i++) { await win.keyboard.down(key); await win.waitForTimeout(30); }
  await win.keyboard.up(key);
}

test('an Enter still held as the terminal comes up, or pressed again, picks nothing there', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    await win.keyboard.type('/model ');
    await win.keyboard.down('Enter');
    await expect.poll(() => t.box.went, { intervals: [10] }).toEqual(['/model']);
    opens(o, MODELS);
    await expect(sheet(win)).toBeVisible();
    await holds(win, 'Enter');
    expect([await keys(win), t.box.answered]).toEqual(['terminal', []]);
    await win.keyboard.press('ArrowDown');
    await expect.poll(() => t.box.answered).toEqual([DOWN]);
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    // What Claude asks, by the button and from the keyboard: no yes comes of the Enter that brings it up.
    await t.asks('Clean up');
    t.calls('Bash', { command: 'rm -rf dist' });
    t.box.opens('permission prompt');
    await say(win, 'ev:permission');
    await expect(words(win)).toHaveText('Waiting for your answer');
    await expect.poll(() => t.box.over).toBe(true);
    screen.request();
    const answered = t.box.answered.length;
    await button(state(win), 'Show Terminal').focus();
    await win.keyboard.down('Enter');
    await expect(sheet(win)).toBeVisible();
    await win.keyboard.press('y');
    await holds(win, 'Enter');
    expect([await keys(win), t.box.answered.slice(answered)]).toEqual(['terminal', []]);
    await win.keyboard.press('1');
    await expect.poll(() => t.box.answered.slice(answered)).toEqual(['1']);
    // Nor of the one that brings all of the terminal in front.
    const whole = button(sheet(win), 'Open Terminal');
    await whole.focus();
    expect(await whole.evaluate((e) => [e.matches(':focus-visible'), getComputedStyle(e).boxShadow !== 'none'])).toEqual([true, true]);
    await win.keyboard.down('Enter');
    await expect(chat(win)).toHaveCount(0);
    await holds(win, 'Enter');
    expect([await keys(win), t.box.answered.slice(answered)]).toEqual(['terminal', ['1']]);
    await win.keyboard.press('2');
    await expect.poll(() => t.box.answered.slice(answered)).toEqual(['1', '2']);
  });
});

test('one that comes again as the panel goes sends nothing half written, and an Esc stops nothing', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    await t.asks('Go through the totals');
    t.text('Let me look.');
    await win.keyboard.type('Half a mess');
    t.box.over = true;
    screen.panel();
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    await button(state(win), 'Show Terminal').click();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.answered).toEqual(['\r']);
    t.box.over = false;
    screen.shut();
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
    await win.keyboard.press('Enter');
    await win.keyboard.press('Escape');
    // Letters are written.
    await win.keyboard.type('age');
    await expect(field(win)).toHaveValue('Half a message');
    await settled(win);
    expect([t.box.went, t.box.line.length]).toEqual([[], 0]);
    await expect(words(win)).toHaveText('Writing the answer');
    await expect(field(win)).toHaveValue('Half a message');
    await win.keyboard.press('Enter');
    await expect(field(win)).toHaveValue('');
  });
});

test('a menu nobody asked for here is said, with a button for it: put away, it stays as it is', async () => {
  await peeking(async (o) => {
    const { win, t } = o;
    await win.keyboard.type('Half a mess');
    opens(o, { title: 'Make auto mode your default permission mode?', rows: ['', '❯ 1. Yes', '  2. No'], hint: 'enter to confirm · esc to decline' });
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    await win.waitForTimeout(400);
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
    await win.keyboard.type('age');
    await look(win, `${SHOTS}/peek-said.png`, { settle: 300 });
    await button(state(win), 'Show Terminal').click();
    await shows(win, 'Make auto mode your default permission mode?', 'enter to confirm · esc to decline');
    expect(await keys(win)).toBe('terminal');
    // To leave it is an answer to this one: only the person gives it.
    await button(sheet(win), 'Close').click();
    await expect(sheet(win)).toHaveCount(0);
    await win.waitForTimeout(300);
    expect([t.box.answered, t.box.over]).toEqual([[], true]);
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    expect(await keys(win)).toBe('field');
    await expect(field(win)).toHaveValue('Half a message');
    await button(state(win), 'Show Terminal').click();
    await shows(win, 'Make auto mode your default permission mode?', 'enter to confirm · esc to decline');
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.answered).toEqual(['\r']);
    await button(sheet(win), 'Close').click();
    await expect(sheet(win)).toHaveCount(0);
    // What can't be done for it leads there too.
    await dock(win).locator('.chat-mode').click();
    await win.getByRole('menuitemradio', { name: /^Plan/ }).click();
    await expect(dock(win).locator('.chat-notice')).toContainText('Claude Code has a menu open');
    await button(dock(win).locator('.chat-notice'), 'Show Terminal').click();
    await shows(win, 'Make auto mode your default permission mode?', 'enter to confirm · esc to decline');
    expect(t.box.answered).toEqual(['\r']);
  });
});

test('while Claude works nobody tells of a panel: its screen does', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    await t.asks('Go through the totals');
    t.text('Let me look.');
    await sends(o, '/model');
    t.box.over = true;
    screen.panel();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    // Claude goes on under it, and can be stopped still.
    t.more(' There are two of them.');
    await expect(chat(win).locator('.chat-turn').last()).toContainText('There are two of them.');
    // It goes from where it is: its panel is drawn over a moment before it is known to be over.
    const moved = await moves(win);
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    expect(await moved()).toHaveLength(1);
    expect(await keys(win)).toBe('field');
    await expect(words(win)).not.toContainText('menu');
    // One that somebody opened in the terminal is only said.
    t.box.over = true;
    screen.panel();
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    await expect(button(state(win), 'Stop')).toBeVisible();
    await expect(sheet(win)).toHaveCount(0);
  });
});

test('without the bridge the screen is all there is to go by', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    t.cut();
    await missed(win);
    t.box.over = true;
    screen.panel();
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    await expect(sheet(win)).toHaveCount(0);
    await button(state(win), 'Show Terminal').click();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
  }, { clocked: true });
});

test('what Claude asks is there with every choice it offers, and goes with the answer', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    await t.asks('Clean up');
    t.calls('Bash', { command: 'rm -rf dist' });
    t.box.opens('permission prompt');
    await say(win, 'ev:permission');
    await expect(words(win)).toHaveText('Waiting for your answer');
    screen.request();
    await win.waitForTimeout(400);
    await expect(sheet(win)).toHaveCount(0);
    await asked(win).click();
    await shows(win, 'Bash command', 'esc to cancel · tab to amend');
    await look(win, `${SHOTS}/peek-request.png`, { settle: 400 });
    // Put away, it is asked still: a cross is no answer.
    await button(sheet(win), 'Close').click();
    await expect(sheet(win)).toHaveCount(0);
    await win.waitForTimeout(300);
    expect([t.box.answered, t.box.over]).toEqual([[], true]);
    await asked(win).click();
    await shows(win, 'Bash command', 'esc to cancel · tab to amend');
    await win.keyboard.type('1');
    await expect.poll(() => t.box.answered).toEqual(['1']);
    t.box.over = false;
    t.box.is('busy');
    screen.shut();
    await say(win, 'ev:answered');
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
  });
});

test('one asked under a panel comes after it: the sheet goes with the panel, and the button leads to what is asked', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    await t.asks('Clean up');
    await sends(o, '/model');
    t.box.over = true;
    screen.panel();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    t.box.is('waiting', 'permission prompt');
    await say(win, 'ev:permission');
    await expect(words(win)).toHaveText('Waiting for your answer');
    // What was typed for that has moved all of it: as it was.
    screen.panel();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    // It was up for the panel, and goes with that: what is asked wasn't asked for.
    const moved = await moves(win);
    await win.keyboard.press('Escape');
    screen.request();
    await expect(sheet(win)).toHaveCount(0);
    expect(await moved()).toHaveLength(1);
    expect(await keys(win)).toBe('field');
    await asked(win).click();
    await shows(win, 'Bash command', 'esc to cancel · tab to amend');
  });
});

test('it takes nothing from whoever goes on writing, or is elsewhere by then', async () => {
  await peeking(async (o) => {
    const { l, win, t } = o;
    await sends(o, '/model');
    // The next letters were for the field: they would be the panel's.
    await win.keyboard.type('And th');
    opens(o, MODELS);
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    await win.keyboard.type('en this');
    await win.waitForTimeout(400);
    await expect(sheet(win)).toHaveCount(0);
    await expect(field(win)).toHaveValue('And then this');
    expect(t.box.answered).toEqual([]);
    t.box.key(ESC);
    await shuts(o);
    await field(win).fill('');

    // In the palette. Once that is left, and the window is come back to, the keyboard is the terminal's.
    await command(l, 'open-palette');
    await expect(win.locator('.palette-input')).toBeFocused();
    await goes(o, '/model');
    opens(o, MODELS);
    await expect(sheet(win)).toBeVisible();
    await expect(win.locator('.palette-input')).toBeFocused();
    await win.keyboard.press('Escape');
    await expect(win.locator('.palette-input')).toHaveCount(0);
    await win.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await expect.poll(() => keys(win)).toBe('terminal');
    expect(t.box.answered).toEqual([ESC]);
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);

    // Somewhere else, the sheet is there and the keyboard stays.
    await command(l, 'ask-session');
    const ask = win.locator('.ask-comp textarea');
    await expect(ask).toBeFocused();
    await goes(o, '/model');
    opens(o, MODELS);
    await expect(sheet(win)).toBeVisible();
    await win.keyboard.type('Why?');
    await expect(ask).toHaveValue('Why?');
    expect(t.box.answered.filter((k) => k !== ESC)).toEqual([]);
    // A click on it has the keyboard there.
    await sheet(win).locator('header > span').click();
    expect(await keys(win)).toBe('terminal');
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    expect(await keys(win)).toBe('field');
  }, { size: [1700, 900] });
});

test('a panel that opens another keeps it up, and as tall', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o;
    await sends(o, '/config');
    opens(o, SETTINGS);
    await shows(win, 'Status   Config   Usage   Stats', 'enter to change · / to search · esc to go back');
    const was = (await sheet(win).boundingBox())!;
    // It is open for a while.
    await win.waitForTimeout(1200);
    await win.evaluate(() => {
      const w = window as unknown as { gone: number }, host = document.querySelector('.chat-host')!;
      w.gone = 0;
      new MutationObserver(() => { if (!host.querySelector('.chat-peek')) w.gone++; }).observe(host, { childList: true });
    });
    t.box.is('idle');
    t.box.is('waiting', 'dialog open');
    screen.panel({ title: 'Theme', rows: ['❯ 1. Dark', '  2. Light'], hint: 'enter to select · esc to cancel' });
    await expect.poll(async () => (await seen(win))?.words.includes('Theme')).toBe(true);
    await win.waitForTimeout(200);
    expect(await win.evaluate(() => (window as unknown as { gone: number }).gone)).toBe(0);
    // Its last row is where it was, and so is the head.
    expect(await sheet(win).boundingBox()).toEqual(was);
    expect((await seen(win))!.words.at(-1)).toBe('enter to select · esc to cancel');
  });
});

test('signed out, the way in again is Claude Code’s own menu', async () => {
  await peeking(async (o) => {
    const { win, t } = o;
    t.box.commands = [...t.box.commands, { name: 'login', about: 'Sign in with your account', from: 'builtin' }];
    await win.keyboard.type('Go on');
    await say(win, 'ev:fail:authentication_failed');
    await expect(words(win)).toHaveText('Sign-in needed');
    await look(win, `${SHOTS}/peek-signin.png`, { settle: 300 });
    await button(state(win), 'Sign In').click();
    await expect.poll(() => t.box.went.at(-1), { intervals: [10] }).toBe('/login');
    opens(o, { title: 'Login', rows: ['', 'Select login method:', '', '❯ 1. Claude account with subscription', '  2. Anthropic Console account'], hint: 'enter to select · esc to cancel' });
    await shows(win, 'Login', 'enter to select · esc to cancel');
    expect(await keys(win)).toBe('terminal');
    await expect(button(state(win), 'Sign In')).toHaveCount(0);
    await win.keyboard.press('Escape');
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    await expect(field(win)).toHaveValue('Go on');
    expect(await keys(win)).toBe('field');
    await expect(button(state(win), 'Sign In')).toBeVisible();
  });
});

test('each session has its own: side by side, behind another one, and in a window of its own', async () => {
  await peeking(async (o) => {
    const { l, win, t, screen } = o, first = (await chat(win).getAttribute('data-chat'))!;
    const own = (w: Page) => w.locator(`.chat-host[data-chat="${first}"]`).getByRole('group', { name: 'Terminal' });
    await sends(o, '/model');
    opens(o, MODELS);
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    // Another one in front, and back: it is as it was.
    await claudeSession(win, 'Beta');
    await expect(sheet(win)).toHaveCount(0);
    await face(win, 'Chat').click();
    await expect(chat(win)).toHaveCount(1);
    await expect(sheet(win)).toHaveCount(0);
    await win.locator('.session-row', { hasText: 'Checkout totals' }).click();
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    expect(await keys(win)).toBe('terminal');

    // Beside the other: over its own chat alone.
    await win.locator('.session-row', { hasText: 'Beta' }).click({ button: 'right' });
    await win.getByRole('menuitem', { name: 'Open to the Side' }).click();
    await expect(chat(win)).toHaveCount(2);
    await expect(own(win)).toBeVisible();
    await expect(sheet(win)).toHaveCount(1);
    await rested(win);
    screen.panel();
    await look(win, `${SHOTS}/peek-split.png`, { settle: 500 });
    await expect(field(win).last()).toBeFocused();
    const [mine, its] = await Promise.all([own(win).boundingBox(), win.locator(`.chat-host[data-chat="${first}"]`).boundingBox()]);
    expect([mine!.x >= its!.x, mine!.x + mine!.width <= its!.x + its!.width]).toEqual([true, true]);
    // There it takes no keyboard, not even one that nobody has: the other one is what is in front.
    t.box.key(ESC);
    await expect.poll(() => t.box.over).toBe(false);
    screen.shut();
    await expect(own(win)).toHaveCount(0);
    await win.evaluate(() => { (document.activeElement as HTMLElement).blur(); });
    await goes(o, '/model');
    opens(o, MODELS);
    await expect(own(win)).toBeVisible();
    await win.waitForTimeout(300);
    expect(await keys(win)).toBe('nobody');
    await menu(l.app, 'Unsplit');

    // In a window of its own.
    await win.locator('.tab', { hasText: 'Checkout totals' }).click({ button: 'right' });
    const [pop] = await Promise.all([l.app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Move to New Window' }).click()]);
    await expect(chat(pop)).toBeVisible({ timeout: 20000 });
    await expect(words(pop)).toHaveText('Claude Code opened a menu');
    await button(state(pop), 'Show Terminal').click();
    await expect(own(pop)).toBeVisible();
    await expect(terminal(pop)).toBeVisible();
    screen.panel();
    await expect.poll(async () => (await seen(pop))?.words.at(-1)).toBe('enter to save · esc to cancel');
    expect(await keys(pop)).toBe('terminal');
    await settled(pop);
    await look(pop, `${SHOTS}/peek-popout.png`);
    await pop.keyboard.press('Escape');
    await shuts(o);
    await expect(own(pop)).toHaveCount(0);
    await expect(terminal(pop)).toHaveCount(0);
  });
});

/** Something from the Session panel, with the session's chat in front. */
async function around(win: Page, ...names: (string | RegExp)[]): Promise<void> {
  await win.locator('.session-bar .sb-model').click();
  for (const name of names) await win.getByRole('dialog', { name: /^Session: / }).getByRole('button', { name, exact: typeof name === 'string' }).click();
}
/** The chat is still what is in front, and has the keyboard. */
const stays = async (win: Page): Promise<void> => {
  await expect(chat(win)).toHaveCount(1);
  await expect(face(win, 'Chat')).toBeChecked();
  await expect.poll(() => keys(win)).toBe('field');
};

test('the Session panel’s commands and Continue on Phone go in from the chat, which stays; what one of them opens comes up over it', async () => {
  await peeking(async (o) => {
    const { l, win, t } = o, phone = `/remote-control Checkout totals`;
    await win.keyboard.type('Half a message');
    // One is in the terminal's own box too, typed there: it holds nothing back.
    await menu(l.app, 'Toggle Chat');
    await expect(chat(win)).toHaveCount(0);
    await win.keyboard.type('Half a thought');
    await expect.poll(() => t.box.text).toBe('Half a thought');
    await menu(l.app, 'Toggle Chat');
    await expect(field(win)).toBeFocused();
    await around(win, 'Compact');
    await expect.poll(() => t.box.went).toEqual(['/compact']);
    await stays(win);
    // What is written in either field is as it was.
    await expect.poll(() => t.box.text).toBe('Half a thought');
    await expect(field(win)).toHaveValue('Half a message');
    // One key for the next mode, whichever it is.
    const typed = t.box.got.length;
    await around(win, /^Next mode/);
    await expect.poll(() => t.box.mode).toBe('acceptEdits');
    await expect(dock(win).locator('.chat-mode')).toContainText('Accept edits');
    await stays(win);
    expect(t.box.got.slice(typed).filter((k) => k.startsWith(ESC))).toEqual([`${ESC}[Z`]);
    // Its own question about it, where it has one.
    await around(win, 'Sonnet');
    await expect.poll(() => t.box.went.at(-1), { intervals: [10] }).toBe('/model sonnet');
    opens(o, { title: 'Switch model?', rows: ['Your next response will be slower this once.', '', '❯ 1. Yes, switch to Sonnet 5.6', '  2. No, go back'], hint: 'enter to confirm · esc to cancel' });
    await shows(win, 'Switch model?', 'enter to confirm · esc to cancel');
    expect(await keys(win)).toBe('terminal');
    await look(win, `${SHOTS}/peek-switch.png`, { settle: 300 });
    await win.keyboard.press('Enter');
    // What says that the half thought is a draft again may come just as this opens: a sign and a backspace, which leave it as it is.
    await expect.poll(() => t.box.answered.filter((k) => k !== '\u200b\x7f')).toEqual(['\r']);
    t.box.key(ESC);
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    await stays(win);
    // One that this session hasn't is named, over what is in the field.
    const onPhone = async (): Promise<void> => {
      await win.locator('.session-row').first().click({ button: 'right' });
      await win.getByRole('menuitem', { name: 'Continue on Phone' }).click();
    };
    await onPhone();
    await expect(dock(win).locator('.chat-notice')).toHaveText('There is no command /remote-control');
    t.box.commands = [...t.box.commands, { name: 'remote-control', about: 'Go on from your phone', from: 'builtin' }];
    await onPhone();
    await expect.poll(() => t.box.went.at(-1)).toBe(phone);
    await expect(win.locator('.toast')).toHaveCount(0);
    await stays(win);
    await expect(field(win)).toHaveValue('Half a message');
    // With the terminal in front it is typed there, and the Enter is the person's.
    await menu(l.app, 'Toggle Chat');
    await expect(chat(win)).toHaveCount(0);
    t.box.text = '';
    await onPhone();
    await expect(win.locator('.toast')).toContainText('Press Enter to connect');
    await expect.poll(() => t.box.text).toBe(phone);
    expect(t.box.went.at(-1)).toBe(phone);
    expect(t.box.went).toHaveLength(3);
  });
});

test('with nobody to tell which mode is the next one, the terminal comes up to show it', async () => {
  await peeking(async (o) => {
    const { win, t } = o;
    t.cut();
    await missed(win);
    await around(win, /^Next mode/);
    await expect(sheet(win)).toBeVisible();
    await expect.poll(() => t.box.mode).toBe('acceptEdits');
    expect(await keys(win)).toBe('terminal');
    await button(sheet(win), 'Close').click();
    await expect(sheet(win)).toHaveCount(0);
    await stays(win);
    expect(t.box.free).toEqual(['acceptEdits']);
  }, { clocked: true });
});

test('Restart leaves by the chat too: not while something is open there; the session comes back in its shell, and nothing is typed in the field', async () => {
  test.setTimeout(90_000);
  await peeking(async (o) => {
    const { win, t } = o, chip = win.locator('.session-row .rs-chip.is-armed'), { session } = transcript(o.l);
    t.box.exits = () => { t.cut(); void say(win, 'ev:exit'); };
    await win.keyboard.type('Half a message');
    opens(o, MODELS);
    await expect(words(win)).toHaveText('Claude Code opened a menu');
    // It waits, and says so, for as long as it is asked again.
    await around(win, 'Restart');
    await expect(chip).toHaveText('after this turn');
    await win.evaluate(() => {
      const w = window as unknown as { rows: Set<string> }, row = document.querySelector('.session-row')!, says = (): void => { w.rows.add(row.textContent?.includes('Restarting…') ? 'restarting' : row.querySelector('.rs-chip') ? 'waits' : 'nothing'); };
      w.rows = new Set();
      says();
      new MutationObserver(says).observe(row, { childList: true, subtree: true, characterData: true });
    });
    await win.waitForTimeout(2300);
    expect(await win.evaluate(() => [...(window as unknown as { rows: Set<string> }).rows])).toEqual(['waits']);
    expect([t.box.went, t.box.answered]).toEqual([[], []]);
    await win.keyboard.press('Escape');
    t.box.key(ESC);
    await shuts(o);
    t.box.text = 'Half a thought';
    await expect.poll(() => t.box.went, { timeout: 5000 }).toEqual(['/exit']);
    // The chat stays in front until the next one is there.
    await expect(words(win)).toHaveText('Restarting…');
    await expect(words(win)).not.toHaveText('Restarting…', { timeout: 15_000 });
    await t.back();
    await expect(win.locator('.term-row')).toHaveCount(0);
    await expect(field(win)).toHaveValue('Half a message');
    // What was left in the box of the one that is gone isn't lost.
    await expect(chat(win).locator('.chat-waits')).toContainText('Half a thought');
    await look(win, `${SHOTS}/peek-restarted.png`, { settle: 400 });
    // It is in the same terminal, by the shell it left there.
    await face(win, 'Terminal').click();
    await expect(terminal(win).locator('.xterm-rows')).toContainText(`FAKE-CLAUDE args=--resume ${session}`);
  });
});

test('what Claude Code asks before it leaves comes up for whoever asked for the restart, which goes on from the answer', async () => {
  await peeking(async (o) => {
    const { win, t, screen } = o, { session } = transcript(o.l);
    t.box.exits = null;
    await around(win, 'Restart');
    await expect.poll(() => t.box.went, { intervals: [10] }).toEqual(['/exit']);
    opens(o, { title: 'Background work is running', rows: ['The following will stop when you exit:', '', 'shell · npm run dev', '', '❯ 1. Exit and stop tasks', '  2. Move to background and exit', '  3. Stay'], hint: 'enter to confirm · esc to cancel' });
    await shows(win, 'Background work is running', 'enter to confirm · esc to cancel');
    expect(await keys(win)).toBe('terminal');
    await look(win, `${SHOTS}/peek-leaving.png`, { settle: 300 });
    await win.keyboard.press('Enter');
    await expect.poll(() => t.box.answered).toEqual(['\r']);
    // It leaves the screen as it found it, and ends.
    const rows = win.locator('.terminal-slot .xterm-rows').first();
    screen.shut();
    await expect(rows).toContainText('Try "fix the tests"');
    t.cut();
    await say(win, 'ev:exit');
    await expect(sheet(win)).toHaveCount(0);
    await expect(words(win)).toHaveText('Restarting…');
    await expect(words(win)).not.toHaveText('Restarting…', { timeout: 15_000 });
    await expect(chat(win)).toBeVisible();
    await face(win, 'Terminal').click();
    await expect(rows).toContainText(`FAKE-CLAUDE args=--resume ${session}`);
  });
});

test('it fits, from a whole window to a narrow and a short one, with larger text, in the light; and it comes without a move when motion is off', async () => {
  test.setTimeout(120_000);
  await peeking(async (o) => {
    const { l, win, screen } = o;
    let narrow = false;
    const size = (w: number, h: number) => l.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]!; b.setMinimumSize(300, 300); b.setContentSize(w!, h!); }, [w, h]);
    await menu(l.app, 'Changes');
    await sends(o, '/model');
    opens(o, MODELS);
    await shows(win, 'Select model', 'enter to save · esc to cancel');
    const fits = async (name: string): Promise<void> => {
      await rested(win);
      // Claude Code draws it again, as large as its terminal is now, after a while: until then there is what it drew before.
      const told = (): Promise<string> => win.evaluate(() => { const rows = document.querySelector('.terminal-slot[data-peek] .xterm-rows'); return String(rows?.childElementCount); });
      await expect.poll(async () => String(screen.size().rows) === await told()).toBe(true);
      await win.waitForTimeout(300);
      const hint = `esc to cancel ${name}`;
      screen.panel({ ...MODELS, hint });
      await expect.poll(async () => (await seen(win))?.words.at(-1), name).toBe(hint);
      await still(win);
      // What was drawn for another size isn't left over it. (Ten rows don't hold all of it.)
      if (name !== 'short') expect((await seen(win))!.words[0], name).toBe('Select model');
      expect(await layoutProblems(sheet(win), ['header > svg', 'header > span', 'header > button']), name).toEqual(NO_PROBLEMS);
      // Where there is no room for the button's words its sign says it.
      const open = button(sheet(win), 'Open Terminal'), room = (await chat(win).boundingBox())!.width > 420;
      expect([await open.locator('span').isVisible(), await open.locator('svg').isVisible()], name).toEqual([room, !room]);
      narrow ||= !room;
      const at = (await seen(win))!, its = (await sheet(win).boundingBox())!, pane = (await chat(win).boundingBox())!;
      expect([its.x >= pane.x, its.x + its.width <= pane.x + pane.width, its.y >= pane.y, its.y + its.height <= pane.y + pane.height + 0.5, at.over >= 0, at.under >= 0], `${name}: ${JSON.stringify(at)}`).toEqual(Array(6).fill(true));
      await look(win, `${SHOTS}/peek-fits-${name}.png`, { settle: 300 });
    };
    for (const [name, w, h] of [['wide', 1700, 1000], ['window', 1166, 900], ['small', 720, 900], ['narrow', 400, 900], ['short', 1166, 380]] as const) { await size(w, h); await fits(name); }
    expect(narrow).toBe(true);
    await size(1166, 900);
    await set(win, { interfaceSize: 'larger' });
    await fits('larger');
    await set(win, { interfaceSize: 'default', theme: 'daylight', motion: 'reduced' });
    await expect.poll(() => win.evaluate(() => [document.documentElement.dataset['theme'], document.documentElement.dataset['motion']])).toEqual(['daylight', 'reduced']);
    await fits('light');
    await button(sheet(win), 'Close').click();
    await shuts(o);
    await expect(sheet(win)).toHaveCount(0);
    // The next one right after it is another one.
    await sends(o, '/model');
    opens(o, MODELS);
    await expect(sheet(win)).toBeVisible();
    expect(await win.evaluate(() => ['.chat-peek', '.chat-peek > div', '.terminal-slot[data-peek]'].map((s) => { const e = document.querySelector(s)!, a = e.getAnimations(); return a.every((x) => x.playState === 'finished' || Number((x.effect as KeyframeEffect).getTiming().duration) <= 1); }))).toEqual([true, true, true]);
  });
});
