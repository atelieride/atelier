import { memo, useEffect, useState } from 'react';
import type { Asleep } from '@shared/sleep';
import { useApp } from '../store';
import { t } from '../i18n/en';
import { copyText } from '../clipboard';
import { asleepNote } from '../sleep-view';
import { useDayTurn } from '../minute';
import { Icon } from './Icon';

/** What was typed for a session that didn't come back: it goes into its prompt at the next try, and can be copied. */
function CopyKept({ id }: { id: string }) {
  const text = useApp((s) => s.keptText[id]);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1400); return () => clearTimeout(timer); }, [copied]);
  if (!text) return null;
  const copy = () => { void copyText(text).then((ok) => { if (ok) setCopied(true); }); };
  return (
    <button type="button" className="asleep-copy" data-tip={t.sleep.copyKept} aria-label={t.sleep.copyKept} onClick={(e) => { e.stopPropagation(); copy(); }}>
      <Icon name={copied ? 'check' : 'copy'} size={13} stroke={copied ? 2.2 : 1.6} />
    </button>
  );
}

/**
 * Over a sleeping session's last screen: since when, and the way back. The screen under it can still be read, scrolled
 * and copied; Enter, typing or a click there wake it too (TerminalView, main).
 */
export const AsleepNote = memo(function AsleepNote({ id, asleep }: { id: string; asleep: Asleep }) {
  const now = useDayTurn(!asleep.waking);
  const wake = () => { useApp.getState().wakeSession(id); };
  return (
    <div className={`asleep-note${asleep.waking ? ' is-waking' : ''}${asleep.cut || asleep.failed ? ' is-cut' : ''}`} role="status">
      <Icon name="moon" size={13} stroke={1.8} />
      <span className="asleep-when">{asleepNote(asleep, now)}</span>
      {asleep.failed && <CopyKept id={id} />}
      {!asleep.waking && <button type="button" className="asleep-wake" onClick={(e) => { e.stopPropagation(); wake(); }}>{asleep.failed ? t.sleep.retryButton : t.sleep.wakeButton}<span className="mono asleep-key" aria-hidden="true">↵</span></button>}
    </div>
  );
}, (a, b) => a.id === b.id && a.asleep.since === b.asleep.since && a.asleep.waking === b.asleep.waking && a.asleep.cut === b.asleep.cut && a.asleep.failed === b.asleep.failed);
