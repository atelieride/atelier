import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import '@xterm/xterm/css/xterm.css';
import { bracketedPaste, getLiveTerminal, terminalHidden, terminalShown } from './registry';
import { attachWithRetry, type PendingAttach } from './attach-retry';
import { useApp } from '../store';
import { t } from '../i18n/en';
import { terminalMenu } from '../menus';
import { copyText } from '../clipboard';
import { clipboardPayload, copiedFilesText, pasteSequence } from './paste';
import { sendInput } from './drafts';
import { folderName } from '../reveal';
import { claudeSelectionOf, cleanSelection } from './selection';
import { textInNewTerminal } from '../send-selection';
import { atelierMenuOnRightClick } from './context-menu';
import { TREE_PATH_TYPE, dropText, endTreeDrag, treeDragPath } from './drop';
import { profileShellKind } from '@shared/shell-kind';
import { onTerminalFind, requestTerminalFind } from './find';
import { printedAt, printedMenuFrom } from './links';
import { PtySize } from './pty-size';
import { SizeNote } from '../iphone/marks';
import { useIphone } from '../iphone/store';
import { AsleepNote } from '../components/AsleepNote';
import { atRest } from '../sleep-view';
import { mayTerminalFocus } from '../pane-focus';

// Find in the terminal: the card and xterm's search addon are a chunk of their own, never in the
// first paint (the app's nor the live demo's), fetched once the first terminal is up and the page is idle. Kept here
// once loaded, so the first ⌘F renders the card in the same pass (no suspense): what is typed right after it reaches
// the card, not the program.
type FindModule = typeof import('./TerminalFind');
let findModule: FindModule | null = null;
let findLoading: Promise<FindModule> | null = null;
function loadFind(): Promise<FindModule> {
  findLoading ??= import('./TerminalFind').then((m) => (findModule = m)).catch((e: unknown) => { findLoading = null; throw e; });
  return findLoading;
}
function prefetchFind() {
  if (findLoading) return;
  const idle = window.requestIdleCallback ?? ((fn: () => void) => setTimeout(fn, 200));
  idle(() => void loadFind().catch(() => {}));
}

/** How the terminal's shell reads a command line (Windows quotes dropped paths for it). */
const shellKindOf = (id: string) => profileShellKind(useApp.getState().terminals.find((t) => t.id === id)?.profile);

/**
 * focused: the split view's focused pane shows it (only that one takes the keyboard); with one pane, the visible one.
 * place: its grid cell in the split view (the view never moves to another parent: xterm is not remounted).
 * chat: its session's chat is in front of it, which hides it.
 */
export function TerminalView({ id, visible, chat = false, focused = visible, place }: { id: string; visible: boolean; chat?: boolean; focused?: boolean; place?: CSSProperties }) {
  const slot = useRef<HTMLDivElement>(null);
  const setSize = useApp((s) => s.setSize);
  const refit = useRef<((news?: boolean) => void) | null>(null);
  /** A phone's size is drawn here, not the pane's (see `phone` below): read by the observers, which run between renders. */
  const phoneSized = useRef(false);

  useEffect(() => {
    const lt = getLiveTerminal(id);
    slot.current?.appendChild(lt.host);
    // ⌘V goes through the filter too: no ESC or control characters from the clipboard (they would run commands in the shell).
    // Files copied in Finder: their paths, as a drop. Only an image on the clipboard (screenshot): paste the path of the
    // saved png, Claude attaches it.
    const onPaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData('text/plain');
      if (text === undefined) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const files = copiedFilesText([...(e.clipboardData?.files ?? [])], (f) => window.atelier.pathForFile(f), shellKindOf(id));
      // A paste here is the user's, like a key pressed (it takes the terminal's size back from a phone).
      if (files) {
        for (const part of pasteSequence(files, bracketedPaste(id), 512 * 1024)) sendInput(id, part, true);
        return;
      }
      void clipboardPayload(text, () => window.atelier.clipboard.saveImage(), () => useApp.getState().showToast(t.imageTooLarge)).then((out) => {
        for (const part of pasteSequence(out ?? '', bracketedPaste(id), 512 * 1024)) sendInput(id, part, true);
      });
    };
    lt.host.addEventListener('paste', onPaste, true);
    let pending: PendingAttach | null = null;
    if (!lt.attached) {
      lt.attached = true;
      // The main process ignores resizes until the attach completes: the size fitted meanwhile is sent again. A failed
      // attach is tried again while the terminal is listed (attach-retry.ts): never a blank view on a live terminal.
      pending = attachWithRetry(() => window.atelier.terminals.attach(id), {
        alive: () => useApp.getState().terminals.some((x) => x.id === id),
        onAttached: () => refit.current?.()
      });
    }
    return () => {
      lt.host.removeEventListener('paste', onPaste, true);
      if (pending?.cancel()) lt.attached = false;
    };
  }, [id]);

  // On screen it is drawn by WebGL, hidden it holds no GPU memory (registry.ts). A layout effect: the renderer is there
  // before the effect below fits the terminal to its pane, so it is fitted once, with the cells it is drawn with.
  useLayoutEffect(() => {
    if (!visible) return;
    terminalShown(id);
    return () => terminalHidden(id);
  }, [id, visible]);

  useEffect(() => {
    if (!visible || !slot.current) return;
    const lt = getLiveTerminal(id);
    // xterm follows the pane every frame; its program gets the size as PtySize decides (once settled while a pane is
    // dragged, unless it is full screen).
    const pty = new PtySize((cols, rows) => {
      window.atelier.terminals.resize(id, cols, rows);
      // Its screen was written at another size (never fitted behind another tab): asked again, after the resize, so
      // atelierd sends it at this size.
      if (lt.snapshotFit.fitted(cols, rows) && lt.attached) void window.atelier.terminals.attach(id).catch(() => {});
    });
    /** xterm fitted to the pane; false when it can't be (not laid out yet, too small). */
    const fit = (): boolean => {
      try { lt.fit.fit(); } catch { return false; }
      if (lt.term.cols < 2 || lt.term.rows < 2) return false;
      setSize(lt.term.cols, lt.term.rows);
      return true;
    };
    const ro = new ResizeObserver(() => { if (fit()) pty.fitted(lt.term.cols, lt.term.rows, lt.term.buffer.active.type === 'alternate'); });
    // Shown, attached, other font metrics: the program gets the size at once. `news`: fitted with no word from the
    // pane or the user, it gets only a size it was not told last.
    const now = (news = false) => {
      if (!fit()) return;
      if (news) pty.changed(lt.term.cols, lt.term.rows);
      else pty.now(lt.term.cols, lt.term.rows);
    };
    // xterm's cells can change size under a pane that stays as it is. Its WebGL renderer draws them on whole device
    // pixels, so their width follows the display's density (the window moved to another display); the DOM renderer
    // that takes over once a lost WebGL context has not come back draws them wider. The same columns then run past the
    // pane, showing through whatever is beside it, or stop short of it. xterm's screen is as large as its columns and
    // rows: when it changes size with the same ones, its cells did, and the terminal is fitted again. Only then, never
    // for as long as a fit would change something: the DOM renderer rounds the columns' whole width to a px, so a
    // cell's width depends on how many there are, and at some pane widths each fit undoes the one before. A frame
    // later: an element resized inside its own observer is reported as a "ResizeObserver loop" error. Never while a
    // phone's size is drawn, which is not the pane's on purpose.
    let grid = '';
    let again = 0;
    const cells = new ResizeObserver(() => {
      const was = grid;
      grid = `${lt.term.cols}x${lt.term.rows}`;
      if (was === grid && !again && !phoneSized.current) again = requestAnimationFrame(() => { again = 0; if (!phoneSized.current) now(true); });
    });
    const screen = lt.host.querySelector('.xterm-screen');
    ro.observe(slot.current);
    if (screen) cells.observe(screen);
    now();
    refit.current = now;
    return () => { ro.disconnect(); cells.disconnect(); cancelAnimationFrame(again); pty.flush(); refit.current = null; };
  }, [id, visible, setSize]);
  // A phone owns the terminal's size: drawn at it, the terminal's one size, so what the program draws for it (a shell
  // redrawing its prompt, a full-screen app) lands where it does on the phone; drawn at the pane's size it went a line
  // too high and wiped the output above. Only this view changes: the program has that size already. Larger than the
  // pane, the pane clips it and keeps its bottom rows in view (marks.css). Taken back (a key pressed or typing here, a
  // resize, Fit to Window) or the phone gone, main gives the program this window's size: the pane's here. Only once the
  // marks' stylesheet is in: never drawn past the pane unclipped.
  const phone = useIphone((x) => {
    const s = x.marksReady && x.status?.enabled && x.status.sized.find((v) => v.id === id);
    return s ? `${s.cols}x${s.rows}` : '';
  });
  /** The phone's size this view draws now ('': the pane's). */
  const [drawn, setDrawn] = useState('');
  /** The phone's size as it was when this view last followed it; null while hidden. */
  const followed = useRef<string | null>(null);
  useEffect(() => {
    if (!visible) { followed.current = null; phoneSized.current = false; setDrawn(''); return; }
    // Just shown: the view fitted the terminal to its pane and gave it that size (above), taking it back from a phone;
    // the phone's size main lists until its news arrives is never drawn (it flashed, the note popping in and out).
    if (followed.current === null) { followed.current = phone; return; }
    if (followed.current === phone) return;
    followed.current = phone;
    phoneSized.current = !!phone;
    const lt = getLiveTerminal(id);
    if (phone) {
      const [cols, rows] = phone.split('x').map(Number) as [number, number];
      lt.term.resize(cols, rows);
      setSize(cols, rows);
    } else {
      // The pane's size again. Main gave the program the one this window asked for last: if the cells changed under
      // the phone's size, another one fits now, and the program is told.
      refit.current?.(true);
    }
    setDrawn(phone);
  }, [id, visible, phone, setSize]);
  // The keyboard goes to the shown terminal; in the split view only to the focused pane's. One that is back because its
  // chat went takes it from nobody, nor what was being written there.
  const behind = useRef(chat);
  useEffect(() => {
    const back = behind.current && !chat;
    behind.current = chat;
    if (visible && focused && (!back || mayTerminalFocus(id))) getLiveTerminal(id).term.focus();
  }, [id, visible, focused, chat]);

  // Font or line spacing changed in settings, or a font being previewed: recompute rows and
  // columns, without stealing focus.
  const metrics = useApp((s) => `${s.settings.terminalFontSize}/${s.settings.terminalLineHeight}/${s.fontPreview ?? s.settings.terminalFontFamily}`);
  const firstMetrics = useRef(true);
  useEffect(() => { if (firstMetrics.current) { firstMetrics.current = false; return; } refit.current?.(); }, [metrics]);

  // A sleeping session's last screen: dimmed, still to be read, scrolled and copied; a click that selects nothing wakes it.
  const asleep = useApp((s) => atRest(s.terminals.find((x) => x.id === id)?.asleep));
  const onWake = (e: React.MouseEvent) => {
    const lt = getLiveTerminal(id);
    if (lt.host.contains(e.target as Node) && !lt.term.hasSelection()) useApp.getState().wakeSession(id);
  };

  // Find: open while not null, bumped by every request (⌘F, the context menu, the palette).
  const [find, setFind] = useState<number | null>(null);
  const [, setFindLoaded] = useState(false);
  useEffect(() => onTerminalFind(id, () => {
    setFind((n) => (n ?? 0) + 1);
    if (!findModule) void loadFind().then(() => setFindLoaded(true)).catch(() => {});
  }), [id]);
  useEffect(prefetchFind, []);
  const Find = findModule?.TerminalFind;

  // Files dragged from Finder or the tree: paste their path (images become [Image #N] in Claude).
  const [dropping, setDropping] = useState(false);
  const accepts = (e: React.DragEvent) => e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes(TREE_PATH_TYPE);
  const onDragOver = (e: React.DragEvent) => {
    if (!accepts(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
  };
  const onDrop = (e: React.DragEvent) => {
    setDropping(false);
    if (!accepts(e)) return;
    e.preventDefault();
    const tree = e.dataTransfer.types.includes(TREE_PATH_TYPE) ? treeDragPath() : null;
    endTreeDrag();
    const paths = tree ? [tree] : [...e.dataTransfer.files].map((f) => window.atelier.pathForFile(f)).filter((p): p is string => !!p);
    for (const part of pasteSequence(dropText(paths, shellKindOf(id)), bracketedPaste(id), 512 * 1024)) sendInput(id, part);
    // Split view: a drop is no pointer press (nothing focused its pane): its pane takes the focus, then the keyboard.
    const st = useApp.getState();
    const pane = st.split.panes.findIndex((p) => p.front === `t:${id}`);
    if (st.split.panes.length > 1 && pane >= 0) st.focusPane(pane);
    getLiveTerminal(id).term.focus();
  };

  const onMenu = async (e: React.MouseEvent) => {
    e.preventDefault();
    const at = { clientX: e.clientX, clientY: e.clientY };
    const lt = getLiveTerminal(id);
    // A program capturing the mouse (tmux, vim) shows its own menu on this click: none of Atelier's on top (⇧ forces
    // it). Shift+F10 is no click (an event made by the app): Atelier's menu.
    const info = useApp.getState().terminals.find((x) => x.id === id);
    if (e.nativeEvent.isTrusted && !atelierMenuOnRightClick({ mouseTracking: lt.term.modes.mouseTrackingMode !== 'none', foreground: info?.foreground ?? '', shiftKey: e.shiftKey, session: !!info?.session })) return;
    // Command blocks: the command under the pointer can be copied with its output (Shift+F10 has no pointer: none).
    const block = e.clientY > 0 ? lt.blocks.blockAtY(e.clientY) : null;
    // A path under the pointer: the click is about it. Read now: the menu, once open, takes the hover away.
    const hovered = e.clientY > 0 ? lt.hovered.path : null;
    // One that is no link (a folder, a path outside the project): main looks for it, from the folder the terminal is in.
    const printed = e.clientY > 0 && !hovered ? printedAt(lt.term, at) : [];
    // Open in Finder names the folder the terminal is in now (main asks the shell, a few ms); past 250 ms, no name. A
    // path on a volume that doesn't answer keeps the menu waiting no longer.
    const soon = <T,>(p: Promise<T | null>) => Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 250))]);
    const menuBefore = useApp.getState().menu;
    // The selection to send elsewhere: xterm's, or the one full-screen Claude copied from its own drag (a few ms).
    const own = lt.term.hasSelection() ? lt.term.getSelection() : '';
    const where = soon(window.atelier.terminals.folder(id));
    const [folder, claude, link] = await Promise.all([
      where,
      own ? null : claudeSelectionOf(id),
      hovered ?? (printed.length ? where.then((f) => soon(printedMenuFrom(printed, f ?? info?.cwd ?? '/'))) : null)
    ]);
    const text = cleanSelection(own || claude || '');
    // Meanwhile the terminal closed or another menu opened: this one is no longer wanted.
    if (!slot.current?.isConnected || useApp.getState().menu !== menuBefore) return;
    useApp.getState().openMenu(at, terminalMenu({
      link,
      finder: { name: folder ? folderName(folder) : null, run: () => void window.atelier.terminals.openFolder(id).catch(() => {}) },
      block: block && {
        copyCommand: block.command ? () => lt.blocks.copyCommand(block) : null,
        copyOutput: lt.blocks.outputOf(block) ? () => lt.blocks.copyOutput(block) : null
      },
      send: text ? { run: () => void textInNewTerminal(text, folder, true), pick: () => useApp.getState().openSendPalette({ text, cwd: folder }) } : null,
      later: text || null,
      // As selected (not cleaned): xterm's, or Claude's (already on the clipboard; copying it again keeps Copy honest).
      copy: own || claude ? () => void copyText(own || claude!) : null,
      // In chunks: a single oversized send would be rejected by term:input.
      paste: () => void window.atelier.clipboard.read().then((raw) => clipboardPayload(raw, () => window.atelier.clipboard.saveImage(), () => useApp.getState().showToast(t.imageTooLarge))).then((text) => {
        if (text === null) { useApp.getState().showToast(t.clipboardTooLarge); return; }
        for (const part of pasteSequence(text, bracketedPaste(id), 512 * 1024)) sendInput(id, part, true);
        lt.term.focus();
      }),
      selectAll: () => lt.term.selectAll(),
      // After the menu has closed and given the keyboard back: the card's field takes it.
      find: () => setTimeout(() => requestTerminalFind(id), 0),
      clear: () => { lt.term.clear(); lt.term.focus(); }
    }));
  };
  return <div ref={slot} className={`terminal-slot ${dropping ? 'is-drop' : ''}${drawn ? ' is-phone-sized' : ''}${asleep ? ' is-asleep' : ''}`} data-term-slot={id} style={{ display: visible ? 'block' : 'none', ...place }} onContextMenu={(e) => void onMenu(e)} onClick={asleep && !asleep.waking ? onWake : undefined}
    onDragOver={onDragOver} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }} onDrop={onDrop}>
    {find !== null && Find && <Find id={id} nonce={find} visible={visible} onClose={() => setFind(null)} />}
    {/* Drawn at a phone's size: said where it covers none of the text, the corner its smaller screen leaves free or
        under its rows (Find's card takes that corner while open), with the way back to this view's size. */}
    {visible && drawn && find === null && <SizeNote id={id} />}
    {visible && asleep && <AsleepNote id={id} asleep={asleep} />}
  </div>;
}
