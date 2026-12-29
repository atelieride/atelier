import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icon';
import { restorePaneFocus } from '../pane-focus';
import { placePopover } from '../popover-place';

export interface Choice<T extends string> { value: T; label: string; detail: string }

const WIDTH = 284;

/**
 * One choice among a few, each with a line that says what it does, under the button that opened it. The keyboard is in it
 * while it is open: the arrows move, Enter picks, Escape gives it back to the button. Picked with the mouse, it goes back
 * to what is in the pane.
 */
export function Choices<T extends string>({ label, opener, value, options, onPick, onClose }: { label: string; opener: HTMLElement; value: T; options: readonly Choice<T>[]; onPick: (v: T) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  useLayoutEffect(() => {
    const el = box.current!;
    const p = placePopover(opener.getBoundingClientRect(), 'below', { width: WIDTH, height: el.scrollHeight }, { width: window.innerWidth, height: window.innerHeight });
    Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, maxHeight: `${p.maxHeight}px`, visibility: 'visible' });
    el.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const close = () => closing.current();
    window.addEventListener('resize', close);
    return () => window.removeEventListener('resize', close);
  }, [opener]);
  const back = () => { onClose(); opener.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll('button')], at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) { e.preventDefault(); all.at(to % all.length)?.focus(); return; }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); back(); }
  };
  return createPortal(
    <div className="menu-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div ref={box} className="chat-choices" role="menu" aria-label={label} style={{ visibility: 'hidden' }} onKeyDown={onKey}>
        {options.map((o) => (
          <button key={o.value} type="button" role="menuitemradio" aria-checked={o.value === value} tabIndex={-1} onMouseMove={(e) => e.currentTarget.focus()} onClick={(e) => { if (e.detail === 0) back(); else { onClose(); setTimeout(restorePaneFocus, 0); } onPick(o.value); }}>
            <span aria-hidden="true">{o.value === value && <Icon name="check" size={13} stroke={2} />}</span><b>{o.label}</b><i>{o.detail}</i>
          </button>
        ))}
      </div>
    </div>, document.body);
}
