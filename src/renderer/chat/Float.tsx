import { useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { restorePaneFocus } from '../pane-focus';
import { placePopover } from '../popover-place';

/** Keeps `box` by `opener`, whatever comes to be in it; closed when the window is resized. */
export function usePlaced(box: RefObject<HTMLElement | null>, opener: HTMLElement, width: number, onClose: () => void): void {
  const closing = useRef(onClose);
  closing.current = onClose;
  useLayoutEffect(() => {
    const el = box.current!, inner = el.firstElementChild;
    const place = () => {
      const its = opener.getBoundingClientRect(), p = placePopover(its, 'below', { width, height: el.scrollHeight + el.offsetHeight - el.clientHeight }, { width: window.innerWidth, height: window.innerHeight });
      Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, maxHeight: `${p.maxHeight}px`, visibility: 'visible', transformOrigin: p.top < its.top ? 'bottom left' : 'top left' });
    };
    place();
    const sizes = new ResizeObserver(place), close = () => closing.current();
    if (inner) sizes.observe(inner);
    window.addEventListener('resize', close);
    return () => { sizes.disconnect(); window.removeEventListener('resize', close); };
  }, [box, opener, width]);
}

/** What a surface lies in: a click outside it closes it. */
export const Over = ({ onClose, children }: { onClose: () => void; children: ReactNode }) => createPortal(
  <div className="menu-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) { onClose(); setTimeout(restorePaneFocus, 0); } }} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>{children}</div>, document.body);

/** A few words over the page, by the button that opened them. Escape gives the keyboard back to it. */
export function Float({ label, opener, width, onClose, children }: { label: string; opener: HTMLElement; width: number; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  usePlaced(box, opener, width, onClose);
  useLayoutEffect(() => { box.current!.focus({ preventScroll: true }); }, []);
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); opener.focus(); } };
  return (
    <Over onClose={onClose}>
      <div ref={box} className="chat-float" role="dialog" aria-label={label} tabIndex={-1} style={{ visibility: 'hidden' }} onKeyDown={onKey}><div>{children}</div></div>
    </Over>
  );
}
