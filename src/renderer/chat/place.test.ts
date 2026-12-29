import { describe, expect, test } from 'vitest';
import { putAt, readAt } from './place';

const row = (top: number, height: number) => ({ top, bottom: top + height });

describe('the row being read', () => {
  test('is the first that begins in sight, below what is pinned at the top', () => {
    expect(readAt([row(-60, 28), row(-30, 28), row(40, 28), row(70, 28)], 40)).toBe(2);
    expect(readAt([row(40, 28)], 40)).toBe(0);
  });

  test('or one that began above, when enough of it is there to read', () => {
    expect(readAt([row(-500, 700), row(200, 28)], 40)).toBe(0);
    // The last lines of one that is going away aren't what is being read.
    expect(readAt([row(-500, 580), row(80, 28)], 40)).toBe(1);
    expect(readAt([row(30, 28), row(60, 28)], 40)).toBe(1);
  });

  test('none, when all of them are above', () => {
    expect(readAt([row(-90, 28), row(20, 30)], 40)).toBe(-1);
    expect(readAt([], 40)).toBe(-1);
  });
});

describe('where it goes back to', () => {
  test('where it was', () => {
    expect(putAt(120, 28, 40)).toBe(120);
    expect(putAt(-300, 700, 40)).toBe(-300);
    expect(putAt(50, 28, 40)).toBe(50);
  });
  test('closed while it was being read from its middle, its line is the first in sight', () => {
    expect(putAt(-300, 28, 40)).toBe(40);
    expect(putAt(-300, 330, 40)).toBe(40);
  });
});
