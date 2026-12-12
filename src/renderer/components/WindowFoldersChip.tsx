// The window chip, next to the project chip while the window has extra folders: "+n · the first extra's name". A click
// opens the window's folders: its own first (it is the window: no remove), each extra with its color, Reveal and ×,
// and Add Folder… last. Lazy: a window with one folder never loads it.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { projectColorFor } from '@shared/project-color';
import { Icon } from './Icon';
import { shortPath } from '../usage';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { tf } from '../folders-copy';
import { addFolderToWindow, folderInUse, removeFolderFromWindow } from '../folder-menus';
import { wsColorVar } from '../workspace-view';
import '../folders.css';

export default function WindowFoldersChip() {
  const project = useApp((s) => s.project);
  const folders = useApp((s) => s.folders);
  const projectColors = useApp((s) => s.settings.projectColors);
  const [open, setOpen] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Focus goes back to the chip when the popover closes from the keyboard or one of its own buttons.
  const close = (refocus: boolean) => { setOpen(false); if (refocus) chip.current?.focus(); };

  useLayoutEffect(() => { if (open) box.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true }); }, [open]);
  useEffect(() => {
    if (!open) return;
    // A press outside the popover and the chip closes it (the chip toggles it itself); not one on a toast, where a
    // removal's Undo is.
    const down = (e: PointerEvent) => {
      const at = e.target;
      if (!(at instanceof Element) || box.current?.contains(at) || chip.current?.contains(at) || at.closest('.toast')) return;
      setOpen(false);
    };
    // Escape closes it while the focus is in it, on the chip, on a toast (Undo) or nowhere.
    const key = (e: globalThis.KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== 'Escape' || !(!at || at === document.body || box.current?.contains(at) || chip.current?.contains(at) || at.closest('.toast'))) return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key); };
  }, [open]);

  if (!project || folders.length === 0) return null;
  const first = folders[0]!;
  const rows = [
    { path: project.root, name: project.name, color: projectColorFor(projectColors, project.root), primary: true, missing: false },
    ...folders.map((f) => ({ path: f.path, name: f.name, color: f.color, primary: false, missing: !!f.missing }))
  ];
  const tip = [tf.window.title, ...rows.map((r) => `${r.name} · ${shortPath(r.path)}`)].join('\n');

  // Tab goes round the popover's own buttons.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (!e.shiftKey && at === all.length - 1) { e.preventDefault(); all[0]?.focus(); }
    else if (e.shiftKey && at <= 0) { e.preventDefault(); all.at(-1)?.focus(); }
  };

  return (
    <div className="win-folders-wrap">
      <button ref={chip} type="button" className={`win-folders${open ? ' is-open' : ''}`} aria-haspopup="dialog" aria-expanded={open}
        aria-label={tf.window.chipLabel(folders.length)} data-tip={open ? undefined : tip} onClick={() => setOpen(!open)}>
        <span className="win-folders-count mono">+{folders.length}</span>
        <span className="win-folders-sep" aria-hidden="true">{' · '}</span>
        <span className="win-folders-name">{first.name}{folders.length > 1 ? '…' : ''}</span>
      </button>
      {open && (
        <div ref={box} className="win-folders-pop" role="dialog" aria-label={tf.window.title} onKeyDown={onKeyDown}>
          <div className="wfp-title">{tf.window.title}</div>
          <ul className="wfp-list">
            {rows.map((r) => (
              <li key={r.path} className={`wfp-row${r.primary ? ' is-primary' : ''}`} data-tip={r.path}>
                <span className="wfp-dot" style={{ ['--fc' as string]: wsColorVar(r.color) }} aria-hidden="true" />
                <span className="wfp-text">
                  <span className="wfp-name">{r.name}</span>
                  <span className="wfp-path mono">{shortPath(r.path)}</span>
                </span>
                {r.primary && <span className="wfp-tag">{tf.window.tag}</span>}
                {r.missing && <span className="fs-missing" data-tip={tf.missingTip}>{tf.missing}</span>}
                {!r.missing && (
                  <button type="button" className="wfp-btn" aria-label={t.menu.revealInFinder}
                    onClick={() => void (r.primary ? window.atelier.revealProject() : window.atelier.reveal(r.path))}>
                    <Icon name="folderOpen" size={13} />
                  </button>
                )}
                {!r.primary && (
                  <button type="button" className="wfp-btn is-remove" aria-label={tf.removeNamed(r.name)}
                    onClick={() => {
                      // In use, the remove sheet takes over: the popover goes. Otherwise the last extra going takes the
                      // chip with it: the focus goes to the project chip then.
                      if (folderInUse(r.path)) close(false);
                      else if (folders.length === 1) document.querySelector<HTMLElement>('.project-reveal')?.focus();
                      void removeFolderFromWindow(r.path);
                    }}>
                    <Icon name="x" size={12} />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <button type="button" className="wfp-add" onClick={() => { close(true); void addFolderToWindow({ fromFiles: false }); }}>
            <Icon name="folderPlus" size={14} />
            <span>{tf.window.add}</span>
          </button>
        </div>
      )}
    </div>
  );
}
