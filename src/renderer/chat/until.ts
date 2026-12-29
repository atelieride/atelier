// What says something else by itself after a while (a time, a countdown) is drawn again when it does.
import { useEffect, useReducer } from 'react';

/** A sleeping computer's timers drift: a long wait is looked at again in between. */
const MOST = 3_600_000;

/** Draws again at the first of these moments. */
export function useUntil(...moments: (number | null)[]): void {
  const [n, tick] = useReducer((x: number) => x + 1, 0), until = Math.min(...moments.map((m) => m ?? Infinity));
  useEffect(() => {
    if (until === Infinity) return;
    const timer = setTimeout(tick, Math.min(MOST, Math.max(20, until - Date.now() + 5)));
    return () => clearTimeout(timer);
  }, [until, n]);
}
