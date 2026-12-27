import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { typeAhead, type PromptView, type TypeAheadDeps } from './typed-ahead';

// What was typed at a session while its Claude came back goes into its prompt, and only there.

const EMPTY: PromptView = { asks: false, prompt: 'empty', holds: () => false };
const NONE: PromptView = { asks: false, prompt: 'none', holds: () => false };
const ASKS: PromptView = { asks: true, prompt: 'none', holds: () => false };

/** A Claude whose prompt shows what is written into it. */
function setup(first: PromptView) {
  const s = { view: first, wrote: [] as string[], there: true, asks: [] as boolean[], prompt: '', echo: true };
  const deps: TypeAheadDeps = {
    read: async () => (s.prompt && s.echo ? { asks: false, prompt: 'typed', holds: (t) => t === s.prompt } : s.view),
    there: () => s.there,
    write: (d) => { s.wrote.push(d); s.prompt = d === '\r' ? '' : s.prompt + d; }
  };
  const go = (typed: string[]) => typeAhead(typed, deps, (on) => { s.asks.push(on); });
  return { s, go };
}
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('once the prompt is on screen: the text, then its Enter when the prompt shows it; what is typed meanwhile follows', async () => {
  const { s, go } = setup(NONE);
  const typed = ['go', ' on', '\r'];
  const done = go(typed);
  await after(1000);
  expect(s.wrote).toEqual([]);
  s.view = EMPTY;
  s.echo = false;
  await after(600);
  expect(s.wrote).toEqual(['go', ' on']);
  typed.push('and this');
  s.echo = true;
  await after(600);
  await done;
  expect(s.wrote).toEqual(['go', ' on', '\r', 'and this']);
  expect(typed).toEqual([]);
});

test('a dialog first: nothing goes into it however long it stays, and whoever types answers it', async () => {
  const { s, go } = setup(ASKS);
  const typed = ['go on', '\r'];
  const done = go(typed);
  await after(60_000);
  expect(s.wrote).toEqual([]);
  expect(s.asks.at(-1)).toBe(true);
  s.view = EMPTY;
  await after(2000);
  await done;
  expect(s.asks.at(-1)).toBe(false);
  expect(s.wrote).toEqual(['go on', '\r']);
});

test('its Claude gone meanwhile: nothing is typed into what is there now', async () => {
  const { s, go } = setup(NONE);
  const typed = ['rm the old build folder', '\r'];
  const done = go(typed);
  await after(300);
  s.view = EMPTY;
  s.there = false;
  await after(1000);
  await done;
  expect(s.wrote).toEqual([]);
  expect(typed).toEqual(['rm the old build folder', '\r']);
});

test('gone between the text and its Enter: no Enter', async () => {
  const { s, go } = setup(EMPTY);
  s.echo = false;
  const typed = ['go on', '\r'];
  const done = go(typed);
  await after(400);
  expect(s.wrote).toEqual(['go on']);
  s.there = false;
  await after(1000);
  await done;
  expect(s.wrote).toEqual(['go on']);
});

test('no prompt in time, or one with text in it already: given back, untouched', async () => {
  for (const view of [NONE, { ...EMPTY, prompt: 'typed' as const }]) {
    const { s, go } = setup(view);
    const typed = ['go on', '\r'];
    const done = go(typed);
    await after(15_000);
    await done;
    expect(s.wrote).toEqual([]);
    expect(typed).toEqual(['go on', '\r']);
  }
});

test('a prompt that never shows the text gets no Enter: it stays there to be looked at, the rest on a line of its own', async () => {
  const { s, go } = setup(EMPTY);
  s.echo = false;
  const typed = ['one', '\r', 'two', '\r'];
  const done = go(typed);
  await after(10_000);
  await done;
  expect(s.wrote).toEqual(['one', '\x1b\r', 'two']);
  expect(typed).toEqual([]);
});

test('a screen that can’t be read: given back', async () => {
  const typed = ['go on'];
  await typeAhead(typed, { read: () => Promise.reject(new Error('no screen')), there: () => true, write: () => { throw new Error('typed'); } }, () => {});
  expect(typed).toEqual(['go on']);
});
