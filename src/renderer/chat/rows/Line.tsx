import { useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { copyText } from '../../clipboard';
import { tchat as tc } from '../../i18n/chat';
import type { MenuItem } from '../../menu-model';
import { reducedMotion } from '../../motion';
import { useApp } from '../../store';
import { taken, type Copied } from '../clean';
import { useWhere } from '../context';
import { toReveal } from '../follow';
import { Glyph, type GlyphName } from '../glyphs';
import { useOpen } from '../opened';

/** Text selected inside the element: a right-click there is about it. */
const selected = (el: Element): Copied | null => (el.contains(window.getSelection()?.anchorNode ?? null) ? taken() : null);

/** Right-click, or Shift+F10 with the keyboard on it: Copy of what is selected first, then the element's own items. */
export const menuOn = (items: () => MenuItem[]) => (e: MouseEvent<HTMLElement>): void => {
  const words = selected(e.currentTarget), own = items();
  if (!words && own.length === 0) return;
  e.preventDefault();
  e.stopPropagation();
  useApp.getState().openMenu(e, [...(words ? [copyItem('selection', tc.menu.copy, words.text, words.html)] : []), ...(words && own.length > 0 ? ['sep' as const] : []), ...own]);
};
export const copyItem = (id: string, label: string, text: string, html?: string): MenuItem => ({ id: `chat-copy-${id}`, label, icon: 'copy', run: () => void copyText(text, html) });

export interface LineProps {
  /** Its name, for what the person opened and for the place the page keeps. */
  id: string;
  glyph?: GlyphName;
  children: ReactNode;
  /** At the right: how it went, how long it took. */
  meta?: ReactNode;
  tone?: 'plain' | 'good' | 'warns' | 'bad';
  /** Words to be read whole, on as many lines as they take. */
  wraps?: boolean;
  tip?: string | null;
  /** Of a failure, what to read first: under the line while it is closed. */
  first?: string | null;
  /** The row it is a line of, for a search to find those words by. */
  of?: string;
  /** Always there, under the line. */
  under?: ReactNode;
  /** It starts open. */
  open?: boolean;
  /** What opens under it; without one, `act` is what a click does. */
  body?: (() => ReactNode) | null;
  act?: (() => void) | null;
  menu?: () => MenuItem[];
}

const TIP = 600;

/** One quiet line of the conversation. It opens on a click, on Enter, and stays as the person leaves it. */
export function Line({ id, glyph, children, meta, tone = 'plain', wraps, tip, first, of, under, open: starts = false, body, act, menu }: LineProps) {
  const { hold } = useWhere();
  const [open, setOpen] = useOpen(id, starts);
  const box = useRef<HTMLDivElement>(null), byHand = useRef(false);
  const shown = !!body && open;
  useLayoutEffect(() => {
    if (!byHand.current) return;
    byHand.current = false;
    const el = box.current, page = el?.closest('.chat-scroll');
    if (!shown || !el || !page) return;
    const by = toReveal(el.firstElementChild!.getBoundingClientRect(), el.getBoundingClientRect().bottom, page.getBoundingClientRect());
    if (by > 0) page.scrollBy({ top: by, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [shown]);
  const inside = (
    <>
      <span className="chat-cv" aria-hidden="true">{body && <Icon name="chevron" size={11} stroke={2} />}</span>
      {glyph && <Glyph name={glyph} />}
      <span className="chat-t">{children}</span>
      {meta && <span className="chat-m mono">{meta}</span>}
    </>
  );
  const about = { className: `chat-l${wraps ? ' is-wrap' : ''}`, 'data-tip': shown ? undefined : tip?.slice(0, TIP) || undefined };
  return (
    <div ref={box} className={`chat-line is-${tone}${shown ? ' is-open' : ''}`} data-line={id} onContextMenu={menu && menuOn(menu)}>
      {body || act
        ? <button type="button" {...about} aria-expanded={body ? open : undefined} onClick={() => { if (!body) { act!(); return; } hold(); byHand.current = true; setOpen(!open); }}>{inside}</button>
        : <div {...about}>{inside}</div>}
      {under}
      {first && !shown && <div className="chat-first mono" data-part={of && `${of}|first`}>{first}</div>}
      {shown && <div className="chat-in">{body()}</div>}
    </div>
  );
}
