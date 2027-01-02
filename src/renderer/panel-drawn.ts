// The width a side container is drawn at: a small window draws it narrower than its saved width,
// and what sits beside it (toasts) or tells its size (its edge's aria-valuenow) follows what is drawn.
import { useLayoutEffect, useState } from 'react';
import type { Panel } from './panels';
import { drawnNow } from './side-views';
import { useApp } from './store';

/** The containers, children of the window's body: the Sidebar, and the Second sidebar (`changes`). */
export const PANEL_SEL: Record<Panel, string> = { sidebar: ':scope > .sidebar', changes: ':scope > .second-sidebar' };

/**
 * Its drawn width while `active` (null otherwise, or without the container): read again as the window resizes and
 * whenever either container's saved width, whether either one is drawn (shown or hidden, the space in front, the
 * views it has to draw), either one's view or the arrangement changes.
 */
export function useDrawnWidth(panel: Panel, active: boolean): number | null {
  const [w, setW] = useState<number | null>(null);
  const layout = useApp((s) => {
    const views = s.settings.sidebarViews, { services, mentioned } = drawnNow(s);
    return `${s.panels.sidebar}:${s.panels.changes}:${s.showChanges}:${s.space}:${s.activity}:${s.sidebarHidden}:${s.secondFront}`
      + `:${services}:${mentioned}:${views.sidebar.join(',')}/${views.second.join(',')}`;
  });
  useLayoutEffect(() => {
    if (!active) { setW(null); return; }
    const body = document.querySelector<HTMLElement>('.app > .body');
    if (!body) { setW(null); return; }
    const read = () => {
      const el = body.querySelector<HTMLElement>(PANEL_SEL[panel]);
      setW(el ? Math.round(el.getBoundingClientRect().width) : null);
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(body);
    return () => ro.disconnect();
  }, [panel, active, layout]);
  return w;
}
