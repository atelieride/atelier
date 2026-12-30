// A part of the window that has a chunk of its own, and so is never in the first bundle.
import { useEffect, useState, type ComponentType, type FunctionComponent } from 'react';

interface Loads {
  /** Ahead of the first time it is drawn, so that it is there at once then. */
  load(): Promise<unknown>;
}
export type Late<P> = FunctionComponent<P> & Loads;

/**
 * It loads by itself as soon as the window has nothing else to do, if it is `wanted` there. Only from this disk: over a
 * network (the live demo's page) it would be a download that nobody asked for.
 */
export function useAhead(part: Loads, wanted: boolean): void {
  useEffect(() => {
    if (!wanted || location.protocol !== 'file:') return;
    const idle = window.requestIdleCallback(() => { void part.load().catch(() => {}); });
    return () => window.cancelIdleCallback(idle);
  }, [part, wanted]);
}

/**
 * What `get` brings, asked for when it is first drawn: nothing until it has come. (React holds back what it waits for by
 * itself, as a lazy component, for a third of a second at least.) Couldn't it come, the nearest boundary has the error.
 */
export function late<P extends object>(get: () => Promise<ComponentType<P>>): Late<P> {
  let its: ComponentType<P> | null = null;
  const load = () => get().then((c) => (its = c));
  function Its(props: P) {
    const [Is, setIs] = useState<ComponentType<P> | null>(() => its), [broke, setBroke] = useState<unknown>(null);
    useEffect(() => { if (!Is) void load().then((c) => setIs(() => c), setBroke); }, [Is]);
    if (broke) throw broke;
    return Is && <Is {...props} />;
  }
  return Object.assign(Its, { load });
}
