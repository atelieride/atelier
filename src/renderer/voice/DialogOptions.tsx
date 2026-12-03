import type { VoiceDialog } from '@shared/voice/route';
import { Icon } from '../components/Icon';
import { tvoice as tv } from '../i18n/voice';
import { choose } from './actions';

/**
 * The open permission or question as read from the screen: its title and its options. A click is the same as saying the
 * option. A menu or a list of several choices is answered on the screen, so its options only show.
 */
export function DialogOptions({ dialog }: { dialog: VoiceDialog }) {
  const onScreen = dialog.wait === 'menu' || dialog.several;
  return (
    <div className="vv-need" role="group" aria-label={dialog.title}>
      <div className="vv-need-head">
        <Icon name="warning" size={14} stroke={1.8} />
        <span className="vv-need-title mono" data-tip={dialog.title}>{dialog.title}</span>
        {onScreen && <span className="vv-need-note">{tv.onScreen}</span>}
      </div>
      <div className="vv-opts">
        {dialog.options.map((o, i) => (
          <button key={o.n} type="button" className={`vv-opt${i === 0 && !onScreen ? ' is-primary' : ''}`} disabled={onScreen} data-tip={o.label} onClick={() => choose(o.n)}>
            <kbd>{o.n}</kbd>
            <span className="vv-opt-label">{o.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
