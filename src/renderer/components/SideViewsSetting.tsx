// Settings › Appearance › Sidebar layout: one row per drawn view with the container it lives in and Move up / down,
// and a Reset. The same rules as the view's context menu decide what is offered.
import { t } from '../i18n/en';
import { useApp } from '../store';
import { drawnIn, VIEW_ICON, VIEW_LABEL } from '../side-views';
import { moveRules } from '../side-view-menu';
import { dockOf, sameViews, DEFAULT_SIDEBAR_VIEWS, type Dock, type ViewId } from '@shared/sidebar-views';
import { Icon } from './Icon';
import { Segmented } from './Segmented';

function ViewRow({ v }: { v: ViewId }) {
  const dock = useApp((s) => dockOf(s.settings.sidebarViews, v));
  // Re-read the rules whenever the arrangement or Services' setting changes.
  useApp((s) => s.settings.sidebarViews);
  useApp((s) => s.settings.showServices);
  const rules = moveRules(v);
  const label = VIEW_LABEL[v];
  const stuck = dock === 'sidebar' && !rules.toOther;
  return (
    <div className="set-row sv-row" data-view={v}>
      <div className="set-text">
        <span className="set-label sv-name"><Icon name={VIEW_ICON[v]} size={14} stroke={1.6} />{label}</span>
        {stuck && <span className="set-hint">{t.sideViews.needOne}</span>}
      </div>
      <div className="set-control sv-control">
        <Segmented<Dock> label={t.sideViews.setWhere(label)} value={dock}
          options={[{ value: 'sidebar', label: t.sideViews.inSidebar }, { value: 'second', label: t.sideViews.inSecond, disabled: stuck, ...(stuck ? { tip: t.sideViews.needOne } : {}) }]}
          onChange={(to) => useApp.getState().moveView(v, to)} />
        <button type="button" className="icon-btn" aria-label={t.sideViews.setUp(label)} data-tip={t.sideViews.up} disabled={!rules.up} onClick={() => useApp.getState().shiftView(v, -1)}><Icon name="chevronUp" size={14} stroke={1.8} /></button>
        <button type="button" className="icon-btn" aria-label={t.sideViews.setDown(label)} data-tip={t.sideViews.down} disabled={!rules.down} onClick={() => useApp.getState().shiftView(v, 1)}><Icon name="chevronDown" size={14} stroke={1.8} /></button>
      </div>
    </div>
  );
}

export function SideViewsSetting() {
  const layout = useApp((s) => s.settings.sidebarViews);
  const showServices = useApp((s) => s.settings.showServices);
  const drawn = { settings: { sidebarViews: layout, showServices } };
  const views = [...drawnIn(drawn as Parameters<typeof drawnIn>[0], 'sidebar'), ...drawnIn(drawn as Parameters<typeof drawnIn>[0], 'second')];
  return (
    <>
      <div className="set-group-title sv-title">
        <span>{t.sideViews.setTitle}</span>
        <button type="button" className="sv-reset" disabled={sameViews(layout, DEFAULT_SIDEBAR_VIEWS)} onClick={() => useApp.getState().resetSideViews()}>{t.changesFilters.reset}</button>
      </div>
      <div className="set-hint sv-hint">{t.sideViews.setHint}</div>
      {views.map((v) => <ViewRow key={v} v={v} />)}
    </>
  );
}
