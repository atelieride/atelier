// What the microphone hears while the voice speaks can be the voice itself. The echo canceller leaves a trace of it
// (loud syllables, a clause's first sound), and the recognizer makes text of that trace: a lone full stop, or the
// voice's own words. Neither is the person.

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

/** The words of a text, in lower case: punctuation and spaces alone have none. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const s of segmenter.segment(text.normalize('NFC'))) if (s.isWordLike) out.push(s.segment.toLowerCase());
  return out;
}

/** Whether `heard` holds only words found in `said`, what the voice has just said: its echo, not the person. */
export function onlyTheVoice(heard: string, said: readonly string[]): boolean {
  const words = wordsOf(heard);
  if (words.length === 0) return false;
  const voice = new Set(said.flatMap(wordsOf));
  return words.every((w) => voice.has(w));
}
