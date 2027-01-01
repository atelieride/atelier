// The keyboard goes from a chat to its terminal, or back, and nobody pressed a key for that: what is pressed right then was
// meant for the one that had it. An Enter would pick what is lit in a panel, or send what is half written.
import { typesWithAltGr, type KeyLike } from '@shared/accelerators';
import { currentPlatform } from '@shared/platform';

/** Long enough to see that something else has the keyboard now. */
const SEEN_MS = 500;

export const ANY = (): boolean => true;
/** Letters may come at once: they are written, and no more. */
export const ANSWERS = (key: string): boolean => key === 'Enter' || key === 'Escape';

/** What somebody presses who is writing. */
const WRITES = new Set(['Enter', 'Backspace', 'Dead', 'Process']);
const writes = (key: string): boolean => key.length === 1 || WRITES.has(key);

/** Whether it is one of a shortcut's: with AltGr, which Windows tells as Ctrl and Alt, a sign is written like any other. */
export const isShortcut = (e: KeyLike): boolean => (e.metaKey || e.ctrlKey) && !typesWithAltGr(e, currentPlatform() === 'darwin');

let over: (() => void) | null = null;

/**
 * From now on, and for so long, those keys do nothing in this window. One that is down since before then doesn't until it
 * is let go, nor does what somebody goes on writing: that begins anew with each of its keys.
 */
export function handsOver(keys: (key: string) => boolean, ms = SEEN_MS): void {
  over?.();
  let since = performance.now();
  const onKey = (e: KeyboardEvent): void => {
    if (isShortcut(e)) return;
    // It is pressed anew: whatever was down no longer says anything.
    if (!e.repeat && performance.now() - since >= ms) { over!(); return; }
    if (!keys(e.key)) return;
    if (!e.repeat && writes(e.key)) since = performance.now();
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, { capture: true });
  over = () => { window.removeEventListener('keydown', onKey, { capture: true }); over = null; };
}
