import { describe, expect, test } from 'vitest';
import { pace } from './pace';

/** A window whose clock goes on by hand: a frame every 16 ms while it draws. */
function setup(o: { hidden?: boolean } = {}) {
  let now = 0;
  const timers: { at: number; cb: () => void }[] = [], drawn: number[] = [];
  let took = 0;
  const at = (ms: number, cb: () => void) => { timers.push({ at: ms, cb }); };
  const frame = pace({ now: () => now, frame: (cb) => { if (!o.hidden) at((Math.floor(now / 16) + 1) * 16, cb); }, later: (cb, ms) => at(now + ms, cb), drawn: (cb) => cb() });
  const run = (until: number) => {
    for (;;) {
      const next = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers.splice(timers.indexOf(next), 1);
      now = Math.max(now, next.at); next.cb();
    }
    now = Math.max(now, until);
  };
  /** Something to draw, that takes this long. */
  const draw = (ms = 0) => { took = ms; frame(() => { drawn.push(now); now += took; }); };
  return { draw, run, drawn };
}

describe('when a window draws what has come', () => {
  test('at its next frame, once', () => {
    const w = setup();
    w.draw(); w.run(15);
    expect(w.drawn).toEqual([]);
    w.run(5000);
    expect(w.drawn).toEqual([16]);
  });

  test('every frame while a draw is quick; three parts of the time in four are left when it isn’t', () => {
    const w = setup();
    for (let i = 0; i < 4; i++) { w.draw(5); w.run(16 * (i + 1) + 6); }
    expect(w.drawn).toEqual([16, 32, 48, 64]);
    w.draw(40); w.run(125);
    expect(w.drawn.at(-1)).toBe(80);
    // It ended at 120: nothing before 240.
    w.draw(1); w.run(239);
    expect(w.drawn.at(-1)).toBe(80);
    w.run(260);
    expect(w.drawn.at(-1)).toBe(256);
    w.draw(1); w.run(280);
    expect(w.drawn.at(-1)).toBe(272);
  });

  test('a window that isn’t drawn has it within a second', () => {
    const w = setup({ hidden: true });
    w.draw(); w.run(999);
    expect(w.drawn).toEqual([]);
    w.run(1000);
    expect(w.drawn).toEqual([1000]);
    // Nor before it is time.
    w.draw(400); w.run(2400);
    w.draw(); w.run(3599);
    expect(w.drawn).toEqual([1000, 2000]);
    w.run(3600);
    expect(w.drawn).toEqual([1000, 2000, 3600]);
  });
});
