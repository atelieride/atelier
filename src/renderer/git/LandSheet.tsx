// Land…: a worktree's branch into the default one. The merge was tried apart when the sheet opens, and again whenever one
// of the repository's working trees changes, or every few seconds while something keeps it: clean, one click lands it; both sides on the same lines, Claude solves it in
// the worktree; something in the way, the sheet says what. Once it landed, the worktree goes, if they want: the sheet says
// first whether it can, and what goes with it.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LandCheck, LandPlan, LandStop, WorktreeLeave } from '@shared/own-worktree';
import { Icon, type IconName } from '../components/Icon';
import { tw } from '../i18n/worktree';
import { atWork, clearAway, handOver, land, readLand, stayText, treeUse, whoSolves } from '../land';
import { useApp } from '../store';
import { shortPath } from '../usage';
import { SheetFrame, closeGitSheet } from './SheetFrame';
import '../land.css';

const SHOWN = 6;
/** Remove Worktree takes Land's place: a second click or Enter of the same hand must not press it. */
const AFTER_LANDING_MS = 600;
/** What keeps it may end where this window doesn't see it: a lock, something staged, another window's terminal. */
const AGAIN_MS = 2000;
const NO_TERMINALS: readonly string[] = [];
const nameOf = (root: string): string => root.split('/').at(-1) ?? root;

/** Changes when what a merge depends on may have: the commits and the files changed of the repository's working trees. */
const signature = (repos: readonly { root: string; oid: string | null; worktreeOf?: string | null; changes: readonly { rel: string }[] }[], root: string): string => {
  const main = repos.find((r) => r.root === root)?.worktreeOf ?? root;
  return repos.filter((r) => r.root === main || r.worktreeOf === main).map((r) => `${r.root}\n${r.oid}\n${r.changes.map((c) => c.rel).join('\n')}`).join('\0');
};

/** Something they may go and settle elsewhere, with the sheet still there. */
const keptBy = (c: LandCheck): boolean => (c.ok ? c.plan.stop !== null : c.reason === 'nothing' && c.leave.stays !== null);

function Notice({ tone, icon, children }: { tone: 'result' | 'warn' | 'block'; icon: IconName; children: ReactNode }) {
  return <div className={`git-notice is-${tone} land-notice`} role={tone === 'block' ? 'alert' : tone === 'result' ? 'status' : undefined}><Icon name={icon} size={12} stroke={2} /><span className="land-notice-text">{children}</span></div>;
}

function Files({ files }: { files: readonly string[] }) {
  if (files.length === 0) return null;
  return (
    <ul className="git-sheet-files">
      {files.slice(0, SHOWN).map((f) => {
        const at = f.lastIndexOf('/');
        return <li key={f} className="git-sheet-file"><span className="git-sheet-file-name">{f.slice(at + 1)}</span>{at > 0 && <span className="git-sheet-file-dir mono">{f.slice(0, at)}</span>}</li>;
      })}
      {files.length > SHOWN && <li className="git-sheet-more">{tw.more(files.length - SHOWN)}</li>}
    </ul>
  );
}

function stopText(s: LandStop, p: LandPlan): string {
  switch (s.why) {
    case 'uncommitted': return tw.stop.uncommitted(s.files.length);
    case 'state': return tw.stop.state(s.state, nameOf(s.root));
    case 'outside': return tw.stop.outside(p.base, shortPath(s.path));
    default: return tw.stop[s.why](p.base);
  }
}

/**
 * What the sheet offers to do. It takes the focus as it comes, unless they moved it: the sheet opens before the merge is
 * tried. `off`: not now; it keeps the focus all the same, or the sheet's keys would go with it.
 */
function Action({ off = false, run, className, children }: { off?: boolean; run: () => void; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const at = document.activeElement;
    if (!at || at === document.body || at === ref.current?.closest('[role="dialog"]')) ref.current?.focus({ preventScroll: true });
  }, []);
  return <button ref={ref} type="button" className={`btn-primary${className ? ` ${className}` : ''}`} data-autofocus aria-disabled={off || undefined} onClick={() => { if (!off) run(); }}>{children}</button>;
}

export default function LandSheet({ root }: { root: string }) {
  const repos = useApp((s) => s.repos);
  const terminals = useApp((s) => s.terminals);
  const closing = useApp((s) => s.closing);
  const project = useApp((s) => s.project);
  const folders = useApp((s) => s.folders);
  const openFiles = useApp((s) => s.openFiles);
  const dirty = useApp((s) => s.dirty);
  const [check, setCheck] = useState<LandCheck | null>(null);
  const leave: WorktreeLeave | null = check && !check.ok && check.reason === 'nothing' ? check.leave : null;
  const moved = leave?.terminals ?? NO_TERMINALS;
  const use = useMemo(() => treeUse({ terminals, closing, repos, project, folders, openFiles, dirty }, root, moved), [terminals, closing, repos, project, folders, openFiles, dirty, root, moved]);
  const [doing, setDoing] = useState<'landing' | 'removing' | null>(null);
  const [landed, setLanded] = useState<{ plan: LandPlan; sha: string | null } | null>(null);
  const [why, setWhy] = useState<string | null>(null);
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const sig = signature(repos, root);
  useEffect(() => {
    if (doing) return;
    let on = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const look = async (after: number): Promise<void> => {
      const [c] = await Promise.all([readLand(root), after > 0 && new Promise((r) => setTimeout(r, after))]);
      if (!on) return;
      // The same answer changes nothing on screen.
      setCheck((was) => (was && JSON.stringify(was) === JSON.stringify(c) ? was : c));
      if (keptBy(c)) again = setTimeout(() => void look(0), AGAIN_MS);
    };
    void look(landed ? AFTER_LANDING_MS : 0);
    return () => { on = false; clearTimeout(again); };
  }, [root, sig, doing, landed]);

  const plan = check?.ok ? check.plan : null;
  const branch = landed?.plan.branch ?? plan?.branch ?? repos.find((r) => r.root === root)?.branch ?? nameOf(root);
  const toast = (text: string, info = true) => useApp.getState().showToast(text, undefined, info ? 'info' : undefined);

  const doLand = async (p: LandPlan) => {
    setDoing('landing');
    setWhy(null);
    const r = await land(root, p);
    // Closed meanwhile: the merge went on.
    if (!open.current) { if ('sha' in r) toast(tw.landedToast(p.branch, p.base)); else toast(r.why, false); return; }
    setDoing(null);
    if ('sha' in r) { setLanded({ plan: p, sha: r.sha }); setCheck(null); } else setWhy(r.why);
  };
  const doRemove = async (l: WorktreeLeave) => {
    setDoing('removing');
    setWhy(null);
    const r = await clearAway(root, l);
    if ('branch' in r) { toast(tw.removed(branch, r.branch)); if (open.current) closeGitSheet(); return; }
    if (!open.current) { toast(r.why, false); return; }
    setDoing(null);
    setWhy(r.why);
  };
  const commitIn = (at: string) => { closeGitSheet(); const st = useApp.getState(); st.setActivity('changes'); st.openGitDrawer({ root: at }); };

  const who = whoSolves(use.sessions);
  const closes = [use.sessions.length > 0 ? tw.closesSessions(use.sessions.map((x) => x.title)) : null, use.terminals.length > 0 ? tw.closesTerminals(use.terminals.length) : null].filter(Boolean).join(' and ') || null;
  const working = atWork(use);
  // Landed, and nothing new on the branch since.
  const done = landed && !check;

  let body: ReactNode;
  let action: ReactNode = null;
  if (leave || done) {
    const stays = leave?.stays;
    body = (
      <>
        <Notice tone="result" icon="check">{landed ? tw.landed(landed.plan.base, landed.sha) : tw.hasAll(leave!.base, leave!.branch)}</Notice>
        {stays ? <Notice tone="warn" icon="warning">{stayText(stays)}</Notice>
          : <p className={`git-sheet-body${leave ? '' : ' is-loading'}`}>{leave ? tw.removeNote(closes, leave.branch) : tw.leaving}</p>}
        {stays?.why === 'uncommitted' && <Files files={stays.files} />}
        {leave && !stays && leave.ignored.length > 0 && <Notice tone="warn" icon="warning">{tw.ignored(leave.ignored)}</Notice>}
        {leave && !stays && leave.hidden.length > 0 && <Notice tone="warn" icon="warning">{tw.hidden(leave.hidden)}</Notice>}
        {leave && !stays && working.length > 0 && <Notice tone="warn" icon="warning">{tw.busy(working)}</Notice>}
      </>
    );
    if (stays?.why === 'uncommitted') action = <Action key="commit" run={() => commitIn(root)}>{tw.commitThem}</Action>;
    else if (!stays) action = <Action key="remove" off={!leave || doing !== null} run={() => void doRemove(leave!)}>{doing === 'removing' ? tw.removing : tw.remove}</Action>;
  } else if (!check) {
    body = <p className="git-sheet-body is-loading">{tw.reading}</p>;
  } else if (!plan) {
    body = <p className="git-sheet-body">{tw.no[check.ok || check.reason === 'nothing' ? 'error' : check.reason]}</p>;
  } else {
    const { stop, conflicts, base } = plan;
    const flow = (
      <div className="land-flow">
        <span className="mono land-branch">{plan.branch}</span>
        <Icon name="chevron" size={12} stroke={1.9} />
        <span className="mono land-branch">{base}</span>
        <span className="grow" />
        <span className="land-count">{tw.commits(plan.commits)} · {tw.files(plan.files)}</span>
      </div>
    );
    if (stop?.why === 'uncommitted' || stop?.why === 'state' || (stop && conflicts.length === 0)) {
      // The drawer doesn't list what git ignores, and a merge under way is finished where it was started.
      const at = stop.why === 'uncommitted' ? root : stop.why === 'overwrites' || stop.why === 'staged' ? stop.root : null;
      body = <>{flow}<Notice tone="warn" icon="warning">{stopText(stop, plan)}</Notice>{'files' in stop && <Files files={stop.files} />}</>;
      if (at) action = <Action key="commit" run={() => commitIn(at)}>{tw.commitThem}</Action>;
    } else if (conflicts.length > 0) {
      body = (
        <>
          {flow}
          <Notice tone="warn" icon="warning">{tw.conflicts(conflicts.length, base)}</Notice>
          <Files files={conflicts} />
          <p className="git-sheet-body">{tw.conflictsNote(who?.title ?? tw.newSession, base)}</p>
          {who?.why && <Notice tone="warn" icon="clock">{tw.notNow(who.title, who.why)}</Notice>}
        </>
      );
      action = <Action key="hand" className="land-hand" off={!!who?.why} run={() => { closeGitSheet(); void handOver(root, plan, who?.id ?? null); }}><span>{who ? tw.handTo(who.title) : tw.handToNew}</span></Action>;
    } else {
      body = <>{flow}<Notice tone="result" icon="check">{tw.clean(base)}</Notice><p className="git-sheet-body">{tw.cleanNote(base, shortPath(plan.into ?? ''))}</p></>;
      action = <Action key="land" off={doing !== null} run={() => void doLand(plan)}>{doing === 'landing' ? tw.landing : tw.land}</Action>;
    }
  }
  return (
    <SheetFrame title={leave && !landed ? tw.removeTitle(branch) : tw.landTitle(branch)} icon="prMerged" className="land-sheet">
      {body}
      {why && <Notice tone="block" icon="warning">{why}</Notice>}
      <div className="git-sheet-actions" aria-busy={doing !== null}>
        {action}
        <button type="button" className="btn-ghost" onClick={closeGitSheet}>{doing ? tw.close : leave || done ? tw.keep : tw.cancel}</button>
      </div>
    </SheetFrame>
  );
}
