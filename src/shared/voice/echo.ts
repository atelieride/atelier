// What the microphone hears while the voice speaks can be the voice itself. The echo canceller leaves a trace of it
// (loud syllables, a clause's first sound), and the recognizer makes text of that trace: a lone full stop, or the
// voice's own words. Neither is the person.

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });

// Curly and modifier apostrophes, written straight: the voice's text and the recognizer's may use either for the same
// word ("c'era", "c’era").
const APOSTROPHES = /[\u2018\u2019\u02BC\uFF07]/g;
/** The words of a text, in lower case: punctuation and spaces alone have none. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const s of segmenter.segment(text.normalize('NFC').replace(APOSTROPHES, "'"))) if (s.isWordLike) out.push(s.segment.toLowerCase());
  return out;
}

// A word compared without its apostrophe: words in progress often come without it ("cera" for "c'era").
const bare = (w: string): string => w.replaceAll("'", '');

/**
 * Whether `heard` (a text, or its words) holds only words found in `said`, what the voice has just said: its echo, not
 * the person.
 */
export function onlyTheVoice(heard: string | readonly string[], said: readonly string[]): boolean {
  const words = typeof heard === 'string' ? wordsOf(heard) : heard;
  if (words.length === 0) return false;
  const voice = new Set(said.flatMap(wordsOf).map(bare));
  return words.every((w) => voice.has(bare(w)));
}
