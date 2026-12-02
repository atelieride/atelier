// Project vocabulary for dictation: Whisper's initial prompt and the polish context, so the project's names (files,
// folders, branches, sessions, symbols) come out spelled right. whisper.cpp keeps only the last ~223 tokens of the
// prompt: the most relevant terms go last, and past the limit the least relevant are dropped. The same terms are also
// sent to the speech helper as contextual words, for a recognizer that reads them.

const IDENT = /^[A-Za-z_][A-Za-z0-9_]{3,}$/;
const ALWAYS = ['Claude', 'CLAUDE.md', 'Atelier'];
/** The speech helper refuses a word longer than this (UTF-16 units, as JavaScript counts them). */
const HELPER_WORD_MAX = 100;

export interface VocabularyInput { project: string | null; branch: string | null; sessions: string[]; files: string[]; identifiers: string[] }

/** The terms, the most relevant first, without duplicates. */
function terms(o: VocabularyInput): string[] {
  const words: string[] = [];
  const seen = new Set<string>();
  const add = (w: string | null | undefined) => {
    const t = (w ?? '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    words.push(t);
  };
  // Always present and the very last ones: dictated "Claude" came out as "cloud" without them.
  for (const w of ALWAYS) add(w);
  add(o.project);
  if (o.branch && o.branch !== 'HEAD') add(o.branch);
  for (const s of o.sessions) add(s);
  for (const f of o.files) {
    const parts = f.split('/').filter(Boolean);
    add(parts.at(-1));
    for (const dir of parts.slice(0, -1)) add(dir);
  }
  for (const id of o.identifiers) if (IDENT.test(id)) add(id);
  return words;
}

export function buildVocabulary(o: VocabularyInput, max = 600): string {
  // From the most relevant: kept while they fit, then written in reverse (the most relevant last).
  const kept: string[] = [];
  let len = 0;
  for (const w of terms(o)) {
    const add = (kept.length ? 2 : 0) + w.length;
    if (len + add > max) break;
    kept.push(w);
    len += add;
  }
  return kept.reverse().join(', ');
}

/** The same terms in the same order, as a list of at most `max` words the speech helper takes. */
export function vocabularyWords(o: VocabularyInput, max = 100): string[] {
  return terms(o).filter((w) => w.length <= HELPER_WORD_MAX).slice(0, max).reverse();
}
