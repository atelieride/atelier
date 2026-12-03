// Voice mode in the store: the one view every window shows (main keeps the conversation; this is only what it last said).
// Null while nothing is live. A few bytes in the first bundle: all of the view loads on demand.
import type { VoiceView } from '@shared/api';
import type { AppState } from '../store';

export interface VoiceSlice {
  voice: VoiceView | null;
  /** This Mac and this app can run voice mode (macOS 26, the speech helper): its menu items, palette entries and button need it. */
  voiceAble: boolean;
  setVoice(v: VoiceView): void;
  setVoiceAble(able: boolean): void;
}

export function createVoiceSlice(set: (p: Partial<AppState>) => void): VoiceSlice {
  // A view of a voice that is off is nothing to keep.
  return { voice: null, voiceAble: false, setVoice: (v) => set({ voice: v.phase === 'off' ? null : v }), setVoiceAble: (voiceAble) => set({ voiceAble }) };
}
