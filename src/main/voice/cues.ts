// The voice mode's cues: short tones for the microphone opening and closing and for mute and unmute. They are made here
// and played through the helper like the voice itself, so its echo cancellation knows them and the microphone never
// hears them as the person.

export type CueKind = 'start' | 'stop' | 'mute' | 'unmute';
export const CUE_RATE = 24000;

/** Notes in hertz, one per segment of the cue. */
const NOTES: Record<CueKind, number[]> = {
  start: [659.25, 880],
  stop: [880, 587.33],
  mute: [440],
  unmute: [659.25]
};
const NOTE_MS = 80;
const PEAK = 9000;
/** Each note fades in and out over this many samples, so none starts or ends with a click. */
const FADE = Math.round(CUE_RATE * 0.012);

/** The cue as 16-bit signed little-endian mono PCM at `CUE_RATE`. */
export function cue(kind: CueKind): Uint8Array {
  const per = Math.round((CUE_RATE * NOTE_MS) / 1000);
  const notes = NOTES[kind];
  const out = new Int16Array(per * notes.length);
  notes.forEach((hz, n) => {
    for (let i = 0; i < per; i++) {
      const edge = Math.min(1, i / FADE, (per - 1 - i) / FADE);
      out[n * per + i] = Math.round(Math.sin((2 * Math.PI * hz * i) / CUE_RATE) * PEAK * edge);
    }
  });
  return new Uint8Array(out.buffer);
}
