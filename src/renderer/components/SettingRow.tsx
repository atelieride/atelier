import type { ReactNode } from 'react';
import { t } from '../i18n/en';
import { openBelow } from '../menus';
import { useApp } from '../store';
import { Icon } from './Icon';

/** disabled: a row that depends on another setting which is off (dimmed; its control is disabled by the caller). */
/** `danger`: the warning in rose with a struck shield (launch flags that skip permissions), else amber. `note`: a line of its own under the hint. */
export function Row({ label, hint, warn, danger = false, disabled = false, note, children }: { label: string; hint?: string; warn?: string | null; danger?: boolean; disabled?: boolean; note?: ReactNode; children: ReactNode }) {
  return (
    <div className={`set-row${disabled ? ' is-disabled' : ''}`}>
      <div className="set-text">
        <span className="set-label">{label}</span>{hint && <span className="set-hint">{hint}</span>}
        {warn && <span className={`set-warn${danger ? ' is-danger' : ''}`} role="note"><Icon name={danger ? 'shieldOff' : 'info'} size={12} stroke={1.8} />{warn}</span>}
        {note}
      </div>
      <div className="set-control">{children}</div>
    </div>
  );
}

/** Under a setting this window's project has its own of (`value`, by name): what it is, and where it is changed. */
export function OwnNote({ value }: { value: string | undefined }) {
  const project = useApp((s) => s.project?.name);
  if (!value || project === undefined) return null;
  return (
    <span className="set-own" role="note">
      {t.projectSettings.own(project, value)}
      <button type="button" className="link-btn" onClick={() => useApp.getState().setProjectSettingsOpen(true)}>{t.projectSettings.open}</button>
    </span>
  );
}

/** A choice among many (more than a segmented control holds): a button that opens the Aurora menu below it. */
export function MenuSelect({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  const current = options.find((o) => o.value === value)?.label ?? value;
  return (
    <button type="button" className="set-select" aria-label={`${label}: ${current}`} aria-haspopup="menu"
      onClick={(e) => openBelow(e.currentTarget, options.map((o) => ({ id: o.value, label: o.label, icon: o.value === value ? 'check' as const : undefined, run: () => onChange(o.value) })))}>
      <span>{current}</span><Icon name="chevronDown" size={12} stroke={1.9} />
    </button>
  );
}
