// The frame of a request's card, over the field: what is asked, by whom, and how many wait. It takes a key only with the
// keyboard on it, which it never takes by itself; and nothing at all for a moment after it comes, or says something else.
import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref, type RefObject } from 'react';
import { isImeComposing } from '@shared/keys';
import { tchat as tc } from '../../i18n/chat';
import { useApp } from '../../store';
import { useWhere } from '../context';
import { Glyph, type GlyphName } from '../glyphs';
import { Bits } from './Box';
import { DEAF_MS, Hearing, Keys, type Ending } from './hearing';

/** What is under the pointer is another button by then. */
const FAR = 8;

/** What the parts of a card know of it. `began`: when a press did, where the card itself doesn't see that. */
interface Listens { deaf: boolean; hears: (e: Ending, began?: number) => boolean }
export const Hears = createContext<Listens>({ deaf: false, hears: () => true });

/** What is there hears a press only once it was seen for a moment: from the beginning when it says something else, or was under the terminal. */
function useHearing(of: unknown): [root: RefObject<HTMLDivElement | null>, Hearing, Listens] {
  const root = useRef<HTMLDivElement>(null), [ear] = useState(() => new Hearing()), [heard, setHeard] = useState<unknown>(null);
  const { terminalId } = useWhere(), covered = useApp((s) => s.chatPeeks.includes(terminalId)), deaf = heard !== of;
  useLayoutEffect(() => {
    ear.changes();
    if (covered) { setHeard(null); return; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A window nobody can see draws no frame.
    const frame = requestAnimationFrame((at) => { ear.seen(at); timer = setTimeout(() => setHeard(of), DEAF_MS); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [ear, of, covered]);
  useEffect(() => {
    const el = root.current!, box = el.closest('.chat-cards')!;
    // Its sides are what its lines go by, and those of its buttons; the last number is where the ones that stay in sight are.
    const place = (): number[] => { const { left, right, bottom } = el.getBoundingClientRect(); return [left, right, bottom, Math.min(bottom, box.getBoundingClientRect().bottom)]; };
    let was = place();
    const sizes = new ResizeObserver(() => {
      const is = place();
      if (is.some((at, i) => Math.abs(at - was[i]!) > FAR)) ear.moves(performance.now());
      was = is;
    });
    for (const around of [box, el.closest('.chat-dock')!, el.closest('.chat-host')!]) sizes.observe(around);
    return () => sizes.disconnect();
  }, [ear]);
  return [root, ear, { deaf, hears: (e, began) => !deaf && ear.takes(e, began) }];
}

/** A button of a card. `keys`: the figure that presses it. `off`: it does nothing now. `pressed`: it is on until it is pressed again. */
export function Press({ ref, kind = 'plain', keys, tip, label, off = false, pressed, onPress, children }: { ref?: Ref<HTMLButtonElement>; kind?: 'go' | 'plain' | 'quiet'; keys?: string; tip?: string; label?: string; off?: boolean; pressed?: boolean; onPress: () => void; children: ReactNode }) {
  const { deaf, hears } = useContext(Hears);
  const press = (e: MouseEvent): void => { if (!off && hears(e)) onPress(); };
  return <button ref={ref} type="button" className={`chat-press is-${kind}`} aria-label={label} aria-pressed={pressed} aria-disabled={off || deaf} data-tip={tip} data-kbd={keys} onClick={press}>{children}</button>;
}

export interface CardProps {
  /** What it is about: another one is another request, or the same with something else in it. */
  of: unknown;
  /** 'over': it isn't asked any more. */
  tone: 'permission' | 'question' | 'limit' | 'over';
  glyph: GlyphName;
  title: string;
  /** Who asks, when it isn't Claude itself. */
  who?: string | null;
  /** Its place among those that are open, and how many they are. */
  which?: readonly [number, number] | null;
  hint?: string | null;
  /** The keys it takes, in words: only read out where something else is said in their place. */
  keys?: string | null;
  /** At the end of its first line. */
  end?: ReactNode;
  /** A digit was pressed, for the choice of that number. */
  pick?: (digit: number) => void;
  /** The keyboard goes back to the field. */
  leave: () => void;
  children: ReactNode;
}

export function Card({ of, tone, glyph, title, who = null, which = null, hint = null, keys = null, end, pick, leave, children }: CardProps) {
  const [root, ear, listens] = useHearing(of), [held] = useState(() => new Keys()), id = useId();
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.defaultPrevented || isImeComposing(e.nativeEvent)) return;
    const at = e.target as HTMLElement, its = (): void => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === 'Escape') { its(); if (!e.repeat) leave(); return; }
    if (at.matches('textarea') || e.metaKey || e.ctrlKey || e.altKey) return;
    const does = /^\d$/.test(e.key) || (e.key === 'Enter' && at.matches('button'));
    if (does) { its(); held.down(e); }
    if (!e.repeat && (does || e.key === ' ')) ear.begins(e.timeStamp);
  };
  const onKeyUp = (e: KeyboardEvent<HTMLElement>): void => {
    const key = held.up(e);
    if (key === null) return;
    e.stopPropagation();
    // An Enter on what has a figure is that figure.
    const at = e.target as HTMLElement, digit = key === 'Enter' ? at.dataset['digit'] : key;
    if (digit === undefined) at.click(); else if (listens.hears(e)) pick?.(Number(digit));
  };
  const onBlur = (e: FocusEvent<HTMLElement>): void => { if (!e.currentTarget.contains(e.relatedTarget)) held.gone(); };
  return (
    <div ref={root} className={`chat-card is-${tone}`} role="group" tabIndex={0} aria-labelledby={`${id}t ${id}w`} aria-describedby={[hint !== null && `${id}h`, keys !== null && `${id}k`].filter(Boolean).join(' ') || undefined} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={onBlur} onPointerDownCapture={(e) => ear.begins(e.timeStamp)}>
      <Hears value={listens}>
        <header>
          <Glyph name={glyph} size={17} />
          <div>
            <h3 id={`${id}t`}><Bits text={title} /></h3>
            <span id={`${id}w`} className="chat-card-who">{who !== null && <span data-tip={who}><Bits text={who} /></span>}{which !== null && <i>{tc.cards.which(...which)}</i>}</span>
            {hint !== null && <em id={`${id}h`}>{hint}</em>}
            {keys !== null && (hint === null ? <em id={`${id}k`} className="is-keys">{keys}</em> : <span id={`${id}k`} className="sr-only">{keys}</span>)}
          </div>
          {end}
        </header>
        <div className="chat-card-in">{children}</div>
      </Hears>
    </div>
  );
}
