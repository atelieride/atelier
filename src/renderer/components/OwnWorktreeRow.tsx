import { sessionBranch, type WorktreeBase } from '@shared/own-worktree';
import { kbd } from '../kbd';
import { tw } from '../i18n/worktree';
import { setUpHere } from '../project-own';
import type { Bases } from '../session-worktree';
import { useApp } from '../store';
import { MenuSelect } from './SettingRow';
import { Toggle } from './Settings';
import '../own-worktree.css';

/**
 * New Session's switch for a worktree of its own, with what it will make: the branch, named after the session, what it
 * starts from and what runs there before Claude. Always two lines, so nothing under it moves; a third only where git
 * doesn't ignore the worktrees' folder, or no worktree can be made here. `read`: null while main reads the repositories.
 */
export default function OwnWorktreeRow({ on, name, read, base, making, why, onToggle, onPick, onSetUp }: {
  on: boolean; name: string; read: Bases | null; base: WorktreeBase | null; making: boolean; why: string | null;
  onToggle: (on: boolean) => void; onPick: (root: string) => void; onSetUp: () => void;
}) {
  const setUp = useApp(setUpHere);
  const branch = sessionBranch(name, new Date());
  const nowhere = read !== null && !base && !making;
  const bases = read?.bases ?? [];
  const reason = why ?? (on && nowhere ? read.why : null);
  return (
    <>
      <div className="nsw">
        <span className="section-label">{tw.section}</span>
        <span className="nsw-text">
          <span>{making ? tw.making(branch) : on && nowhere ? tw.nowhere : on ? <>{tw.newBranch}<span className="mono">{branch}</span>{base && <>{tw.from}<span className="mono">{base.base}</span></>}</> : tw.shared}</span>
          <span className="nsw-sub">
            {on && !nowhere && <span className="nsw-then">{setUp ? <>{tw.setUpThen}<span className="mono">{setUp}</span></> : tw.noSetUp}</span>}
            <span>{kbd('⇧↵')} {on ? tw.without : tw.with}</span>
          </span>
        </span>
        {/* The name field keeps the focus: typing goes on. */}
        {bases.length > 1 && base && <MenuSelect label={tw.repo} value={base.root} options={bases.map((b) => ({ value: b.root, label: b.name }))} onChange={onPick} />}
        <button type="button" className="btn-ghost sm" data-tip={tw.setUpTip} onMouseDown={(e) => e.preventDefault()} onClick={onSetUp}>{tw.setUp}</button>
        <Toggle label={tw.own} value={on} disabled={making} onChange={onToggle} />
      </div>
      {on && base && !base.ignored && !reason && <p className="nsw-note">{tw.notIgnored(base.name)}</p>}
      {reason && <p className="nsw-why" role="alert">{reason}</p>}
    </>
  );
}
