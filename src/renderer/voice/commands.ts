// Voice mode's palette entries: talk to the selected Claude session, and stop or mute while a conversation is live. Loaded
// by the palette once voice mode can run (none of it is in the first bundle).
import type { VoiceView } from '@shared/api';
import type { IconName } from '../components/Icon';
import { tvoice as tv } from '../i18n/voice';
import { stopVoice, talkSelected, toggleMute } from './actions';

export interface VoiceItem { key: string; kind: 'command'; label: string; hint: string; icon: IconName; run: () => void }

/**
 * `selected`: the palette's selected terminal; `live`: the conversation, if one is on; `keys`: how ⌘⌥V is written here.
 * Talk is left out while the conversation is on the selected session: there it would stop it, which Stop already says.
 */
export function voiceItems(selected: { id: string; title: string; session: unknown } | null, live: VoiceView | null, keys: string): VoiceItem[] {
  const c = (key: string, label: string, hint: string, icon: IconName, run: () => void): VoiceItem => ({ key, kind: 'command', label, hint, icon, run });
  const talk = selected?.session && live?.terminalId !== selected.id;
  return [
    ...(talk ? [c('voice-talk', tv.paletteTalk, `${selected.title}  ${keys}`, 'waveform', talkSelected)] : []),
    ...(live ? [
      c('voice-stop', tv.paletteStop, live.title, 'waveform', stopVoice),
      c('voice-mute', live.muted ? tv.paletteUnmute : tv.paletteMute, live.title, live.muted ? 'mic' : 'micOff', toggleMute)
    ] : [])
  ];
}
