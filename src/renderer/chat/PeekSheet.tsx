import type { Terminal } from '@xterm/xterm';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { TerminalInfo } from '@shared/protocol';
import { Icon } from '../components/Icon';
import { tchat as tc } from '../i18n/chat';
import { kbd } from '../kbd';
import { mayFaceFocus } from '../pane-focus';
import { useApp } from '../store';
import { getLiveTerminal, peekLiveTerminal } from '../terminal/registry';
import { Act } from './dock/Act';
import { useEach } from './each';
import type { ChatState } from './feed';
import { firstLooks, grown, panelSeen, peekEnd, peekTop, sheetAt, type Extent } from './panel';
import { closePeek, peeks, whatWaits } from './peek';
import { sending } from './sending';
import { ANSWERS, ANY, handsOver } from './stray';

/** What is on a terminal's screen: whether a panel or a menu is, or what is asked before there is a session, and where what is open there stands. */
interface Seen extends Extent { panel: boolean }
const NOTHING: Seen = { panel: false, top: null, end: 0 };

/** The screen as it is now, wherever it is scrolled to. */
function read({ buffer: { active }, rows }: Terminal, opens: (rows: readonly string[]) => boolean): Seen {
  const all = Array.from({ length: rows }, (_, r) => active.getLine(active.baseY + r)?.translateToString(true) ?? '');
  return { panel: opens(all), top: peekTop(all), end: peekEnd(all, active.type === 'alternate') };
}

/** It is read once nothing was written for this long: what is drawn in more than one go is whole then. Or after this long at most. */
const STILL_MS = 40, LATEST_MS = 200;

/** What is on a terminal's screen, for as long as that is asked for. `starts`: a Claude is being started there, the first one or another. */
function useScreen(id: string, on: boolean, starts: 'first' | 'again' | null): Seen {
  const [seen, setSeen] = useState(NOTHING);
  useLayoutEffect(() => {
    // One that was made for this chat may not have been drawn yet.
    const term = on ? (starts ? getLiveTerminal : peekLiveTerminal)(id)?.term : undefined, opens = starts ? firstLooks(starts === 'again') : panelSeen;
    let still: ReturnType<typeof setTimeout> | undefined, latest: ReturnType<typeof setTimeout> | undefined;
    const wait = () => { clearTimeout(still); clearTimeout(latest); latest = undefined; };
    const look = () => { wait(); const now = term ? read(term, opens) : NOTHING; setSeen((was) => (was.panel === now.panel && was.top === now.top && was.end === now.end ? was : now)); };
    look();
    if (!term) return;
    const written = () => { clearTimeout(still); still = setTimeout(look, STILL_MS); latest ??= setTimeout(look, LATEST_MS); };
    const told = [term.onWriteParsed(written), term.onResize(written)];
    return () => { wait(); for (const t of told) t.dispose(); };
  }, [id, on, starts]);
  return seen;
}

/** All of it is drawn again well before this, once the terminal has another size. */
const DRAWN_MS = 1000;
/** What is over is drawn over first: that it is over is known well before this. */
const KNOWN_MS = 200;

const slotOf = (id: string): HTMLElement | null => document.querySelector(`[data-term-slot="${CSS.escape(id)}"]`);
const chatOf = (id: string): HTMLElement | null => document.querySelector(`[data-chat="${CSS.escape(id)}"]`);

/**
 * Whether a session's terminal is up over its chat, by what is heard of it here. The keyboard is the terminal's then, if it
 * was the chat's or nobody's, and the field's again after. `toField`: to whichever of the two has it.
 */
export function usePeek(id: string, { term, chat, focused, toField }: { term: TerminalInfo | undefined; chat: ChatState; focused: boolean; toField: () => void }): Seen | null {
  const up = useApp((s) => s.chatPeeks.includes(id)), changes = useEach(sending.changing, id)?.is === 'going', { live, pending } = chat;
  const ended = !!term?.over && !term.session, comes = ended && !!term.over?.comes, starts = !comes ? null : term.over!.sessionId === null ? 'first' : 'again';
  const seen = useScreen(id, comes || (!!term?.session && !term.asleep && (up || live.bridge !== 'on' || live.status !== 'idle')), starts), waits = whatWaits(term, chat, seen.panel);
  useLayoutEffect(() => { peeks.hears(id, { waits, drawn: seen.panel, pending, changes, ended, comes }); }, [id, waits, seen.panel, pending, changes, ended, comes]);
  useLayoutEffect(() => () => {
    peeks.leaves(id);
    const at = document.activeElement, term = useApp.getState().terminals.find((t) => t.id === id);
    // The chat has gone by itself, with nothing left to show, and nobody asked for the terminal: what is typed on isn't
    // meant for a shell. (React gives the keyboard back to whoever had it, once it has taken things away.)
    if (at instanceof HTMLElement && slotOf(id)?.contains(at) && !term?.session && !term?.over) queueMicrotask(() => at.blur());
  }, [id]);
  const was = useRef(false);
  useLayoutEffect(() => {
    if (was.current === up) return;
    was.current = up;
    if (!focused || !((up && chatOf(id)?.contains(document.activeElement)) || mayFaceFocus(id))) return;
    handsOver(up ? ANY : ANSWERS);
    toField();
  }, [id, up, focused, toField]);
  return up ? seen : null;
}

/** To the terminal that is up over this chat. False: none is. */
export function toPeek(id: string): boolean {
  const live = useApp.getState().chatPeeks.includes(id) ? peekLiveTerminal(id) : undefined;
  live?.term.focus();
  return live !== undefined;
}

/**
 * The sheet's head and what is under it. The rest is the terminal's own pane, as large as ever, so that nothing is drawn
 * again at another size: moved to where what is open in it is, and cut to that.
 */
export function Peek({ id, seen, toField }: { id: string; seen: Seen; toField: () => void }) {
  const layer = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null), shown = useRef<{ size: string; since: number; extent: Extent; panel: boolean }>(null), now = useRef(seen);
  now.current = seen;
  const place = useCallback(() => {
    const slot = slotOf(id), term = peekLiveTerminal(id)?.term, screen = slot?.querySelector('.xterm-screen')?.getBoundingClientRect();
    if (!slot || !term || !screen?.height) return;
    const pane = slot.getBoundingClientRect(), size = `${term.cols}x${term.rows}`;
    // What was drawn for another size says nothing of how tall it is at this one.
    const was = shown.current, since = was?.size === size ? was.since : performance.now(), its = grown(was && performance.now() - since > DRAWN_MS ? was.extent : null, now.current);
    shown.current = { size, since, extent: its, panel: now.current.panel };
    const { up, cut, bottom, top } = sheetAt({ ...its, width: pane.width, height: pane.height, from: screen.top - pane.top, row: screen.height / term.rows, rows: term.rows, px: 1 / devicePixelRatio });
    slot.dataset.peek = '';
    for (const [name, px] of [['up', up], ['cut', cut], ['bottom', bottom]] as const) slot.style.setProperty(`--peek-${name}`, `${px}px`);
    sheet.current!.style.top = `${top}px`;
    sheet.current!.style.bottom = `${bottom + up}px`;
  }, [id]);

  useLayoutEffect(() => {
    const was = shown.current;
    if (!was || (was.panel ? seen.panel : was.extent.top === null || seen.top !== null)) { place(); return; }
    // It goes from where it is, if it goes.
    const late = setTimeout(place, KNOWN_MS);
    return () => clearTimeout(late);
  }, [place, seen]);
  useLayoutEffect(() => {
    const slot = slotOf(id), screen = slot?.querySelector('.xterm-screen'), size = new ResizeObserver(place), rest = [...layer.current!.parentElement!.querySelectorAll<HTMLElement>(':scope > :is(.chat-view, .chat-dock)')];
    if (slot) size.observe(slot);
    if (screen) size.observe(screen);
    // What was scrolled away before the chat came in front isn't what this is about.
    peekLiveTerminal(id)?.term.scrollToBottom();
    // The chat goes on under it, for the eyes alone.
    for (const el of rest) el.inert = true;
    return () => {
      size.disconnect();
      for (const el of rest) el.inert = false;
      if (!slot) return;
      delete slot.dataset.peek;
      for (const name of ['up', 'cut', 'bottom']) slot.style.removeProperty(`--peek-${name}`);
    };
  }, [id, place]);

  const whole = () => { toField(); useApp.getState().setFace(id, 'terminal'); };
  const onPress = (e: MouseEvent) => { if ((e.target as HTMLElement).closest('button')) return; e.preventDefault(); toField(); };
  return (
    <div ref={layer} className="chat-peek" onMouseDown={onPress}>
      <div ref={sheet} role="group" aria-label={tc.terminal}>
        <header>
          <Icon name="terminal" size={13} stroke={1.7} />
          <span>{tc.peek.here}</span>
          <Act icon="terminal" words={tc.openTerminal} tip={tc.terminalTip} keys={kbd('⌘⌥J')} onClick={whole} />
          <button type="button" className="chat-ib" aria-label={tc.close} data-tip={tc.close} onClick={() => closePeek(id)}><Icon name="x" size={14} stroke={1.8} /></button>
        </header>
      </div>
    </div>
  );
}
