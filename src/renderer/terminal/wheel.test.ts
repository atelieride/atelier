import { expect, test } from 'vitest';
import { asLines, wheelLines } from './wheel';

const PX = 0; const LINE = 1; const PAGE = 2;

test('wheel pixels to lines: remainders accumulate, the sign gives the direction', () => {
  let r = wheelLines(0, -170, PX, 16, 40);
  expect(r).toEqual({ lines: -10, rest: -0.625 });
  r = wheelLines(r.rest, -10, PX, 16, 40);
  expect(r.lines).toBe(-1);
  expect(wheelLines(0, 8, PX, 16, 40)).toEqual({ lines: 0, rest: 0.5 });
  expect(wheelLines(0.5, 8, PX, 16, 40).lines).toBe(1);
});

test('lines and pages, and a cap per event (no avalanches from an accelerating mouse)', () => {
  expect(wheelLines(0, 3, LINE, 16, 40).lines).toBe(3);
  expect(wheelLines(0, -1, PAGE, 16, 40).lines).toBe(-40);
  expect(wheelLines(0, 100000, PX, 16, 40).lines).toBe(60);
  expect(wheelLines(0, 50, PX, 0, 40).lines).toBe(0);
});

// Windows: a wheel turns by notches, each worth the lines chosen in Windows' settings (3 unless changed). Chromium sends
// them as px, 100 for 3 lines, which are six rows of a terminal: twice the movement asked for. wheelDeltaY counts the
// notches (120 each), and is the px themselves for a touchpad.
test('on Windows a wheel notch is worth the lines chosen in Windows’ settings, not the rows its pixels cover', () => {
  expect(asLines({ deltaY: 100, deltaMode: PX, wheelDeltaY: -120 }, 1)).toEqual({ deltaY: 3, deltaMode: LINE });
  expect(asLines({ deltaY: -100, deltaMode: PX, wheelDeltaY: 120 }, 1)).toEqual({ deltaY: -3, deltaMode: LINE });
  // One line a notch, ten lines a notch, two notches in one event.
  expect(asLines({ deltaY: 100 / 3, deltaMode: PX, wheelDeltaY: -120 }, 1).deltaY).toBeCloseTo(1);
  expect(asLines({ deltaY: 1000 / 3, deltaMode: PX, wheelDeltaY: -120 }, 1).deltaY).toBeCloseTo(10);
  expect(asLines({ deltaY: 200, deltaMode: PX, wheelDeltaY: -240 }, 1).deltaY).toBeCloseTo(6);
});

test('on Windows a wheel that turns smoothly sends parts of a notch: parts of its lines, added up', () => {
  let rest = 0; let lines = 0;
  for (let i = 0; i < 8; i++) {
    const w = asLines({ deltaY: 12.5, deltaMode: PX, wheelDeltaY: -15 }, 1);
    const r = wheelLines(rest, w.deltaY, w.deltaMode, 17, 40);
    lines += r.lines; rest = r.rest;
  }
  expect(lines + Math.round(rest)).toBe(3);
  // As little as a thirtieth of a notch.
  expect(asLines({ deltaY: 100 / 30, deltaMode: PX, wheelDeltaY: -4 }, 1).deltaY).toBeCloseTo(0.1);
});

test('on Windows a larger interface divides both numbers: a notch is worth the same lines', () => {
  expect(asLines({ deltaY: 80, deltaMode: PX, wheelDeltaY: -96 }, 1.25)).toEqual({ deltaY: 3, deltaMode: LINE });
  expect(asLines({ deltaY: 111.111, deltaMode: PX, wheelDeltaY: -133 }, 0.9).deltaY).toBeCloseTo(3, 3);
});

test('on Windows a touchpad’s pixels stay pixels, at any interface size: the text follows the fingers', () => {
  for (const [ev, zoom] of [[{ deltaY: 37, deltaMode: PX, wheelDeltaY: -37 }, 1], [{ deltaY: 29.6, deltaMode: PX, wheelDeltaY: -29 }, 1.25], [{ deltaY: -2, deltaMode: PX, wheelDeltaY: 2 }, 1]] as const) {
    expect(asLines(ev, zoom)).toEqual({ deltaY: ev.deltaY, deltaMode: PX });
  }
});

test('on Windows lines and pages (one screen at a time) are taken as they come', () => {
  expect(asLines({ deltaY: 1, deltaMode: PAGE, wheelDeltaY: -120 }, 1)).toEqual({ deltaY: 1, deltaMode: PAGE });
  expect(asLines({ deltaY: 3, deltaMode: LINE, wheelDeltaY: -120 }, 1)).toEqual({ deltaY: 3, deltaMode: LINE });
  // No notch count to go by: as it is.
  expect(asLines({ deltaY: 100, deltaMode: PX, wheelDeltaY: 0 }, 1)).toEqual({ deltaY: 100, deltaMode: PX });
});
