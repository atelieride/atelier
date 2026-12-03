// Whether this window draws a voice view right now (in any pane): the footer pill is for windows that don't. The view
// registers while it is mounted, which is only while its terminal's tab is in front in its pane. Both sides load with
// voice mode, never in the first bundle.
import { useSyncExternalStore } from 'react';

let shown = 0;
const listeners = new Set<() => void>();
const emit = () => { for (const l of [...listeners]) l(); };

/** A voice view is on screen; the returned function says it is gone. */
export function viewShown(): () => void {
  shown++;
  emit();
  let done = false;
  return () => { if (!done) { done = true; shown--; emit(); } };
}

export function useViewShown(): boolean {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; }, () => shown > 0);
}
