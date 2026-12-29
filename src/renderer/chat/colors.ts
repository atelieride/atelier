// The language's colors for code in the conversation, asked of the editor's highlighter: the text is there at once, its
// colors when they come, and the same text never waits twice.
import { useEffect, useId, useState } from 'react';
import type { LanguageId } from '@shared/languages';
import { cancelHighlight, highlight } from '../editor/highlighter';
import type { TokenSpans } from '../editor/tokens';

const KEPT = 300;
const known = new Map<string, TokenSpans>();

export function useColors(text: string, lang: LanguageId | null, wanted: boolean): TokenSpans | null {
  const key = lang ? `${lang}\u0000${text}` : null;
  const job = `chat:${useId()}`;
  const [got, setGot] = useState<{ key: string; spans: TokenSpans } | null>(null);
  const here = key === null ? null : known.get(key) ?? (got?.key === key ? got.spans : null);
  useEffect(() => {
    if (!wanted || key === null || !lang || known.has(key)) return;
    let alive = true;
    void highlight(text, lang, job).then((spans) => {
      if (!spans || spans === 'dropped') return;
      known.set(key, spans);
      if (known.size > KEPT) known.delete(known.keys().next().value!);
      if (alive) setGot({ key, spans });
    });
    return () => { alive = false; cancelHighlight(job); };
  }, [key, wanted]);
  return here;
}
