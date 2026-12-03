import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DialogKey, VoiceDialog } from '@shared/voice/route';
import { Icon } from '../components/Icon';
import { tvoice as tv } from '../i18n/voice';
import { choose } from './actions';

/** How long a newly drawn dialog's options stay unclickable: a click aimed at the one before never lands on them. */
const SETTLE_MS = 350;

type Option = VoiceDialog['options'][number];

/**
 * How an option shows. `click`: a button that answers it. `say`: an option that needs words (the plan's "Tell Claude what
 * to change", a question's "Type something"), said rather than clicked. `screen`: a menu or a choice of several, answered
 * on the screen. Only a permission's plain "Yes" is drawn as the primary one: a plan's first option is "Yes, and use
 * auto mode", not one to push.
 */
export function optionLook(dialog: VoiceDialog, o: Option): { kind: 'click' | 'say' | 'screen'; primary: boolean } {
  if (dialog.wait === 'menu' || dialog.several) return { kind: 'screen', primary: false };
  if (o.field) return { kind: 'say', primary: false };
  return { kind: 'click', primary: dialog.wait === 'permission' && /^yes$/i.test(o.label.trim()) };
}

/**
 * The open permission or question as read from the screen: its title (whole, wrapped, a scroll away past four lines),
 * its question under it (always in view) and its options. A click is the same as saying the option, for this dialog only
 * (its key goes with it). When another dialog takes this one's place, it pops in afresh, its options wait a moment
 * (shown as they will be, marked unavailable, a click on them ignored), and the keyboard stays with the view: a focus
 * that was on the dialog before moves to the new one.
 */
export function DialogOptions({ dialog }: { dialog: VoiceDialog & { key: DialogKey } }) {
  const onScreen = dialog.wait === 'menu' || dialog.several;
  const whole = dialog.question === undefined ? dialog.title : `${dialog.title}\n${dialog.question}`;
  const id = `${dialog.key.ask ?? ''}/${dialog.key.page}`;
  // The dialog whose options have been on screen long enough to be clicked.
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setReady(id), SETTLE_MS);
    return () => clearTimeout(t);
  }, [id]);
  const settling = ready !== id;

  // Read while the dialog before is still in the page: whether the keyboard was on it.
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(id);
  const carry = useRef(false);
  if (shown.current !== id) {
    carry.current = !!box.current && box.current.contains(document.activeElement);
    shown.current = id;
  }
  useLayoutEffect(() => {
    if (carry.current) { carry.current = false; box.current?.focus({ preventScroll: true }); }
  }, [id]);

  // A title taller than its four lines is marked while more of it lies below what shows: its last line shown fades, so
  // it never reads on into the question under it.
  const title = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = title.current;
    if (!el) return;
    const mark = () => { el.toggleAttribute('data-more', el.scrollHeight - el.scrollTop - el.clientHeight > 1); };
    mark();
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    el.addEventListener('scroll', mark, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', mark); };
  });

  return (
    <div key={id} ref={box} className="vv-need" role="group" aria-label={whole} tabIndex={-1}>
      <div className="vv-need-head">
        <Icon name="warning" size={14} stroke={1.8} />
        <div className="vv-need-text mono">
          <span ref={title} className="vv-need-title">{dialog.title}</span>
          {dialog.question !== undefined && <span className="vv-need-ask">{dialog.question}</span>}
        </div>
        {onScreen && <span className="vv-need-note">{tv.onScreen}</span>}
      </div>
      <div className="vv-opts">
        {dialog.options.map((o) => {
          const look = optionLook(dialog, o);
          if (look.kind !== 'click') {
            return (
              <span key={o.n} className={`vv-opt is-${look.kind}`} data-tip={o.label}>
                <span className="vv-opt-n mono">{o.n}</span>
                <span className="vv-opt-label">{o.label}</span>
                {look.kind === 'say' && <span className="vv-opt-say">{tv.sayIt}</span>}
              </span>
            );
          }
          return (
            <button
              key={o.n} type="button" className={`vv-opt${look.primary ? ' is-primary' : ''}${settling ? ' is-settling' : ''}`}
              aria-disabled={settling || undefined} data-tip={o.label} onClick={() => { if (!settling) choose(o.n, dialog.key); }}
            >
              <span className="vv-opt-n mono">{o.n}</span>
              <span className="vv-opt-label">{o.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
