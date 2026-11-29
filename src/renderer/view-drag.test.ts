import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { pressView as PressView } from './view-drag';

// The press on a view's icon or tab hands over to the drag's own code, which comes with the first press: what the
// pointer did while it loaded is not lost. Each test loads view-drag.ts afresh, so its first press waits on a gate of
// its own that the test opens.

const h = vi.hoisted(() => ({ press: vi.fn(), gate: Promise.resolve(), open: () => {} }));
vi.mock('./view-drag-run', async () => {
  await h.gate;
  return { press: h.press };
});

const g = globalThis as { window?: unknown };
const had = g.window;
const win = new EventTarget();
beforeAll(() => { g.window = win; });
afterAll(() => { g.window = had; });

let pressView: typeof PressView;
beforeEach(async () => {
  h.press.mockReset();
  h.gate = new Promise<void>((r) => { h.open = r; });
  vi.resetModules();
  ({ pressView } = await import('./view-drag'));
});

const ev = (type: string, more: Record<string, unknown> = {}) => Object.assign(new Event(type), { pointerId: 1, button: 0, ctrlKey: false, ...more }) as unknown as PointerEvent;
const el = {} as HTMLElement;
/** Every pending promise settled. */
const settle = () => new Promise((r) => setTimeout(r, 0));
/** The drag's code arrives. */
const load = async () => { h.open(); await settle(); };

test('the first press waits for the drag\'s code: the last move meanwhile is handed over', async () => {
  const down = ev('pointerdown');
  pressView(down, 'scm', el);
  win.dispatchEvent(ev('pointermove'));
  const last = ev('pointermove');
  win.dispatchEvent(last);
  // Another pointer's move is not this press's.
  win.dispatchEvent(ev('pointermove', { pointerId: 2 }));
  await settle();
  expect(h.press).not.toHaveBeenCalled();
  await load();
  expect(h.press).toHaveBeenCalledExactlyOnceWith(down, 'scm', el, last);
  // Handed over: the press listens no more.
  win.dispatchEvent(ev('pointerup'));
  expect(h.press).toHaveBeenCalledOnce();
});

test('a press with nothing meanwhile hands over no move', async () => {
  const down = ev('pointerdown');
  pressView(down, 'files', el);
  await load();
  expect(h.press).toHaveBeenCalledExactlyOnceWith(down, 'files', el, null);
});

test('released or cancelled before the hand-over: a click, never a drag', async () => {
  pressView(ev('pointerdown'), 'files', el);
  win.dispatchEvent(ev('pointermove'));
  win.dispatchEvent(ev('pointerup'));
  pressView(ev('pointerdown'), 'files', el);
  win.dispatchEvent(ev('pointercancel'));
  await load();
  expect(h.press).not.toHaveBeenCalled();
});

test('released, then pressed again and moved, all before the hand-over: only the second press drags', async () => {
  pressView(ev('pointerdown'), 'files', el);
  win.dispatchEvent(ev('pointerup'));
  const down = ev('pointerdown');
  const other = {} as HTMLElement;
  pressView(down, 'scm', other);
  const move = ev('pointermove');
  win.dispatchEvent(move);
  await load();
  expect(h.press).toHaveBeenCalledExactlyOnceWith(down, 'scm', other, move);
});

test('once loaded, a press hands over at once', async () => {
  pressView(ev('pointerdown'), 'files', el);
  win.dispatchEvent(ev('pointerup'));
  await load();
  const down = ev('pointerdown');
  pressView(down, 'scm', el);
  await settle();
  expect(h.press).toHaveBeenCalledExactlyOnceWith(down, 'scm', el, null);
});

test('a secondary button or ⌃-click is no press', async () => {
  pressView(ev('pointerdown', { button: 2 }), 'files', el);
  pressView(ev('pointerdown', { ctrlKey: true }), 'files', el);
  await load();
  expect(h.press).not.toHaveBeenCalled();
});
