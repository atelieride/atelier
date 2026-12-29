// When the window draws what has come of a conversation: just before its next frame, whatever came meanwhile at once.
// While a draw takes long (a list of hundreds of points being written), less often: scrolling and typing always have most
// of the time. A window that isn't drawn (hidden, covered) has no frames: there, within a second.

/** Calls back when it is time to draw. */
export type Pace = (draw: () => void) => void;

export interface PaceDeps {
  now(): number;
  frame(cb: () => void): void;
  later(cb: () => void, ms: number): void;
  /** Calls back once what was changed is on the page. */
  drawn(cb: () => void): void;
}

/** A draw up to here can be made at every frame. */
const QUICK_MS = 5;
/** Of a slow one's time, how many times as much is left before the next. */
const REST = 3;
const HIDDEN_MS = 1000;

export function pace(d: PaceDeps): Pace {
  let notBefore = 0;
  return (draw) => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      const from = d.now();
      draw();
      d.drawn(() => { const took = d.now() - from; if (took > QUICK_MS) notBefore = d.now() + took * REST; });
    };
    const wait = notBefore - d.now();
    if (wait > 0) d.later(() => d.frame(go), wait); else d.frame(go);
    d.later(go, Math.max(HIDDEN_MS, wait));
  };
}

/** React puts a store's change on the page in a microtask of its own, asked for before this one. */
export const ofWindow = (): Pace => pace({
  now: () => performance.now(),
  frame: (cb) => { requestAnimationFrame(cb); },
  later: (cb, ms) => { setTimeout(cb, ms); },
  drawn: (cb) => { queueMicrotask(cb); }
});
