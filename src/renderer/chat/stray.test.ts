import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ANSWERS, ANY, handsOver } from './stray';

let heard: string[];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', new EventTarget());
  heard = [];
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); resetPlatformForTests(); });

/** Pressed, or still down with `repeat`: whether whoever has the keyboard now has it. */
function press(key: string, o: Partial<Pick<KeyboardEvent, 'code' | 'repeat' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>> = {}): boolean {
  const e = Object.assign(new Event('keydown', { cancelable: true }), { key, code: '', repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });
  const its = (x: Event) => { heard.push((x as KeyboardEvent).key); };
  window.addEventListener('keydown', its);
  const free = window.dispatchEvent(e), had = heard.splice(0).length > 0;
  window.removeEventListener('keydown', its);
  // Taken away whole, or not at all.
  expect(free).toBe(had);
  return had;
}
const held = (key: string) => press(key, { repeat: true });
const after = (ms: number) => vi.advanceTimersByTime(ms);

test('for a moment what is pressed does nothing; then every key does', () => {
  handsOver(ANY);
  expect([press('Enter'), press('1'), press('Escape'), press('ArrowDown'), press('Enter', { altKey: true }), press('Tab', { shiftKey: true })]).toEqual([false, false, false, false, false, false]);
  after(499);
  expect(press('ArrowDown')).toBe(false);
  after(1);
  expect([press('Enter'), held('Enter'), press('1')]).toEqual([true, true, true]);
});

test('what somebody goes on writing does nothing to its end: an Enter there, or a digit, would be an answer', () => {
  handsOver(ANY);
  const typed = ['r', 'u', 'n', ' ', 't', 'h', 'e', ' ', '2', 'x', 'Backspace', 'n', 'd', 'Dead', 'è', 'Enter', '1', 'Enter'];
  expect(typed.filter((key) => { after(300); return press(key); })).toEqual([]);
  after(499);
  expect(press('1')).toBe(false);
  // Until the hands are still.
  after(500);
  expect([press('1'), press('Enter')]).toEqual([true, true]);
});

test('a sign written with AltGr is writing like any other, though Windows says that Ctrl is down', () => {
  initPlatform('win32');
  const altGr = (key: string, code: string) => press(key, { code, ctrlKey: true, altKey: true });
  handsOver(ANY);
  after(400);
  expect([altGr('@', 'Semicolon'), altGr('ś', 'KeyS')]).toEqual([false, false]);
  after(400);
  expect(press('1')).toBe(false);
  // A shortcut with the same two goes where it goes.
  expect([altGr('c', 'KeyC'), press('k', { code: 'KeyK', ctrlKey: true })]).toEqual([true, true]);
  // A Mac's never types.
  initPlatform('darwin');
  expect(altGr('@', 'Semicolon')).toBe(true);
});

test('a key that writes nothing makes it no longer', () => {
  handsOver(ANY);
  after(400);
  expect([press('ArrowDown'), press('Tab'), press('Escape'), press('Shift')]).toEqual([false, false, false, false]);
  after(100);
  expect(press('ArrowDown')).toBe(true);
});

test('one that is down since before does nothing until it is let go, however long that takes', () => {
  handsOver(ANY);
  for (let ms = 0; ms < 3000; ms += 100) { after(100); expect([ms, held('Enter')]).toEqual([ms, false]); }
  expect([press('Enter'), held('Enter')]).toEqual([true, true]);
});

test('one pressed in that moment is no other: held on, it does nothing either', () => {
  handsOver(ANY);
  after(400);
  expect(press('Enter')).toBe(false);
  after(500);
  expect([held('Enter'), press('Enter')]).toEqual([false, true]);
});

test('only those that answer or send, where letters may come at once', () => {
  handsOver(ANSWERS);
  expect([press('a'), held('a'), press('Backspace'), press('Enter'), press('Escape'), press(' ')]).toEqual([true, true, true, false, false, true]);
  after(500);
  expect([held('Enter'), press('a'), held('Enter')]).toEqual([false, true, true]);
});

test('the shortcuts go on', () => {
  handsOver(ANY);
  expect([press('.', { metaKey: true }), press('c', { ctrlKey: true }), press('Enter', { metaKey: true })]).toEqual([true, true, true]);
  // They are no key let go.
  expect(press('Enter')).toBe(false);
});

test('the next time counts from then', () => {
  handsOver(ANY);
  after(400);
  handsOver(ANSWERS);
  expect(press('a')).toBe(true);
  after(400);
  expect(press('Escape')).toBe(false);
  after(100);
  expect(press('Enter')).toBe(true);
});

test('only what is down since before, where somebody asked for it', () => {
  handsOver(ANY, 0);
  expect(held('Enter')).toBe(false);
  expect([press('Enter'), held('Enter')]).toEqual([true, true]);
});
