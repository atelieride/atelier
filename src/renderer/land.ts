// Land: what is at work in a worktree, who can solve its merge's conflicts, and clearing it away once it landed.
import { closeStops } from '@shared/close-plan';
import { mergePrompt, type LandCheck, type LandPlan, type WorktreeLeave, type WorktreeStay } from '@shared/own-worktree';
import type { FolderInfo } from '@shared/folders';
import type { RepoStatus } from '@shared/git';
import type { GitOp, GitOpResult } from '@shared/git-write';
import type { TerminalInfo } from '@shared/protocol';
import { failText } from './git/actions';
import { t } from './i18n/en';
import { tw } from './i18n/worktree';
import { newSessionIn } from './launch';
import { remoteAvailability, remoteReason } from './remote';
import { useApp, type AppState } from './store';
import { typeWhenReadyAs } from './task-session';
import { hasDraft } from './terminal/drafts';
import { realPath, terminalsIn, treeOf } from './worktrees';

/** What works in a worktree, and its open files, the unsaved ones apart. */
export interface TreeUse { sessions: TerminalInfo[]; terminals: TerminalInfo[]; tabs: string[]; unsaved: string[] }

interface UseState {
  terminals: readonly TerminalInfo[]; closing: Readonly<Record<string, true>>; repos: readonly RepoStatus[];
  project: { root: string; realRoot?: string | null } | null; folders: readonly FolderInfo[];
  openFiles: readonly { path: string }[]; dirty: Readonly<Record<string, boolean>>;
}

/** `moved`: terminals main found in it, that started elsewhere. */
export function treeUse(s: UseState, root: string, moved: readonly string[] = []): TreeUse {
  const open = s.terminals.filter((x) => !s.closing[x.id]);
  const started = new Set(terminalsIn(root, s.repos, open, s.project, s.folders).map((x) => x.id));
  const here = open.filter((x) => started.has(x.id) || moved.includes(x.id));
  const tabs = s.openFiles.map((f) => f.path).filter((p) => treeOf(s.repos, realPath(p, s.project, s.folders))?.root === root);
  return { sessions: here.filter((x) => x.session), terminals: here.filter((x) => !x.session), tabs, unsaved: tabs.filter((p) => s.dirty[p]) };
}

/** What closing them would stop half-way: a Claude at work or with something of its own running, a program. */
export function atWork(use: Pick<TreeUse, 'sessions' | 'terminals'>): string[] {
  return [...use.sessions, ...use.terminals].flatMap((x) => {
    const stops = x.asleep ? null : closeStops(x);
    if (!stops || (stops.kind === 'claude' && stops.quiet)) return [];
    return stops.kind === 'claude' ? x.title : tw.runs(stops.what, x.title);
  });
}

/**
 * The session a merge with conflicts goes to: one of the worktree's own that can take a prompt (asleep, it wakes), the
 * last one spoken to first; with all of them busy, or a text of yours in their prompt, why the first can't now. Null:
 * none there, a new one takes it.
 */
export function whoSolves(sessions: readonly TerminalInfo[]): { id: string; title: string; why: string | null } | null {
  const by = [...sessions].sort((a, b) => (b.session?.lastMessageAt ?? 0) - (a.session?.lastMessageAt ?? 0))
    .map((x) => ({ id: x.id, title: x.title, why: x.asleep && !x.asleep.asking ? null : remoteReason(remoteAvailability(x)) ?? (hasDraft(x.id) ? t.panel.draft : null) }));
  return by.find((x) => x.why === null) ?? by[0] ?? null;
}

/** Hands the merge to Claude: the prompt, sent, in `to` or in a new session of the worktree; that session comes forward. */
export async function handOver(root: string, plan: LandPlan, to: string | null): Promise<void> {
  const st = useApp.getState();
  const id = to ?? (await newSessionIn(tw.sessionName(plan.branch), root))?.id;
  if (!id) return;
  if (to) {
    st.setActivity('sessions', { keepHidden: true });
    st.select(to);
    if (st.terminals.find((x) => x.id === to)?.asleep) st.wakeSession(to);
  }
  typeWhenReadyAs(id, mergePrompt(plan), true, '');
}

const GONE_MS = 10_000;

/** Once none of them is listed, true; false when one is still there after a while. */
function listedNoMore(ids: readonly string[]): Promise<boolean> {
  const left = (s: AppState) => s.terminals.some((x) => ids.includes(x.id));
  if (!left(useApp.getState())) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (gone: boolean) => { stop(); clearTimeout(limit); resolve(gone); };
    const stop = useApp.subscribe((s) => { if (!left(s)) done(true); });
    const limit = setTimeout(() => done(false), GONE_MS);
  });
}

async function answered(op: GitOp, root: string, ask: () => Promise<GitOpResult>): Promise<{ r: GitOpResult; why: string | null }> {
  let r: GitOpResult;
  try { r = await ask(); } catch (e) { r = { outcome: 'error', message: e instanceof Error ? e.message : String(e) }; }
  return { r, why: r.outcome === 'ok' ? null : failText(op, root, r) };
}

export async function readLand(root: string): Promise<LandCheck> {
  try { return await window.atelier.git.landCheck(root); } catch { return { ok: false, reason: 'error' }; }
}

/** Merges what was shown; `moved`: something changed since, and has to be looked at again. */
export async function land(root: string, plan: LandPlan): Promise<{ sha: string | null } | { why: string; moved: boolean }> {
  const { r, why } = await answered('land', plan.into ?? root, () => window.atelier.git.land({ root, ...plan.at }));
  // Merged all the same: a hook after it failed.
  if (r.warning) useApp.getState().showToast(r.warning);
  return why === null ? { sha: r.sha ?? null } : { why: r.outcome === 'stale' ? tw.moved : why, moved: r.outcome === 'stale' };
}

export function stayText(s: WorktreeStay): string {
  switch (s.why) {
    case 'uncommitted': return tw.stays.uncommitted(s.files.length);
    case 'holds': return tw.stays.holds(s.path.split('/').at(-1)!);
    case 'used': return tw.stays.used(s.titles);
    case 'state': return tw.stays.state(s.state);
    case 'linked': return tw.stays.linked(s.path);
    default: return tw.stays[s.why];
  }
}

/** All that `now` would take was already told in `shown`. */
const asShown = (now: WorktreeLeave, shown: WorktreeLeave): boolean =>
  now.base === shown.base && now.branch === shown.branch && now.ignored.every((f) => shown.ignored.includes(f)) && now.hidden.every((f) => shown.hidden.includes(f)) && now.terminals.every((id) => shown.terminals.includes(id));

/**
 * Closes what works in the worktree and takes it away, with its branch when it is merged (`branch`: it went), only as it
 * was shown. Asked first whether it can go: a refusal once its sessions are closed would come too late. `why`: it stays.
 */
export async function clearAway(root: string, shown: WorktreeLeave): Promise<{ branch: boolean } | { why: string }> {
  const st = useApp.getState();
  const use = treeUse(st, root, shown.terminals);
  if (use.unsaved.length > 0) return { why: tw.unsaved(use.unsaved.length) };
  const check = await readLand(root);
  const now = !check.ok && check.reason === 'nothing' ? check.leave : null;
  if (!now || !asShown(now, shown)) return { why: tw.moved };
  if (now.stays) return { why: stayText(now.stays) };
  const ids = [...use.sessions, ...use.terminals].map((x) => x.id);
  for (const id of ids) st.closeNow(id);
  await st.closeTabs(use.tabs.map((p) => `f:${p}` as const));
  if (!(await listedNoMore(ids))) return { why: tw.stillClosing };
  const { r, why } = await answered('worktreeRemove', root, () => window.atelier.git.worktreeRemove(root));
  if (r.warning) st.showToast(r.warning);
  return why === null ? { branch: !!r.branch } : { why };
}
