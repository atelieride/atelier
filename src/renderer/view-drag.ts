// Side views dragged between the Sidebar and the Second sidebar, by a view's activity-bar icon or tab: the press, and
// the caret the bar and the tab row draw where a dragged view would land. The drag itself (view-drag-run.ts) comes
// with the first press, out of the window's first load.
import type { Dock, ViewId } from '@shared/sidebar-views';
import { drawnIn } from './side-views';
import type { AppState } from './store';

let run: Promise<typeof import('./view-drag-run')> | undefined;

/**
 * A press on view `v`'s icon or tab `el` (primary button): the start of a possible drag; under 4 px it stays a click.
 * The first one waits for the drag's code: a move meanwhile is caught up, a release meanwhile left a click (and this
 * press listens no more: the moves of a next one are that one's).
 */
export function pressView(e: PointerEvent, v: ViewId, el: HTMLElement): void {
  // ⌃-click is the context menu on macOS.
  if (e.button !== 0 || e.ctrlKey) return;
  let moved: PointerEvent | null | undefined;
  const meanwhile = new AbortController();
  const seen = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (ev.type === 'pointermove') { moved = ev; return; }
    moved = null;
    meanwhile.abort();
  };
  for (const type of ['pointermove', 'pointerup', 'pointercancel'] as const) window.addEventListener(type, seen, { capture: true, signal: meanwhile.signal });
  void (run ??= import('./view-drag-run')).then((m) => {
    meanwhile.abort();
    if (moved !== null) m.press(e, v, el, moved ?? null);
  }, () => { meanwhile.abort(); run = undefined; });
}

/**
 * The caret container `dock` draws for the drag in progress: before the view the drop lands in front of, or after its
 * last view for its end; '' for none (a refused drop has none). One string, so a selector of it changes only with it.
 */
export function caretOf(s: Pick<AppState, 'viewDrag' | 'settings'>, dock: Dock): string {
  const t = s.viewDrag && !s.viewDrag.refused ? s.viewDrag.target : null;
  if (t?.dock !== dock) return '';
  const at = t.before ?? drawnIn(s, dock).at(-1);
  return at ? `${t.before ? 'before' : 'after'} ${at}` : '';
}

/** The caret's class on view `v`'s icon or tab. */
export const caretClass = (caret: string, v: string): string => (caret.endsWith(` ${v}`) ? ` is-caret-${caret.split(' ')[0]}` : '');
