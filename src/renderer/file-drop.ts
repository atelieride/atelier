import { useApp } from './store';
import { TREE_PATH_TYPE } from './terminal/drop';

// Finder files dropped anywhere but a terminal or a chat open: a terminal pastes their paths, a chat takes them in the
// message.

/** A drag of files from Finder: never one that started in Atelier (a tree row; tabs drag with the pointer). */
export function finderDrag(types: readonly string[]): boolean {
  return types.includes('Files') && !types.includes(TREE_PATH_TYPE);
}

const overSession = (e: DragEvent) => e.target instanceof Element && e.target.closest('.terminal-slot, .chat-host') !== null;

/** Where a drop landed, for main: on the Files view a folder outside the window is offered to it, not opened. */
export function dropWhere(target: unknown): { onFiles: true } | undefined {
  const el = target as { closest?: (sel: string) => unknown } | null;
  return typeof el?.closest === 'function' && el.closest('[data-view="files"]') ? { onFiles: true } : undefined;
}

/** How long the pill outlives the last dragover: leaving the window sends no reliable dragleave. */
const IDLE_MS = 250;

/** Window-level drop handling. Returns the uninstaller. */
export function installFileDrop(win: Window = window): () => void {
  let idle: ReturnType<typeof setTimeout> | null = null;
  const hide = () => { if (idle) { clearTimeout(idle); idle = null; } useApp.getState().setFileDrag(false); };
  const onOver = (e: DragEvent) => {
    if (!e.dataTransfer || !finderDrag([...e.dataTransfer.types])) return;
    if (overSession(e)) { hide(); return; }
    // Without this the drop never fires (the default is "no drop here").
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    useApp.getState().setFileDrag(true);
    if (idle) clearTimeout(idle);
    idle = setTimeout(hide, IDLE_MS);
  };
  const onLeave = (e: DragEvent) => { if (e.relatedTarget === null) hide(); };
  // Capture phase: taken before the editor (CodeMirror would paste the file's text) or a tab (it handles tab drags) see
  // it. Over a terminal or a chat it goes on to that.
  const onDrop = (e: DragEvent) => {
    hide();
    if (!e.dataTransfer || !finderDrag([...e.dataTransfer.types]) || overSession(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const files = [...e.dataTransfer.files];
    const where = dropWhere(e.target);
    void (where ? window.atelier.files.openDropped(files, where) : window.atelier.files.openDropped(files)).catch(() => {});
  };
  win.addEventListener('dragover', onOver, true);
  win.addEventListener('dragleave', onLeave);
  win.addEventListener('drop', onDrop, true);
  win.addEventListener('dragend', hide);
  return () => {
    hide();
    win.removeEventListener('dragover', onOver, true);
    win.removeEventListener('dragleave', onLeave);
    win.removeEventListener('drop', onDrop, true);
    win.removeEventListener('dragend', hide);
  };
}
