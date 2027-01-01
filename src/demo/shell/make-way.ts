// "Things to try" makes way for the Changes panel: the list floats bottom right, which is where the
// panel keeps its commit bar and drawer. Drawer closed: the list stays on the right, lifted just above the bar (the
// workspace stays uncovered: Redis' "Ask Claude Why It Failed" sits bottom right there). Drawer open: the list sits just
// left of the panel, so ✦, the message and Commit stay reachable. An Ask panel docks at
// its pane's right edge with its composer at the bottom: a list that would touch it sits just left of it, as it does of
// what the Changes panel has open over itself. A chat has its
// field at its pane's bottom, or the card to answer: the list sits above either, and so does a notice. Pure: the shell
// measures and sets `right`/`bottom`.

/** The list's usual distance from the window's right edge (and from the panel when it moves left of it). */
export const CHECK_GAP = 16;
/** The list's usual distance from the window's bottom (above the app's footer). */
export const CHECK_BOTTOM = 40;
/** Space left between the list and the commit bar under it. */
const OVER_BAR = 8;
/** The list's width when open (shell.css `.dm-check`); folded it is narrower, so this is the widest it covers. */
const CHECK_WIDTH = 300;
/** A notice's width at most (shell.css `.dm-toast`), and its usual distance from the bottom. */
const TOAST_WIDTH = 560, TOAST_BOTTOM = 44;

export interface PlaceInput {
  /** The Changes panel, null when it doesn't show. */
  changes: { left: number; width: number } | null;
  /** The commit bar's top edge, null when there is none (the drawer open, Read-only). */
  barTop: number | null;
  /** The commit drawer is open. */
  drawer: boolean;
  width: number;
  height: number;
  /** The right-most Ask panel on screen (docked or a sheet), null when none shows. */
  ask?: { left: number; width: number } | null;
  /** The right-most chat's field, with what it asks above it, null when no chat shows. */
  chat?: { left: number; width: number; top: number } | null;
  /** What the Changes panel has open over it (its filters), null when nothing is. */
  popover?: { left: number; width: number } | null;
}

function changesPlace(o: PlaceInput): { right: number; bottom: number } {
  const usual = { right: CHECK_GAP, bottom: CHECK_BOTTOM };
  if (!o.changes || o.changes.width <= 0) return usual;
  if (o.drawer) return { right: Math.max(CHECK_GAP, Math.round(o.width - o.changes.left + CHECK_GAP)), bottom: CHECK_BOTTOM };
  if (o.barTop === null) return usual;
  return { right: CHECK_GAP, bottom: Math.max(CHECK_BOTTOM, Math.round(o.height - o.barTop + OVER_BAR)) };
}

/** Whether the list, this far from the right edge, is over something. */
const over = (o: PlaceInput, right: number, it: { left: number; width: number }): boolean =>
  it.width > 0 && o.width - right > it.left && o.width - right - CHECK_WIDTH < it.left + it.width;

export function checklistPlace(o: PlaceInput): { right: number; bottom: number } {
  let at = changesPlace(o);
  const { ask, chat, popover } = o;
  for (const it of [popover, ask]) if (it && over(o, at.right, it)) at = { right: Math.max(at.right, Math.round(o.width - it.left + CHECK_GAP)), bottom: CHECK_BOTTOM };
  return chat && over(o, at.right, chat) ? { ...at, bottom: Math.max(at.bottom, Math.round(o.height - chat.top + OVER_BAR)) } : at;
}

/** How high a notice is, in the middle of the window: over a chat's field when that is there. */
export function toastBottom({ width, height, chat }: Pick<PlaceInput, 'width' | 'height' | 'chat'>): number {
  const under = chat && chat.width > 0 && chat.left < (width + TOAST_WIDTH) / 2 && chat.left + chat.width > (width - TOAST_WIDTH) / 2;
  return under ? Math.max(TOAST_BOTTOM, Math.round(height - chat.top + OVER_BAR)) : TOAST_BOTTOM;
}
