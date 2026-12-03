import { useEffect, useState } from 'react';
import type { DialogKey, VoiceDialog } from '@shared/voice/route';
import { Icon } from '../components/Icon';
import { tvoice as tv } from '../i18n/voice';
import { choose } from './actions';

/** How long a newly drawn dialog's options stay unclickable: a click aimed at the one before never lands on them. */
const SETTLE_MS = 350;

/**
 * The open permission or question as read from the screen: its title and its options. A click is the same as saying the
 * option, for this dialog only (its key goes with it). A menu or a list of several choices is answered on the screen,
 * so its options only show. When another dialog takes this one's place, it pops in afresh and its options wait a moment.
 */
export function DialogOptions({ dialog }: { dialog: VoiceDialog & { key: DialogKey } }) {
  const onScreen = dialog.wait === 'menu' || dialog.several;
  const id = `${dialog.key.ask ?? ''}/${dialog.key.page}`;
  // The dialog whose options have been on screen long enough to be clicked.
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setReady(id), SETTLE_MS);
    return () => clearTimeout(t);
  }, [id]);
  const settling = ready !== id;
  return (
    <div key={id} className="vv-need" role="group" aria-label={dialog.title}>
      <div className="vv-need-head">
        <Icon name="warning" size={14} stroke={1.8} />
        <span className="vv-need-title mono" data-tip={dialog.title}>{dialog.title}</span>
        {onScreen && <span className="vv-need-note">{tv.onScreen}</span>}
      </div>
      <div className="vv-opts">
        {dialog.options.map((o, i) => (
          <button
            key={o.n} type="button" className={`vv-opt${i === 0 && !onScreen ? ' is-primary' : ''}${settling && !onScreen ? ' is-settling' : ''}`}
            disabled={onScreen || settling} data-tip={o.label} onClick={() => choose(o.n, dialog.key)}
          >
            <kbd>{o.n}</kbd>
            <span className="vv-opt-label">{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
