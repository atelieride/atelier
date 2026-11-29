import { secondVisible } from '../side-views';
import { t } from '../i18n/en';
import { useApp } from '../store';

/**
 * While a view is dragged and the Second sidebar is not on screen (hidden, empty, or another space in front), a strip
 * on its side of the work area stands for it: dropped there, the view goes to the Second sidebar. An overlay, so no
 * column moves. The drag engine measures it (`.dock-drop-strip`) and lights it.
 */
export function DockDropStrip() {
  const on = useApp((s) => s.viewDrag !== null && !secondVisible(s));
  if (!on) return null;
  return <div className="dock-drop-strip" aria-hidden="true"><span>{t.sideViews.dropHere}</span></div>;
}
