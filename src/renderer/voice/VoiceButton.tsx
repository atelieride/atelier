import type { TerminalInfo } from '@shared/protocol';
import { Icon } from '../components/Icon';
import { tvoice as tv } from '../i18n/voice';
import { kbd } from '../kbd';
import { useApp } from '../store';
import { toggleVoiceFor, voiceLiveOn } from './actions';
import './voice.css';

/**
 * Voice mode's button in the session bar, right after the dictation mic. It is filled in the brand's violet (and is
 * pressed) while this session's voice is live; the session bar shows it only on a Claude session, on a Mac that offers
 * voice mode and can run it, with Settings › Voice on. Its tip names ⌘⌥V, the same toggle from the keyboard.
 */
export function VoiceButton({ term }: { term: TerminalInfo }) {
  const live = useApp((s) => voiceLiveOn(term.id, s.voice));
  return (
    <button type="button" className={`sb-btn icon sb-voice${live ? ' is-live' : ''}`} aria-pressed={live}
      aria-label={live ? tv.stop : tv.talk} data-tip={live ? tv.stopTip : tv.talkTip(term.title, kbd('⌘⌥V'))}
      onClick={() => { void toggleVoiceFor(term.id); }}>
      <Icon name="waveform" size={14} stroke={1.8} />
    </button>
  );
}
