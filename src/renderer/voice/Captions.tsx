import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { VoiceView } from '@shared/api';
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
 * The person's caption. Words longer than its box keep their end in view (the words being said): the older lines go out
 * at the top, fading (`data-cut`, set while the text is taller than its box, whatever the pane's width).
 */
function YourWords({ children }: { children: ReactNode }) {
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
    <div className="vv-cap is-you">
      <span className="vv-who" aria-hidden="true">{tv.you}</span>
      <span ref={box} className="vv-cap-txt" aria-hidden="true"><span>{children}</span></span>
    </div>
  );
}

/** Whether all of `part` shows inside `box`. */
function inView(box: HTMLElement, part: HTMLElement): boolean {
  const b = box.getBoundingClientRect();
  const r = part.getBoundingClientRect();
  return r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
}

/** A scroll the person made a moment ago (wheel, touch, the scroll bar) tells where they want to be; the caption's own don't. */
const BY_HAND_MS = 1000;

/**
 * The voice's caption: the whole reply, from its start. While the voice reads it out, the clause it is saying is marked,
 * what it said is a little quieter and what is still to come dimmer. A reply taller than its box scrolls, and follows
 * the clause being said; once the person scrolls the clause out of view the caption stays where they put it, until they
 * bring the clause back into view or a new caption starts. Its edges fade where there is more text beyond them.
 */
function Reply({ text, saying, after }: { text: string; saying?: VoiceView['saying']; after?: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  const now = useRef<HTMLSpanElement>(null);
  const follow = useRef(true);
  const byHand = useRef(0);
  const shown = useRef('');
  const edges = () => {
    const el = box.current;
    if (!el) return;
    el.toggleAttribute('data-above', el.scrollTop > 1);
    el.toggleAttribute('data-below', el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(edges);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // A new caption (not the same one grown or cut to what was heard) starts at its top, followed.
  useLayoutEffect(() => {
    const el = box.current;
    const before = shown.current;
    shown.current = text;
    if (el && !text.startsWith(before) && !before.startsWith(text)) { el.scrollTop = 0; follow.current = true; }
    edges();
  }, [text]);
  const from = saying?.from ?? -1;
  const to = saying?.to ?? -1;
  useLayoutEffect(() => {
    const el = box.current;
    const part = now.current;
    if (!el || !part || !follow.current || inView(el, part)) return;
    // One line of what was said stays above the clause, when there is room for it.
    const line = parseFloat(getComputedStyle(el).lineHeight) || 0;
    const b = el.getBoundingClientRect();
    const r = part.getBoundingClientRect();
    const lead = r.height + line <= b.height ? line : 0;
    const smooth = document.documentElement.dataset.motion !== 'reduced';
    el.scrollTo({ top: el.scrollTop + r.top - b.top - lead, behavior: smooth ? 'smooth' : 'auto' });
  }, [from, to]);
  const onScroll = () => {
    edges();
    const el = box.current;
    const part = now.current;
    if (el && part && performance.now() - byHand.current < BY_HAND_MS) follow.current = inView(el, part);
  };
  const touched = () => { byHand.current = performance.now(); };
  const marked = saying && saying.from <= saying.to && saying.to <= text.length;
  return (
    <div className="vv-cap is-claude">
      <span className="vv-who" aria-hidden="true">{tv.claude}</span>
      <span ref={box} className="vv-cap-txt" aria-hidden="true" onScroll={onScroll} onWheel={touched} onTouchMove={touched} onPointerDown={touched}>
        {marked
          ? <span className="vv-reading">
              <span className="vv-said">{text.slice(0, saying.from)}</span>
              {/* Keyed by where it starts: each clause eases in as it begins. */}
              <span key={saying.from} ref={now} className="vv-now">{text.slice(saying.from, saying.to)}</span>
              <span className="vv-next">{text.slice(saying.to)}</span>
            </span>
          : <span>{text}</span>}
      </span>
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
export function Captions({ you, claude, saying, hearing, fellBack = false }: { you: string; claude: string; saying?: VoiceView['saying']; hearing: boolean; fellBack?: boolean }) {
  const link = fellBack && claude
    ? <button type="button" className="voice-link vv-cap-link" data-tip={tv.voiceSettingsTip} onClick={() => useApp.getState().setSettingsOpen('voice')}>{tv.voiceSettings}</button>
    : undefined;
  // The screen reader hears what the voice has said so far, not the sentences still to come.
  const heard = saying ? claude.slice(0, saying.to) : claude;
  return (
    <>
      {(you || claude) && (
        <div className="vv-caps">
          {you && <YourWords>{you}{hearing && <i className="vv-caret" />}</YourWords>}
          {claude && <Reply text={claude} saying={saying} after={link} />}
        </div>
      )}
      <div className="vv-sr" role="status" aria-live="polite">{finishedSentences(heard)}</div>
    </>
  );
}
