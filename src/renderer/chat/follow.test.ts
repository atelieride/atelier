import { describe, expect, test } from 'vitest';
import { follows, roomLeft, toReveal, type Place } from './follow';

/** A view 500 high, `left` px of the conversation below it. */
const at = (left: number, height = 2000): Place => ({ top: height - 500 - left, height, view: 500 });

describe('following the end', () => {
  test('what arrives below doesn\'t stop it, and doesn\'t start it', () => {
    expect(follows(true, at(0), { ...at(0), height: 2300 })).toBe(true);
    expect(follows(false, at(200), { ...at(200), height: 2300 })).toBe(false);
  });

  test('a step up stops it at once, near the end too: a slow scroll is never pulled back', () => {
    expect(follows(true, at(0), at(6))).toBe(false);
    expect(follows(true, at(0), at(400))).toBe(false);
  });

  test('scrolled down it starts again, a little before the end; moving down far from it does not', () => {
    expect(follows(false, at(200), at(40))).toBe(true);
    expect(follows(false, at(200), at(41))).toBe(false);
    expect(follows(false, at(200), at(0))).toBe(true);
  });

  test('at the very end it follows, however it got there: what was below got shorter', () => {
    expect(follows(false, at(200), at(0, 1800))).toBe(true);
    expect(follows(true, at(0), at(0, 1500))).toBe(true);
    // Positions are fractions on some screens.
    expect(follows(false, at(200), at(0.6, 1800))).toBe(true);
    // Shorter, but the end isn't there yet: nobody went to it.
    expect(follows(false, at(200), at(30, 1830))).toBe(false);
  });

  test('what is above it got shorter, and the browser moved the page by as much, at times twice: nobody left the end', () => {
    expect(follows(true, at(0, 2086), at(98, 1988), true)).toBe(true);
    expect(follows(true, at(0, 1988), at(98, 2086), true)).toBe(true);
    // More than that is somebody's doing, whichever way it came: a screen reader touches nothing.
    expect(follows(true, at(0, 2086), at(102, 1988), true)).toBe(false);
    expect(follows(true, at(0), at(6), true)).toBe(false);
    // With a hand on it, it may be the hand; and it is only held where it was at its end.
    expect(follows(true, at(0, 2086), at(98, 1988))).toBe(false);
    expect(follows(false, at(0, 2086), at(98, 1988), true)).toBe(false);
  });

  test('with no room to be seen in, nobody scrolls it: it is where it was once it has some again', () => {
    expect(follows(true, at(0), { top: 900, height: 2000, view: 0 })).toBe(true);
    expect(follows(false, at(200), { top: 2000, height: 2000, view: 0 })).toBe(false);
  });

  test('going down to it, on its way there', () => {
    expect(follows(true, at(900), at(300))).toBe(true);
  });
});

describe('the room under the last turn', () => {
  test('what gets shorter by itself leaves its room, and what comes takes it before anything moves', () => {
    expect(roomLeft(0, 500, 310)).toBe(190);
    expect(roomLeft(190, 310, 340)).toBe(160);
    expect(roomLeft(160, 340, 500)).toBe(0);
    expect(roomLeft(160, 340, 700)).toBe(0);
    expect(roomLeft(20, 340, 300)).toBe(60);
  });
});

describe('a row opened by hand', () => {
  // The view from 100 to 600 on the screen.
  const view = { top: 100, bottom: 600 };
  test('stays where it is when what it opens can be seen', () => {
    expect(toReveal({ top: 200, bottom: 230 }, 500, view)).toBe(0);
    expect(toReveal({ top: 200, bottom: 230 }, 600, view)).toBe(0);
    // Most of a long one is below: enough of it shows.
    expect(toReveal({ top: 300, bottom: 330 }, 1400, view)).toBe(0);
  });

  test('at the bottom, moves up as much as it takes, never past the top', () => {
    expect(toReveal({ top: 570, bottom: 598 }, 650, view)).toBe(50);
    // The prompt pinned over the top doesn't cover it.
    expect(toReveal({ top: 570, bottom: 598 }, 2000, view)).toBe(570 - 100 - 44);
    expect(toReveal({ top: 110, bottom: 138 }, 2000, { top: 100, bottom: 200 })).toBe(0);
    expect(toReveal({ top: 520, bottom: 548 }, 700, view)).toBe(100);
  });
});
