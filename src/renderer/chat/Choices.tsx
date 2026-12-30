import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { Icon } from '../components/Icon';
import { restorePaneFocus } from '../pane-focus';
import { Over, usePlaced } from './Float';

export interface Choice<T extends string> { value: T; label: string; detail: string }

const WIDTH = 284;

/**
 * One choice among a few, each with a line that says what it does, under the button that opened it. The keyboard is in it
 * while it is open: the arrows move, Enter picks, Escape gives it back to the button. Picked with the mouse, it goes back
 * to what is in the pane. `value`: null where it is none of these.
 */
export function Choices<T extends string>({ label, opener, value, options, onPick, onClose }: { label: string; opener: HTMLElement; value: T | null; options: readonly Choice<T>[]; onPick: (v: T) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  usePlaced(box, opener, WIDTH, onClose);
  useLayoutEffect(() => { (box.current!.querySelector<HTMLElement>('[aria-checked="true"]') ?? box.current!.querySelector('button'))?.focus(); }, []);
  const back = () => { onClose(); opener.focus(); };
  const onKey = (e: KeyboardEvent) => {
    const all = [...box.current!.querySelectorAll('button')], at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (to !== undefined) { e.preventDefault(); all.at(to % all.length)?.focus(); return; }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); back(); }
  };
  return (
    <Over onClose={onClose}>
      <div ref={box} className="chat-choices" role="menu" aria-label={label} style={{ visibility: 'hidden' }} onKeyDown={onKey}>
        {options.map((o) => (
          <button key={o.value} type="button" role="menuitemradio" aria-checked={o.value === value} tabIndex={-1} onMouseMove={(e) => e.currentTarget.focus()} onClick={(e) => { if (e.detail === 0) back(); else { onClose(); setTimeout(restorePaneFocus, 0); } onPick(o.value); }}>
            <span aria-hidden="true">{o.value === value && <Icon name="check" size={13} stroke={2} />}</span><b>{o.label}</b><i>{o.detail}</i>
          </button>
        ))}
      </div>
    </Over>
  );
}
