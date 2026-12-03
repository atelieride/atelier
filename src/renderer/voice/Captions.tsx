import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { tvoice as tv } from '../i18n/voice';

/**
 * What a screen reader hears of the voice's words: the text up to its last finished sentence, so the announcement
 * changes once per sentence and not with every clause that is added while the voice speaks.
 */
export function finishedSentences(text: string): string {
  const m = /^[\s\S]*[.!?…](?=\s|$)/.exec(text.trim());
  return m ? m[0] : '';
}

/**
 * One caption. A reply longer than its box keeps its end in view (the clause being spoken): the older lines go out at the
 * top, fading (`data-cut`, set while the text is taller than its box, whatever the pane's width).
 */
function Caption({ who, tone, children }: { who: string; tone: 'you' | 'claude'; children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const mark = () => { el.toggleAttribute('data-cut', el.scrollHeight > el.clientHeight + 1); };
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    return () => ro.disconnect();
  });
  return (
    <div className={`vv-cap is-${tone}`}>
      <span className="vv-who">{who}</span>
      <span ref={box} className="vv-cap-txt"><span>{children}</span></span>
    </div>
  );
}

/**
 * The last exchange only: what the person said (live while they speak, a caret at its end) and what the voice said.
 * Not a chat log: nothing is kept once voice mode ends.
 */
export function Captions({ you, claude, hearing }: { you: string; claude: string; hearing: boolean }) {
  if (!you && !claude) return null;
  return (
    <>
      <div className="vv-caps" aria-hidden="true">
        {you && <Caption who={tv.you} tone="you">{you}{hearing && <i className="vv-caret" />}</Caption>}
        {claude && <Caption who={tv.claude} tone="claude">{claude}</Caption>}
      </div>
      <div className="vv-sr" role="status" aria-live="polite">{finishedSentences(claude)}</div>
    </>
  );
}
