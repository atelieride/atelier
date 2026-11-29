import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { pressView } from './view-drag';

// The press on a view's icon or tab hands over to the drag's own code, which comes with the first press: what the
// pointer did while it loaded is not lost.

const h = vi.hoisted(() => {
  let open = () => {};
  const loaded = new Promise<void>((r) => { open = r; });
  return { press: vi.fn(), loaded, open: () => open() };
});
vi.mock('./view-drag-run', async () => {
  await h.loaded;
  return { press: h.press };
});

const g = globalThis as { window?: unknown };
const had = g.window;
const win = new EventTarget();
beforeAll(() => { g.window = win; });
afterAll(() => { g.window = had; });
beforeEach(() => h.press.mockReset());

const ev = (type: string, more: Record<string, unknown> = {}) => Object.assign(new Event(type), { pointerId: 1, button: 0, ctrlKey: false, ...more }) as unknown as PointerEvent;
const el = {} as HTMLElement;
/** The drag's code loaded and every pending promise settled. */
const settle = () => new Promise((r) => setTimeout(r, 0));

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
  h.open();
  await settle();
  expect(h.press).toHaveBeenCalledExactlyOnceWith(down, 'scm', el, last);
  // Handed over: the press listens no more.
  win.dispatchEvent(ev('pointerup'));
  expect(h.press).toHaveBeenCalledOnce();
});

test('a press with nothing meanwhile hands over no move', async () => {
  const down = ev('pointerdown');
  pressView(down, 'files', el);
  await settle();
  expect(h.press).toHaveBeenCalledExactlyOnceWith(down, 'files', el, null);
});

test('released or cancelled before the hand-over: a click, never a drag', async () => {
  pressView(ev('pointerdown'), 'files', el);
  win.dispatchEvent(ev('pointermove'));
  win.dispatchEvent(ev('pointerup'));
  pressView(ev('pointerdown'), 'files', el);
  win.dispatchEvent(ev('pointercancel'));
  await settle();
  expect(h.press).not.toHaveBeenCalled();
});

test('a secondary button or ⌃-click is no press', async () => {
  pressView(ev('pointerdown', { button: 2 }), 'files', el);
  pressView(ev('pointerdown', { ctrlKey: true }), 'files', el);
  await settle();
  expect(h.press).not.toHaveBeenCalled();
});
