import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Icon } from '../components/Icon';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { tvoice as tv } from '../i18n/voice';
import { useApp } from '../store';
import { focusTerminal } from '../terminal/focus';
import { MUTE_KEYS, hold, hush, stopVoice, toggleMute, voiceLiveOn } from './actions';
import { Blob } from './Blob';
import { blobState, chipOf, deviceChip } from './blob-state';
import { Captions } from './Captions';
import { DialogOptions } from './DialogOptions';
import { watchVoiceLevels } from './levels';
import { viewShown } from './shown';
import './voice.css';

/**
 * Voice mode over a session's terminal area (`place`: its grid cell in a split; the session bar stays). xterm stays
 * mounted underneath at its size and keeps running. It shows only while the voice is live on this terminal, so it comes
 * with the session when its tab moves, splits or pops out.
 *
 * Keys while it has the focus: M mutes and unmutes, Esc goes back to the terminal, and Space held while muted opens the
 * microphone for as long as it is held.
 */
export function VoiceHost({ terminalId, place }: { terminalId: string; place?: CSSProperties }) {
  const view = useApp((s) => s.voice);
  const session = useApp((s) => s.terminals.find((x) => x.id === terminalId)?.session ?? null);
  const shortcut = useApp((s) => s.settings.voiceMuteShortcut);
  const host = useRef<HTMLDivElement>(null);
  const holding = useRef(false);

  useEffect(() => watchVoiceLevels(), []);
  // The footer pill leaves while a view is on screen.
  useEffect(() => viewShown(), []);
  // The keyboard goes to the view as it comes up, so M, Space and Esc work at once.
  useLayoutEffect(() => { host.current?.focus({ preventScroll: true }); }, []);
  // Voice mode ending by itself (an error, the session closing) with the keyboard in the view: the keyboard goes back to
  // the terminal, as when the person stops it. The view moving with its session (it stays live) leaves the focus alone.
  const focused = useRef(false);
  useEffect(() => () => {
    if (focused.current && !voiceLiveOn(terminalId)) focusTerminal(terminalId);
  }, [terminalId]);

  // A held Space ends with the key, the window losing the keyboard, or the view going.
  const release = useRef(() => {});
  release.current = () => { if (holding.current) { holding.current = false; hold(false); } };
  useEffect(() => {
    const off = () => release.current();
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('blur', off); off(); };
  }, []);

  // The chip's "2m" moves on: a tick while Claude works.
  const working = view?.state === 'working';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!working) return;
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(tick);
  }, [working]);

  // The blob is a button only while the voice speaks: when it stops being one with the focus on it, the focus goes back to
  // the view, so M and Esc keep working.
  const speaking = view?.phase === 'speaking';
  useEffect(() => {
    if (speaking) return;
    const id = requestAnimationFrame(() => { if (document.activeElement === document.body) host.current?.focus({ preventScroll: true }); });
    return () => cancelAnimationFrame(id);
  }, [speaking]);

  // A dialog leaving with the keyboard on it (an option clicked, the request answered): the keyboard comes back to the
  // view at once, not when the voice next stops talking, so M, Space and Esc keep working.
  const asking = !!view?.dialog && view.terminalId === terminalId;
  useLayoutEffect(() => {
    if (asking) return;
    const active = document.activeElement;
    if (!active || active === document.body) host.current?.focus({ preventScroll: true });
  }, [asking]);

  if (!view || view.phase === 'off' || view.terminalId !== terminalId) return null;
  const state = blobState(view);
  const chip = chipOf(view.state, session, now, view.phase);
  const phone = deviceChip(view);
  const keys = MUTE_KEYS[shortcut] ?? null;
  // One line between the buttons: muted, then a microphone that can't hear over the voice (what to do; why in its tip,
  // said aloud as the conversation starts), then the first-run hint.
  const note = !view.muted && view.halfDuplex;
  // While voice mode starts nothing invites the person to talk: the chip says it is getting ready.
  const hint = view.phase === 'starting' || view.paused ? '' : view.muted ? tv.mutedHint : note ? tv.halfDuplex : view.firstRun ? tv.hint : '';

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stopVoice(); return; }
    if (e.key === 'm' || e.key === 'M') {
      if (e.repeat) return;
      e.preventDefault();
      e.stopPropagation();
      toggleMute();
      return;
    }
    if (e.key === ' ' || e.code === 'Space') {
      // On a focused button Space is its own, unless the microphone is closed: then it is "talk".
      if (!view.muted && (e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      e.stopPropagation();
      if (view.muted && !e.repeat && !holding.current) { holding.current = true; hold(true); }
    }
  };
  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key === ' ' || e.code === 'Space') && holding.current) { e.preventDefault(); release.current(); }
  };

  return (
    <div ref={host} className={`voice-host${view.dialog ? ' has-need' : ''}`} style={place} tabIndex={-1} role="region" onFocus={() => { focused.current = true; }} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focused.current = false; }} aria-label={tv.region} data-voice-state={state}
      onKeyDown={onKeyDown} onKeyUp={onKeyUp}>
      {/* A render error stays in the view's place: the terminal under it keeps working. */}
      <ErrorBoundary id="voice" panel={tv.crash} frame="voice-crash">
        <div className="vv-stage">
          <Blob state={state} tip={view.phase === 'speaking' ? tv.blobTip : undefined} label={tv.blobLabel} onPress={view.phase === 'speaking' ? hush : undefined} noLevels={!!view.device} />
          <span className="vv-chips">
            <span className={`vv-chip is-${chip.tone}`}><i className="vv-dot" aria-hidden="true" />{chip.text}</span>
            {phone && view.device && (
              <span className={`vv-chip vv-device${phone.paused ? ' is-paused' : ''}`} data-tip={phone.paused ? tv.reconnectingTip(view.device.name) : tv.deviceTip(view.device.name)}>
                <Icon name="phone" size={11} stroke={1.9} />{phone.text}
              </span>
            )}
          </span>
        </div>
        <Captions you={view.you} claude={view.claude} saying={view.saying} hearing={view.phase === 'hearing'} fellBack={!!view.fellBack} />
        {view.dialog && <DialogOptions dialog={view.dialog} />}
        <div className="vv-ctl">
          <button type="button" className={`vv-btn vv-mute${view.muted ? ' is-muted' : ''}`} aria-pressed={view.muted}
            data-tip={view.muted ? tv.unmuteTip(keys) : tv.muteTip(keys)} onClick={toggleMute}>
            <Icon name={view.muted ? 'micOff' : 'mic'} size={13} stroke={1.8} />
            <span className="vv-btn-label">{view.muted ? tv.unmute : tv.mute}</span>
            <kbd>{keys ?? 'M'}</kbd>
          </button>
          {hint && <span className={`vv-hint${note ? ' is-note' : ''}`} data-tip={note ? tv.halfDuplexTip : undefined}>{hint}</span>}
          <button type="button" className="vv-btn vv-show" data-tip={tv.showTerminalTip} onClick={stopVoice}>
            <Icon name="terminal" size={13} stroke={1.8} />
            <span className="vv-btn-label">{tv.showTerminal}</span>
            <kbd>Esc</kbd>
          </button>
        </div>
      </ErrorBoundary>
    </div>
  );
}
