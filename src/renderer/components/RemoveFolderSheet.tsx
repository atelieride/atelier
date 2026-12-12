// Remove Folder from Window… on a folder something uses: what uses it (sessions, terminals, workspaces starting there,
// open files), and what to do with that: move it all to the window that holds the folder (the default), or stop it.
// Lazy: only a removal that asks loads it.
import '../folders.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { tf } from '../folders-copy';
import { useOf } from '../folder-use';
import { t } from '../i18n/en';
import { homeOf, moveFolderOut } from '../move-across';
import { useApp } from '../store';
import { shortPath } from '../usage';
import { Icon, type IconName } from './Icon';

const f = tf.removeAsk;
const SHOWN = 3;

/** The first names, and how many more. */
function names(list: readonly string[]): string {
  const head = list.slice(0, SHOWN).join(', ');
  return list.length > SHOWN ? `${head} ${f.more(list.length - SHOWN)}` : head;
}
const base = (p: string) => p.split('/').filter(Boolean).at(-1) ?? p;

export default function RemoveFolderSheet({ path }: { path: string }) {
  const folders = useApp((s) => s.folders);
  const terminals = useApp((s) => s.terminals);
  const closing = useApp((s) => s.closing);
  const ws = useApp((s) => s.ws);
  const openFiles = useApp((s) => s.openFiles);
  const dirty = useApp((s) => s.dirty);
  const folder = folders.find((x) => x.path === path) ?? null;
  const use = useMemo(() => (folder ? useOf({ folders, terminals, closing, ws, openFiles, dirty }, folder) : null), [folder, folders, terminals, closing, ws, openFiles, dirty]);
  const windows = useApp((s) => s.projectWindows);
  const home = useMemo(() => (folder ? homeOf(folder) : null), [folder, windows]);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = () => useApp.getState().setFolderRemove(null);

  // Removed meanwhile (another window, the chip): nothing left to ask.
  useEffect(() => { if (!folder) close(); }, [folder]);
  // The keyboard on the move (the default), and back where it was once answered.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.querySelector<HTMLElement>('.rf-move')?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, []);
  if (!folder || !use) return null;

  const title = f.title(folder.name);
  const named = (ids: readonly string[]) => ids.map((id) => terminals.find((x) => x.id === id)?.title || id);
  const placeNames = use.places.map((id) => ws?.list.find((w) => w.id === id)?.name ?? id);
  const rows: { icon: IconName; what: string; names: string }[] = [
    ...(use.sessions.length ? [{ icon: 'sessions' as const, what: f.sessions(use.sessions.length), names: names(named(use.sessions)) }] : []),
    ...(use.terminals.length ? [{ icon: 'terminal' as const, what: f.terminals(use.terminals.length), names: names(named(use.terminals)) }] : []),
    ...(use.places.length ? [{ icon: 'workspace' as const, what: f.places(use.places.filter((id) => !ws?.list.find((w) => w.id === id)?.parent).length), names: names(placeNames) }] : []),
    ...(use.tabs.length ? [{ icon: 'file' as const, what: f.files(use.tabs.length) + (use.unsaved.length ? ` · ${f.unsaved(use.unsaved.length)}` : ''), names: names(use.tabs.map(base)) }] : [])
  ];
  const stop = async () => {
    if (busy) return;
    close();
    const st = useApp.getState();
    if (await st.stopAndRemove(path)) st.showToast(tf.removed(folder.name), undefined, 'info');
  };
  // Stays open while it moves (a window may open for it): refused, the sheet says why and nothing was removed.
  const move = async () => {
    if (busy) return;
    setBusy(true);
    setWhy(null);
    const r = await moveFolderOut(path);
    setBusy(false);
    if (r === null) close();
    else setWhy(r);
  };
  const label = home ? f.moveTo(home) : f.move;
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { if (!busy) close(); }
    else if (e.key === 'Tab') {
      // A modal sheet: Tab cycles inside it.
      const all = [...(box.current?.querySelectorAll<HTMLElement>('button:not([aria-disabled="true"])') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLElement);
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    } else return;
    e.preventDefault();
  };
  return (
    <div className="palette-backdrop" onMouseDown={() => { if (!busy) close(); }}>
      <div ref={box} className="palette folder-drop-sheet remove-folder-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="fd-body">
          <span className="fd-icon rf-icon" aria-hidden="true"><Icon name="folderOpen" size={18} /></span>
          <div className="fd-text">
            <h2 className="fd-title">{title}</h2>
            <p className="fd-path mono" data-tip={folder.path}>{shortPath(folder.path)}</p>
            <p className="fd-why">{f.inUse}</p>
            <ul className="rf-uses">
              {rows.map((r) => (
                <li key={r.icon} className="rf-use">
                  <Icon name={r.icon} size={14} />
                  <span className="rf-what">{r.what}</span>
                  <span className="rf-names" data-tip={r.names}>{r.names}</span>
                </li>
              ))}
            </ul>
            {use.sessions.length > 0 && <p className="fd-why rf-note">{f.resume}</p>}
            {why && <p className="fd-why rf-error" role="alert">{why}</p>}
          </div>
        </div>
        <div className="fd-actions rf-actions" aria-busy={busy}>
          <button type="button" className="btn-danger rf-stop" aria-disabled={busy || undefined} onClick={() => void stop()}>{f.stop}</button>
          <span className="rf-gap" />
          <button type="button" className="btn-ghost rf-cancel" aria-disabled={busy || undefined} onClick={() => { if (!busy) close(); }}>{t.confirm.cancel}</button>
          <button type="button" className="btn-primary rf-move" aria-disabled={busy || undefined} data-tip={home ? label : undefined} onClick={() => void move()}>
            <span className="rf-move-label">{busy ? f.moving : label}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
