import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { overDock } from '../chat/slice';
import { cancelDictation, closeDictation, dictatingTo, micLevel, retryDictation, toggleDictation } from './controller';

const BARS = 22;
/** The live pill's widest size, as the stylesheet caps it (layout.css, .dictation-pill.is-live). */
const LIVE_CAP = 'min(560px, calc(100% - var(--ask-room) - 32px))';

/**
 * Dictation pill, bottom center of the session: live waveform, time, status, Stop/Cancel, errors. place: the cell of the
 * pane showing the session the text goes to, else the focused pane's (split view). A live dictation (Apple's
 * recognizer) says Preparing while its language loads, then shows the words being recognised after the waveform, on one
 * line, the newest in view; once the first phrase has started the slot keeps the last phrase (the firm words are already
 * in the prompt) until the next one replaces it, and keeps the widest width it had, so nothing jumps between phrases.
 */
export function DictationPill({ place }: { place?: CSSProperties }) {
  const d = useApp((s) => s.dictation);
  const bars = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(Date.now());
  const pill = useRef<HTMLDivElement>(null);
  const widest = useRef(0);

  // The waveform follows the microphone every frame without going through React: only the bar heights move.
  useEffect(() => {
    if (d.phase !== 'listening') return;
    const hist = new Array<number>(BARS).fill(0);
    let raf = 0;
    const tick = () => {
      hist.push(micLevel());
      hist.shift();
      const el = bars.current;
      if (el) hist.forEach((v, i) => { (el.children[i] as HTMLElement).style.transform = `scaleY(${0.12 + v * 0.88})`; });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const clock = setInterval(() => setNow(Date.now()), 250);
    return () => { cancelAnimationFrame(raf); clearInterval(clock); };
  }, [d.phase]);

  // The pill never narrows within a dictation: its minimum width is the widest it has been, never past the cap the
  // stylesheet gives it (the words still give way there). Layout widths: the entrance animation scales the pill.
  const live = d.phase === 'listening' && d.live;
  useLayoutEffect(() => {
    const el = pill.current;
    if (!el) return;
    if (!live) { widest.current = 0; el.style.minWidth = ''; return; }
    widest.current = Math.max(widest.current, el.offsetWidth);
    el.style.minWidth = `min(${widest.current}px, ${LIVE_CAP})`;
  }, [d.pending, live]);

  if (d.phase === 'idle') return null;
  const secs = Math.max(0, Math.floor((now - d.startedAt) / 1000));
  const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  return (
    <div ref={pill} className={`dictation-pill is-${d.phase}${live ? ' is-live' : ''}`} role="status" aria-live="polite" style={{ ...place, ...overDock(dictatingTo()) }}>
      <span className="dp-mic"><Icon name="mic" size={14} stroke={1.9} /></span>
      {d.phase === 'preparing' && (
        <>
          <span className="dp-label is-dim">{t.dictationPhase.preparing}</span>
          <button type="button" className="dp-btn" aria-label={t.dictationCancel} data-tip={t.dictationCancel} onClick={cancelDictation}><Icon name="x" size={12} stroke={2} /></button>
        </>
      )}
      {d.phase === 'listening' && (
        <>
          <span className="dp-bars" ref={bars} aria-hidden="true">{Array.from({ length: BARS }, (_, i) => <i key={i} />)}</span>
          {/* The words change many times a second: kept out of what a screen reader announces, which hears the state
              only (Listening) and not each phrase. */}
          {live && d.pending
            ? <><span className="sr-only">{t.dictationPhase.listening}</span><span className="dp-pending" aria-hidden="true"><span>{d.pending}</span></span></>
            : <span className="dp-label">{t.dictationPhase.listening}</span>}
          <span className="dp-time mono" aria-hidden="true">{time}</span>
          <button type="button" className="dp-btn is-stop" aria-label={t.dictationStop} data-tip={t.dictationStop} onClick={toggleDictation}><Icon name="stop" size={12} /></button>
          <button type="button" className="dp-btn" aria-label={t.dictationCancel} data-tip={t.dictationCancel} onClick={cancelDictation}><Icon name="x" size={12} stroke={2} /></button>
        </>
      )}
      {d.phase === 'transcribing' && <><span className="dp-spinner" aria-hidden="true" /><span className="dp-label">{t.dictationPhase.transcribing}</span></>}
      {d.phase === 'inserted' && <span className="dp-label">✓ {t.dictationPhase.inserted}</span>}
      {d.phase === 'error' && (
        <>
          <span className="dp-label">{d.message}</span>
          {d.canRetry && <button type="button" className="dp-btn is-text" onClick={retryDictation}>{t.dictationRetry}</button>}
          <button type="button" className="dp-btn" aria-label={t.dictationClose} onClick={closeDictation}><Icon name="x" size={12} stroke={2} /></button>
        </>
      )}
    </div>
  );
}
