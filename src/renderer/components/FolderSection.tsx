import '../folders.css';
import { useEffect, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { folderSectionMenu, removeFolderFromWindow, type SectionOf } from '../folder-menus';
import { tf } from '../folders-copy';
import { useApp } from '../store';
import { shortPath } from '../usage';
import { wsColorVar } from '../workspace-view';
import { Icon } from './Icon';

const f = tf;

/** One folder of the window as Files shows it: the folder it lists (as the window keeps it) and its real path. */
export interface Place { key: string; real: string; s: SectionOf; color: number }

/**
 * Every folder of the window, one section each, the window's own first. A folder just added from Files comes into
 * view, unfolded, once (`revealed`: the reveals done, shared with the tree's; `box`: the tree).
 */
export function FolderSections({ places, folded, onFold, rows, revealed, box }: {
  places: Place[]; folded: ReadonlySet<string>; onFold: (key: string) => void; rows: (p: Place) => ReactNode; revealed: Set<number>; box: RefObject<HTMLDivElement | null>;
}) {
  const reveal = useApp((s) => s.folderReveal);
  useEffect(() => {
    if (!reveal || revealed.has(reveal.nonce)) return;
    let tries = 0;
    const find = () => {
      const section = box.current?.querySelector<HTMLElement>(`.files-section[data-folder="${CSS.escape(reveal.path)}"]`);
      if (section) {
        revealed.add(reveal.nonce);
        if (folded.has(reveal.path)) onFold(reveal.path);
        section.scrollIntoView({ block: 'nearest' });
      } else if (tries++ < 40) setTimeout(find, 50);
    };
    find();
  }, [reveal]);
  return places.map((p) => <FolderSection key={p.key} s={p.s} color={p.color} folded={folded.has(p.key)} onFold={() => onFold(p.key)}>{rows(p)}</FolderSection>);
}

/** The folder holding `path`, as shown under the section's name (the name is the folder's last part already). */
const holderOf = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).slice(0, -1).join('/') || '/';

/**
 * One folder of a window with several, in Files: its head (fold, color, name, where it is, its menu) stuck to the top
 * while its rows scroll, then its rows. A folder no longer on the disk says so, with the way to remove it.
 */
export function FolderSection({ s, color, folded, onFold, children }: { s: SectionOf; color: number; folded: boolean; onFold: () => void; children: ReactNode }) {
  const menu = (e: MouseEvent) => {
    e.preventDefault();
    useApp.getState().openMenu(e, folderSectionMenu(s));
  };
  const more = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    useApp.getState().openMenu({ x: r.right, y: r.bottom + 4, anchor: { left: r.left, right: r.right, bottom: r.bottom } }, folderSectionMenu(s));
  };
  const open = !folded && !s.missing;
  return (
    <div className={`files-section${s.missing ? ' is-missing' : ''}`} role="group" aria-label={s.name} data-folder={s.path} data-primary={s.primary ? '' : undefined}>
      <div className="fs-head" data-tip={s.path} onContextMenu={menu}>
        <button type="button" className="fs-fold" aria-expanded={open} aria-label={open ? f.fold(s.name) : f.unfold(s.name)} disabled={s.missing} onClick={onFold}>
          <span className={`tree-chev ${open ? 'is-open' : ''}`} aria-hidden="true"><Icon name="chevron" size={12} stroke={2} /></span>
          <span className="fs-swatch" aria-hidden="true" style={{ '--fc': wsColorVar(color) } as CSSProperties} />
          <span className="fs-name">{s.name}</span>
          <span className="fs-path mono">{shortPath(holderOf(s.path))}</span>
        </button>
        {s.missing && <span className="fs-missing" data-tip={f.missingTip}>{f.missing}</span>}
        <button type="button" className="icon-btn fs-more" aria-label={f.sectionMenu(s.name)} data-tip={f.sectionMenu(s.name)} onClick={more}><Icon name="more" size={14} /></button>
      </div>
      {s.missing
        ? (
          <div className="fs-missing-body">
            <p>{f.missingTip}</p>
            <button type="button" className="btn-ghost" onClick={() => void removeFolderFromWindow(s.path)}>{f.remove}</button>
          </div>
        )
        : open && children}
    </div>
  );
}
