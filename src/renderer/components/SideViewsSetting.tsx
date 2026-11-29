// Settings › Appearance › Sidebar layout: the drawn views under the container that holds each ("Sidebar", "Second
// sidebar"), each with its container choice and Move up / down, and a Reset. The same rules as the view's context menu
// decide what is offered. A move made here changes the arrangement only: the window behind the sheet stays as it is.
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { VIEW_ICON, VIEW_LABEL } from '../side-views';
import { rulesFor } from '../side-view-menu';
import { servicesView } from '../features';
import { drawnViews, sameViews, DEFAULT_SIDEBAR_VIEWS, type Dock, type SidebarViews, type ViewId } from '@shared/sidebar-views';
import { Icon } from './Icon';
import { Segmented } from './Segmented';

const DOCKS: { dock: Dock; label: string; icon: 'sidebar' | 'secondSidebar' }[] = [
  { dock: 'sidebar', label: t.sideViews.inSidebar, icon: 'sidebar' },
  { dock: 'second', label: t.sideViews.inSecond, icon: 'secondSidebar' }
];

/** The row's container choice as it stands. */
const CHOSEN = '[role="radio"][aria-checked="true"]';

/**
 * One view's row. Its row moves when the view does (to the other head, or a place along); the keyboard, when it was
 * in the row, stays on the control it pressed there, or on the next one in use (Move down at the end: Move up).
 */
function ViewRow({ v, dock, layout, services }: { v: ViewId; dock: Dock; layout: SidebarViews; services: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    const sel = refocus.current;
    refocus.current = null;
    if (!sel || !row.current) return;
    const usable = [sel, '.sv-up', '.sv-down', CHOSEN].map((q) => row.current!.querySelector<HTMLElement>(q)).find((el) => el && !el.matches(':disabled'));
    usable?.focus();
  });
  /**
   * Runs a move, noting the control to keep the keyboard on (`sel`) when it is in the row. A move that changed nothing
   * re-renders nothing: its note goes, or it would take the keyboard back at the next render, from wherever it is then.
   */
  const act = (sel: string, run: () => void) => {
    const before = useApp.getState().settings.sidebarViews;
    if (row.current?.contains(document.activeElement)) refocus.current = sel;
    run();
    if (useApp.getState().settings.sidebarViews === before) refocus.current = null;
  };
  const rules = rulesFor(layout, v, services);
  const label = VIEW_LABEL[v];
  const stuck = dock === 'sidebar' && !rules.toOther;
  return (
    <div ref={row} className="set-row sv-row" data-view={v}>
      <div className="set-text">
        <span className="set-label sv-name"><Icon name={VIEW_ICON[v]} size={14} stroke={1.6} />{label}</span>
        {stuck && <span className="set-hint">{t.sideViews.needOne}</span>}
      </div>
      <div className="set-control sv-control">
        <Segmented<Dock> label={t.sideViews.setWhere(label)} value={dock}
          options={[{ value: 'sidebar', label: t.sideViews.inSidebar }, { value: 'second', label: t.sideViews.inSecond, disabled: stuck, ...(stuck ? { tip: t.sideViews.needOne } : {}) }]}
          // The container already chosen does nothing (a move to it would put the view at its end).
          onChange={(to) => { if (to !== dock) act(CHOSEN, () => useApp.getState().moveView(v, to, { inPlace: true })); }} />
        <button type="button" className="icon-btn sv-up" aria-label={t.sideViews.setUp(label)} data-tip={t.sideViews.up} disabled={!rules.up} onClick={() => act('.sv-up', () => useApp.getState().shiftView(v, -1))}><Icon name="chevronUp" size={14} stroke={1.8} /></button>
        <button type="button" className="icon-btn sv-down" aria-label={t.sideViews.setDown(label)} data-tip={t.sideViews.down} disabled={!rules.down} onClick={() => act('.sv-down', () => useApp.getState().shiftView(v, 1))}><Icon name="chevronDown" size={14} stroke={1.8} /></button>
      </div>
    </div>
  );
}

export function SideViewsSetting() {
  const layout = useApp((s) => s.settings.sidebarViews);
  const services = useApp((s) => servicesView(s.settings.showServices));
  // One list for both heads, so a row keeps its element when its view changes container.
  const rows: ReactNode[] = [];
  for (const { dock, label, icon } of DOCKS) {
    rows.push(<div key={`head-${dock}`} className="sv-sub"><Icon name={icon} size={13} stroke={1.6} />{label}</div>);
    const views = drawnViews(layout, dock, { services });
    if (!views.length) rows.push(<div key={`empty-${dock}`} className="set-hint sv-empty">{t.sideViews.setEmpty}</div>);
    for (const v of views) rows.push(<ViewRow key={v} v={v} dock={dock} layout={layout} services={services} />);
  }
  return (
    <>
      <div className="set-group-title sv-title">
        <span>{t.sideViews.setTitle}</span>
        <button type="button" className="sv-reset" disabled={sameViews(layout, DEFAULT_SIDEBAR_VIEWS)} onClick={() => useApp.getState().resetSideViews()}>{t.sideViews.setReset}</button>
      </div>
      <div className="set-hint sv-hint">{t.sideViews.setHint}</div>
      {rows}
    </>
  );
}
