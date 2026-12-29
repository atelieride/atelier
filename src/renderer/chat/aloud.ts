// What VoiceOver reads by itself: a finished part of Claude's text at a time, and what the session came to. It is written
// in a place of its own that nobody sees: the conversation changes at every letter.
import { useCallback, useRef, type RefObject } from 'react';

const KEPT = 12;

export type Aloud = (words: string) => void;

export function useAloud(): [RefObject<HTMLDivElement | null>, Aloud] {
  const region = useRef<HTMLDivElement>(null);
  const aloud = useCallback((words: string) => {
    const el = region.current;
    if (!el || !words) return;
    const p = document.createElement('p');
    p.textContent = words;
    el.append(p);
    while (el.childElementCount > KEPT) el.firstElementChild!.remove();
  }, []);
  return [region, aloud];
}
