import '../folders.css';
import { useEffect, useRef } from 'react';
import type { DropChoice, FolderDropAsk } from '@shared/folders';
import { tf } from '../folders-copy';
import { useApp } from '../store';
import { shortPath } from '../usage';
import { Icon } from './Icon';

const f = tf;

/**
 * A folder dropped on Files: add it to this window, or open it in a window of its own. The page answers main's
 * question by its token and never names the path; Esc, or a click outside, answers neither.
 */
export function FolderDropSheet({ ask }: { ask: FolderDropAsk }) {
  const box = useRef<HTMLDivElement>(null);
  const answered = useRef(false);
  const answer = async (choice: DropChoice) => {
    if (answered.current) return;
    answered.current = true;
    const st = useApp.getState();
    st.setFolderDrop(null);
    const r = await window.atelier.folders.answerDrop(ask.token, choice);
    if (choice !== 'add' || !r) return;
    if (!r.ok) { st.showToast(f.refused[r.reason], undefined, 'info'); return; }
    if (r.absorbed.length) st.showToast(f.absorbed(r.folder.name, r.absorbed.join('”, “')), undefined, 'info');
    st.revealFolder(r.folder.path);
  };
  // The keyboard on Add to Window, and back where it was once answered.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.querySelector<HTMLElement>('.btn-primary')?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') void answer('cancel');
    else if (e.key === 'Tab') {
      // A modal sheet: Tab cycles inside it.
      const all = [...(box.current?.querySelectorAll<HTMLElement>('button') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLElement);
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    } else return;
    e.preventDefault();
  };
  const title = f.drop.title(ask.name);
  return (
    <div className="palette-backdrop" onMouseDown={() => void answer('cancel')}>
      <div ref={box} className="palette folder-drop-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="fd-body">
          <span className="fd-icon" aria-hidden="true"><Icon name="folderPlus" size={18} /></span>
          <div className="fd-text">
            <h2 className="fd-title">{title}</h2>
            <p className="fd-path mono" data-tip={ask.path}>{shortPath(ask.path)}</p>
            <p className="fd-why">{f.drop.body(ask.window)}</p>
          </div>
        </div>
        <div className="fd-actions">
          <button type="button" className="btn-ghost" onClick={() => void answer('own-window')}>{f.drop.own}</button>
          <button type="button" className="btn-primary" onClick={() => void answer('add')}>{f.drop.add}</button>
        </div>
      </div>
    </div>
  );
}
