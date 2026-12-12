import '../folders.css';
import { useEffect, useRef } from 'react';
import type { MoveAsk, MoveChoice } from '@shared/move-parcel';
import { answerMove } from '../move-across';
import { tm } from '../move-copy';
import { useApp } from '../store';
import { shortPath } from '../usage';
import { Icon, type IconName } from './Icon';

/**
 * Another window would move a Claude session, a workspace or an activity here: what comes, the folder it adds, and
 * whether workspaces turn on. Nothing moves until Move; Esc, a click outside or Cancel answer Cancel. The question has
 * no time limit (it goes away by itself when either window closes).
 */
export default function MoveSheet({ ask }: { ask: MoveAsk }) {
  const box = useRef<HTMLDivElement>(null);
  const answered = useRef(false);
  const wsOff = useApp((s) => !s.ws?.on);
  const answer = (choice: MoveChoice) => {
    if (answered.current) return;
    answered.current = true;
    answerMove(ask.id, choice);
  };
  // The keyboard on Move, and back where it was once answered.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    box.current?.querySelector<HTMLElement>('.btn-primary')?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, []);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') answer('cancel');
    else if (e.key === 'Tab') {
      // A modal sheet: Tab cycles inside it.
      const all = [...(box.current?.querySelectorAll<HTMLElement>('button') ?? [])];
      const i = all.indexOf(document.activeElement as HTMLElement);
      all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
    } else return;
    e.preventDefault();
  };
  const w = ask.what;
  const others = tm.ask.others(w.terminals, w.files, w.split);
  const lines: { icon: IconName; text: string; note?: string }[] = [
    ...(wsOff && w.kind !== 'tab' ? [{ icon: 'workspace' as const, text: tm.ask.turnsOn }] : []),
    ...(w.sessions ? [{ icon: 'sessions' as const, text: tm.ask.sessions(w.sessions) }] : []),
    ...(others ? [{ icon: (w.split ? 'split' : 'terminal') as IconName, text: others }] : []),
    ...(ask.add ? [{ icon: 'folderPlus' as const, text: tm.ask.adds(ask.add.name), note: tm.ask.addsWhy }] : [])
  ];
  const title = tm.ask.title(w.name);
  return (
    <div className="palette-backdrop" onMouseDown={() => answer('cancel')}>
      <div ref={box} className="palette folder-drop-sheet move-sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey}>
        <div className="fd-body">
          <span className="fd-icon" aria-hidden="true"><Icon name={w.kind === 'tab' ? 'sessions' : w.kind === 'activity' ? 'wsActivity' : 'workspace'} size={18} /></span>
          <div className="fd-text">
            <h2 className="fd-title">{title}</h2>
            <p className="fd-why">{tm.ask.from(ask.from.name)}</p>
            <ul className="rf-uses ms-lines">
              {lines.map((l) => (
                <li key={l.text} className="rf-use ms-line">
                  <Icon name={l.icon} size={14} />
                  <span className="ms-text">
                    {l.text}
                    {l.icon === 'folderPlus' && ask.add && <span className="fd-path mono" data-tip={ask.add.path}> {shortPath(ask.add.path)}</span>}
                    {l.note && <span className="ms-note">{l.note}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="fd-actions">
          <button type="button" className="btn-ghost" onClick={() => answer('cancel')}>{tm.ask.cancel}</button>
          <button type="button" className="btn-primary" onClick={() => answer('move')}>{tm.ask.move}</button>
        </div>
      </div>
    </div>
  );
}
