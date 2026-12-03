import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { tvoice as tv } from '../i18n/voice';
import { useApp } from '../store';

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
function Caption({ who, tone, children, after }: { who: string; tone: 'you' | 'claude'; children: ReactNode; after?: ReactNode }) {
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
      <span className="vv-who" aria-hidden="true">{who}</span>
      <span ref={box} className="vv-cap-txt" aria-hidden="true"><span>{children}</span></span>
      {after}
    </div>
  );
}

/**
 * The last exchange only: what the person said (live while they speak, a caret at its end) and what the voice said.
 * Not a chat log: nothing is kept once voice mode ends. When the Mac's voice took over from ElevenLabs, the voice's
 * caption links to Settings › Voice. The screen reader's status region is there from the start, empty, so its first
 * sentence is announced as a change.
 */
export function Captions({ you, claude, hearing, fellBack = false }: { you: string; claude: string; hearing: boolean; fellBack?: boolean }) {
  const link = fellBack && claude
    ? <button type="button" className="voice-link vv-cap-link" data-tip={tv.voiceSettingsTip} onClick={() => useApp.getState().setSettingsOpen('voice')}>{tv.voiceSettings}</button>
    : undefined;
  return (
    <>
      {(you || claude) && (
        <div className="vv-caps">
          {you && <Caption who={tv.you} tone="you">{you}{hearing && <i className="vv-caret" />}</Caption>}
          {claude && <Caption who={tv.claude} tone="claude" after={link}>{claude}</Caption>}
        </div>
      )}
      <div className="vv-sr" role="status" aria-live="polite">{finishedSentences(claude)}</div>
    </>
  );
}
