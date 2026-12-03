// The levels of the microphone and of the voice playing, as main sends them (up to 15 a second). A module getter read
// every frame by the blob, like the dictation pill's micLevel: a store update per level would re-render the view 15 times
// a second for nothing. One subscription serves every view that watches, and it ends with the last one.
import type { VoiceLevel } from '@shared/api';

const current: VoiceLevel = { you: 0, voice: 0 };
let watchers = 0;
let off: (() => void) | null = null;

/** The latest levels (0…1). The same object each time: read it, don't keep it. */
export const voiceLevels = (): Readonly<VoiceLevel> => current;

/** Starts listening to the levels; the returned function stops, and the levels fall back to silence with the last one. */
export function watchVoiceLevels(): () => void {
  if (watchers++ === 0) off = window.atelier.on.voiceLevel((l) => { current.you = l.you; current.voice = l.voice; });
  let done = false;
  return () => {
    if (done) return;
    done = true;
    if (--watchers > 0) return;
    off?.();
    off = null;
    current.you = 0;
    current.voice = 0;
  };
}
