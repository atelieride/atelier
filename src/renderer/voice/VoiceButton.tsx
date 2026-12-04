import type { TerminalInfo } from '@shared/protocol';
import { Icon } from '../components/Icon';
import { tvoice as tv } from '../i18n/voice';
import { kbd } from '../kbd';
import { useApp } from '../store';
import { toggleVoiceFor, voiceLiveOn } from './actions';
import './voice.css';

/**
 * Voice mode's button in the session bar, right after the dictation mic. It is filled in the brand's violet (and is
 * pressed) while this session's voice is live here (on a paired phone it is filled, and a press brings the voice here); the session bar shows it only on a Claude session, on a Mac that offers
 * voice mode and can run it, with Settings › Voice on. Its tip names ⌘⌥V, the same toggle from the keyboard.
 */
export function VoiceButton({ term }: { term: TerminalInfo }) {
  const live = useApp((s) => voiceLiveOn(term.id, s.voice));
  // On a paired phone the voice is this session's still, but a press brings it here.
  const phone = useApp((s) => (live ? s.voice?.device?.name ?? null : null));
  const here = live && phone === null;
  return (
    <button type="button" className={`sb-btn icon sb-voice${live ? ' is-live' : ''}`} aria-pressed={here}
      aria-label={here ? tv.stop : phone ? tv.talkHere : tv.talk} data-tip={here ? tv.stopTip : phone ? tv.talkHereTip(phone) : tv.talkTip(term.title, kbd('⌘⌥V'))}
      onClick={() => { void toggleVoiceFor(term.id); }}>
      <Icon name="waveform" size={14} stroke={1.8} />
    </button>
  );
}
