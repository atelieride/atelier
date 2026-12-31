import { beforeEach, describe, expect, test } from 'vitest';
import { DEAF_MS, Hearing, Keys, LONG_MS } from './hearing';

describe('which press was meant for what is there', () => {
  let ear: Hearing;
  /** The `n`th click of a row of them, `at` its end; `began`: when it was pressed. */
  const click = (at: number, n = 1, began = at): boolean => { ear.begins(began); return ear.takes({ timeStamp: at, detail: n }); };
  beforeEach(() => { ear = new Hearing(); });

  test('one that began once it had been seen for a moment, by when it began and not by when it ended', () => {
    expect(click(100)).toBe(false);
    ear.seen(1000);
    expect([click(1000 + DEAF_MS - 1), click(1000 + DEAF_MS)]).toEqual([false, true]);
    expect([click(1700, 1, 1100), click(1700, 1, 1500)]).toEqual([false, true]);
    // Who holds it for longer has seen what is there by now.
    expect([click(1100 + LONG_MS - 1, 1, 1100), click(1100 + LONG_MS, 1, 1100)]).toEqual([false, true]);
  });

  test('something else in it, or it is out of sight: from the beginning', () => {
    ear.seen(1000);
    ear.changes();
    expect(click(5000)).toBe(false);
    ear.seen(6000);
    expect([click(6000 + DEAF_MS - 1), click(6000 + DEAF_MS)]).toEqual([false, true]);
  });

  test('not on a button that has just moved; a key is no pointer', () => {
    ear.seen(0);
    ear.moves(2000);
    expect([click(2000 + DEAF_MS - 1), ear.takes({ timeStamp: 2100, detail: 0 }, 2100), click(2000 + DEAF_MS)]).toEqual([false, true, true]);
  });

  test('the second press of a double one is for what was there at the first: that one alone, however slow a double one may be', () => {
    ear.seen(1000);
    // They go on being counted while the pointer stays where it is.
    expect([click(2000, 2), click(2700, 3), click(3400, 4)]).toEqual([false, true, true]);
    ear.changes();
    ear.seen(4000);
    expect([click(4600, 5), click(5300, 6)]).toEqual([false, true]);
    // Each double one has a second press of its own.
    expect([click(5600), click(5700, 2), click(5800, 3), click(5900), click(5950, 2)]).toEqual([true, false, true, true, false]);
    // The first is this one's own: it is no answer twice.
    ear.changes();
    ear.seen(6000);
    expect([click(7000), click(7100, 2), click(7200, 3)]).toEqual([true, false, true]);
  });

  test('a key that is told when it began itself', () => {
    ear.seen(1000);
    expect([ear.takes({ timeStamp: 5000, detail: 0 }, 1100), ear.takes({ timeStamp: 5000, detail: 0 }, 1600)]).toEqual([false, true]);
  });
});

describe('which key was let go on a card', () => {
  const one = {}, other = {};
  const key = (code: string, name: string, on: object = one, repeat = false) => ({ code, key: name, target: on, repeat });
  let keys: Keys;
  beforeEach(() => { keys = new Keys(); });

  test('the one that went down there, once, however long it is held', () => {
    keys.down(key('Digit1', '1'));
    keys.down(key('Digit1', '1', one, true));
    expect([keys.up(key('Digit1', '1')), keys.up(key('Digit1', '1'))]).toEqual(['1', null]);
    keys.down(key('Enter', 'Enter'));
    expect(keys.up(key('Enter', 'Enter'))).toBe('Enter');
  });

  test('nothing where it went down elsewhere, or another one is let go', () => {
    expect(keys.up(key('Digit1', '1'))).toBeNull();
    keys.down(key('Digit1', '1'));
    expect([keys.up(key('Digit1', '1', other)), keys.up(key('Digit1', '1'))]).toEqual([null, null]);
    keys.down(key('Digit1', '1', one, true));
    expect(keys.up(key('Digit1', '1'))).toBeNull();
  });

  test('of two at once neither: nobody knows which was meant', () => {
    keys.down(key('Digit1', '1'));
    keys.down(key('Digit2', '2'));
    expect([keys.up(key('Digit1', '1')), keys.up(key('Digit2', '2'))]).toEqual([null, null]);
    keys.down(key('Digit1', '1'));
    keys.down(key('Digit2', '2'));
    expect([keys.up(key('Digit2', '2')), keys.up(key('Digit1', '1'))]).toEqual([null, null]);
    // One that nobody saw let go costs no more than the next.
    keys.down(key('Digit1', '1'));
    for (const said of [null, '2']) { keys.down(key('Digit2', '2')); expect(keys.up(key('Digit2', '2'))).toBe(said); }
    keys.down(key('Digit1', '1'));
    keys.down(key('Digit1', '1'));
    expect(keys.up(key('Digit1', '1'))).toBe('1');
  });

  test('a figure that needs Shift is the one it was as it went down, whichever is let go first', () => {
    // AZERTY has its figures above.
    keys.down(key('Digit1', '1'));
    expect([keys.up(key('ShiftLeft', 'Shift')), keys.up(key('Digit1', '&'))]).toEqual([null, '1']);
    keys.down(key('Digit2', '2'));
    expect([keys.up(key('Digit2', '2')), keys.up(key('ShiftLeft', 'Shift'))]).toEqual(['2', null]);
    // Down already for the capital that comes after it.
    keys.down(key('Digit3', '3'));
    expect(keys.up(key('Digit3', '!'))).toBe('3');
  });

  test('the keyboard went elsewhere meanwhile: what is let go there is nothing', () => {
    keys.down(key('Digit1', '1'));
    keys.gone();
    expect(keys.up(key('Digit1', '1'))).toBeNull();
    keys.down(key('Digit2', '2'));
    expect(keys.up(key('Digit2', '2'))).toBe('2');
  });
});
