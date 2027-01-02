// Words of the page marked for a moment, for the eye to find them; nothing is added to what is drawn.
import { reducedMotion } from '../../motion';

/** By this name the styles color them: one place in the window at a time. */
const NAME = 'chat-there';
let now: AbortController | null = null;

/** `words`: where they are, asked again as the page is drawn anew. `view`: what the page is in, that fades them. Gives back: they aren't marked any more. */
export function glow(view: HTMLElement, words: () => readonly StaticRange[], ms: number): () => void {
  now?.abort();
  const mine = now = new AbortController(), mark = new Highlight();
  const draw = () => { mark.clear(); for (const r of words()) mark.add(r); };
  CSS.highlights.set(NAME, mark);
  draw();
  const changes = new MutationObserver(draw);
  changes.observe(view, { childList: true, characterData: true, subtree: true });
  const fading = view.animate({ '--chat-there': reducedMotion() ? [1, 1] : [1, 1, 0] }, { duration: ms });
  const timer = setTimeout(() => mine.abort(), ms);
  mine.signal.addEventListener('abort', () => {
    clearTimeout(timer);
    changes.disconnect();
    fading.cancel();
    if (CSS.highlights.get(NAME) === mark) CSS.highlights.delete(NAME);
  });
  return () => mine.abort();
}
