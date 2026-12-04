import { Icon } from '../components/Icon';
import { tvoice as tv } from '../i18n/voice';
import { useApp } from '../store';
import { MUTE_KEYS, toggleMute } from './actions';
import { useViewShown } from './shown';
import './voice.css';

/**
 * The footer pill while voice mode is live and this window draws no voice view in any pane (another project's window, or
 * this window with another tab in front): who it is talking to, mute, Show (brings that session to the front
 * wherever it is) and Stop. Loads only once a conversation is live.
 */
export function VoicePill() {
  const view = useApp((s) => s.voice);
  const shown = useViewShown();
  const keys = MUTE_KEYS[useApp((s) => s.settings.voiceMuteShortcut)] ?? null;
  if (!view || shown) return null;
  return (
    <div className={`foot-voice${view.muted ? ' is-muted' : ''}`} role="group" aria-label={tv.region}>
      <Icon name="waveform" size={11} stroke={2} />
      <span className="foot-voice-name">{view.device ? (view.paused ? tv.pillReconnecting : tv.pillOn(view.device.name)) : view.muted ? tv.pillMuted : tv.pillTalking} · <b>{view.title}</b></span>
      <button type="button" className="foot-voice-btn is-icon" aria-pressed={view.muted} aria-label={view.muted ? tv.unmute : tv.mute}
        data-tip={view.muted ? tv.unmuteTip(keys) : tv.muteTip(keys)} onClick={toggleMute}>
        <Icon name={view.muted ? 'micOff' : 'mic'} size={11} stroke={1.9} />
      </button>
      <button type="button" className="foot-voice-btn" data-tip={tv.pillShowTip(view.title)} onClick={() => void window.atelier.voice.show().catch(() => {})}>{tv.pillShow}</button>
      <button type="button" className="foot-voice-btn is-stop" data-tip={tv.pillStopTip} onClick={() => void window.atelier.voice.stop().catch(() => {})}>{tv.pillStop}</button>
    </div>
  );
}
