// The keyboard goes from a chat to its terminal, or back, and nobody pressed a key for that: what is pressed right then was
// meant for the one that had it. An Enter would pick what is lit in a panel, or send what is half written.

/** Long enough to see that something else has the keyboard now. */
const SEEN_MS = 500;

export const ANY = (): boolean => true;
/** Letters may come at once: they are written, and no more. */
export const ANSWERS = (key: string): boolean => key === 'Enter' || key === 'Escape';

let over: (() => void) | null = null;

/** From now on, and for so long, those keys do nothing in this window. One that is down since before then doesn't until it is let go. */
export function handsOver(keys: (key: string) => boolean, ms = SEEN_MS): void {
  over?.();
  const since = performance.now();
  const onKey = (e: KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey) return;
    // It is pressed anew: whatever was down no longer says anything.
    if (!e.repeat && performance.now() - since >= ms) { over!(); return; }
    if (!keys(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, { capture: true });
  over = () => { window.removeEventListener('keydown', onKey, { capture: true }); over = null; };
}
