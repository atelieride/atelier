// What main says of a sleeping session that did not come back, or whose prompt never took what was typed for it.
import type { AppNotice } from '@shared/api';
import { copyText } from './clipboard';
import { shownTerminals } from './companion/actions';
import { useApp } from './store';
import { t } from './i18n/en';

/** Longer than a toast with an action: past it, the text is nowhere to be read. */
const TEXT_MS = 30_000;

export function sleepNotice(n: Extract<AppNotice, { kind: 'wake-failed' | 'not-typed' }>): void {
  const { showToast, select, keptText } = useApp.getState();
  if (n.kind === 'not-typed') {
    showToast(t.sleep.notTyped(n.title), { label: t.sleep.copyTyped, run: () => void copyText(n.text) }, undefined, TEXT_MS);
    return;
  }
  const { id, title, reason, text } = n;
  const { [id]: _was, ...others } = keptText;
  useApp.setState({ keptText: text ? { ...others, [id]: text } : others });
  if (reason) showToast(t.sleep.wakeFailed(title, reason), { label: t.confirm.openLogs, run: () => void window.atelier.openLogs() });
  // On screen, the pill over it says it, with the text to copy (AsleepNote).
  else if (shownTerminals().has(id)) return;
  else if (text) showToast(t.sleep.wakeFailedKept(title), { label: t.sleep.copyTyped, run: () => void copyText(text) });
  else showToast(t.sleep.wakeFailedScreen(title), { label: t.sleep.showSession, run: () => select(id, { wake: false }) });
}
