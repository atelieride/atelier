import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DirEntry } from '@shared/files';
import { t } from '../i18n/en';
import { useApp } from '../store';
import { candidatesOf } from '../changes';
import { buildRows, type ChangeRow } from '@shared/change-rows';
import { FileIcon } from './FileIcon';
import { OriginMarks } from './OriginMarks';
import { Icon } from './Icon';
import { treeMenu, treeRootMenu } from '../menus';
import type { TreeEdit } from '../store';
import { TREE_PATH_TYPE, endTreeDrag, startTreeDrag } from '../terminal/drop';
import { TREE_GIT_LETTER, treeGitMap, type TreeGit } from '../tree-git';
import { isBelow } from '@shared/paths';
import { relIn } from '../folder-rel';
import { ConfirmActions, onEscCancel, useDismiss } from '../confirms/InlineConfirm';
import { expandedByProject, sameEntries } from '../tree-refresh';
import { projectColorFor } from '@shared/project-color';
import type { Place } from './FolderSection';

// A window with several folders shows one section each: loaded then, so a lone folder's window pays nothing for them.
const FolderSections = lazy(() => import('./FolderSection').then((m) => ({ default: m.FolderSections })));
/** Add Folder to Window… from Files' head: its section comes into view once added. */
const addFromFiles = () => void import('../folder-menus').then((m) => m.addFolderToWindow({ fromFiles: true }));

const collapseListeners = new Set<() => void>();
const revealed = new Set<number>();

/** Collapse folders (the Files header, the palette): every open folder of each of the window's folders closes. */
export function collapseAllFolders(root: string): void {
  for (const key of [root, ...useApp.getState().folders.map((f) => f.path)]) expandedByProject.get(key)?.clear();
  for (const f of collapseListeners) f();
}

/** Inline tree field: Enter confirms, Esc cancels, leaving with no name cancels. */
function TreeInput({ depth, initial, kind, onDone }: { depth: number; initial: string; kind: 'file' | 'folder' | null; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (v: string | null) => { if (done.current) return; done.current = true; onDone(v); };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    // When renaming, the name without the extension is selected, as in Finder.
    const dot = initial.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  return (
    <div className="tree-row is-editing" style={{ paddingLeft: 6 + depth * 14 }}>
      <span className="tree-chev" />
      {kind === 'folder' ? <span className="tree-folder"><Icon name="files" size={13} /></span> : <FileIcon name={ref.current?.value || initial || 'x'} />}
      <input ref={ref} className="tree-input" defaultValue={initial} spellCheck={false} aria-label={t.fileName}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') finish(e.currentTarget.value.trim() || null); if (e.key === 'Escape') finish(null); }}
        onBlur={(e) => finish(e.currentTarget.value.trim() && e.currentTarget.value.trim() !== initial ? e.currentTarget.value.trim() : null)} />
    </div>
  );
}

async function commitEdit(edit: TreeEdit, name: string | null) {
  const st = useApp.getState();
  st.endTreeEdit();
  const project = st.project;
  const root = project?.root;
  if (!name || !project || !root) return;
  // A new file's name in the window: relative to the folder holding it.
  const rel = (p: string) => relIn(project, st.folders, p)?.rel || p;
  if (edit.mode === 'rename') {
    // Unsaved changes in the files being renamed: decide what to do with them first.
    if (!(await st.confirmUnsavedUnder(edit.path, 'rename'))) return;
    const r = await window.atelier.files.rename(edit.path, name);
    if ('error' in r) { st.showToast(t.fileOpFailed(t.fileErrors[r.error] ?? r.error)); return; }
    st.renameOpenFiles(edit.path, r.path, root);
    st.bumpTree();
    return;
  }
  const kind = edit.mode === 'new-folder' ? 'folder' : 'file';
  const r = await window.atelier.files.create(edit.dir, name, kind);
  if ('error' in r) { st.showToast(t.fileOpFailed(t.fileErrors[r.error] ?? r.error)); return; }
  st.bumpTree();
  if (kind === 'file') st.openFile(r.path, rel(r.path));
}

/** The row's Move to Trash question: its name line, what goes, Move to Trash and Cancel (focused). */
function TreeTrashConfirm({ entry, depth, files }: { entry: DirEntry; depth: number; files: number }) {
  const box = useRef<HTMLDivElement>(null);
  const cancel = () => useApp.getState().cancelTrash();
  useDismiss(box, cancel);
  // The row goes (its folder collapsed, the file deleted, the tree closed): so does the question.
  useEffect(() => () => useApp.getState().trashRowGone(entry.path), [entry.path]);
  const title = t.confirm.trashTitle(entry.name);
  return (
    <div ref={box} className="tree-row is-confirming" role="group" aria-label={title} data-own-esc="" data-path={entry.path}
      style={{ paddingLeft: 6 + depth * 14 }} onKeyDown={onEscCancel(cancel)}>
      <div className="tree-confirm-head">
        <span className="tree-chev" aria-hidden="true" />
        {entry.dir ? <span className="tree-folder"><Icon name="files" size={13} /></span> : <FileIcon name={entry.name} />}
        <span className="tree-name">{entry.name}</span>
      </div>
      <div className="tree-confirm-body">
        <span className="tree-confirm-text"><b>{title}</b> {entry.dir ? t.confirm.trashFolder(files) : t.confirm.trashFile}</span>
        <ConfirmActions confirm={t.confirm.moveToTrash} onConfirm={() => void useApp.getState().confirmTrash()} onCancel={cancel} />
      </div>
    </div>
  );
}

// Folders the tree hides until "Show hidden" is turned on (same list as main).
const HIDDEN_DIRS = new Set(['.git', 'node_modules', 'dist', 'out', 'build', '.next', 'coverage', '.turbo', '.cache']);

type GitMaps = { files: Map<string, TreeGit>; dirs: Map<string, TreeGit> };

function Node({ entry, depth, showHidden, expanded, toggle, changes, git }: { entry: DirEntry; depth: number; showHidden: boolean; expanded: Set<string>; toggle: (p: string) => void; changes: Map<string, ChangeRow>; git: GitMaps }) {
  const activeTab = useApp((s) => s.activeTab);
  const openFile = useApp((s) => s.openFile);
  const [children, setChildren] = useState<DirEntry[] | null>(null);
  const treeNonce = useApp((s) => s.treeNonce);
  // Raised when something changed on disk inside this folder (a clone, a rename from a terminal).
  const dirNonce = useApp((s) => s.dirNonce[entry.path] ?? 0);
  const edit = useApp((s) => s.treeEdit);
  const renaming = edit?.mode === 'rename' && edit.path === entry.path;
  // Move to Trash asked here: the row turns into the question.
  const trashing = useApp((s) => (s.trashAsk?.path === entry.path ? s.trashAsk : null));
  const creatingHere = edit && edit.mode !== 'rename' && edit.dir === entry.path ? edit : null;
  const change = entry.dir ? undefined : changes.get(entry.path);
  const kind = entry.dir ? git.dirs.get(entry.path) : git.files.get(entry.path);
  const open = entry.dir && expanded.has(entry.path);
  // A single click opens the file in the preview tab; a double click (or Open in the menu) keeps it open.
  const act = (preview = false) => (entry.dir ? toggle(entry.path) : openFile(entry.path, entry.rel, null, undefined, { preview }));
  useEffect(() => {
    // The same rows again (a build writing into an open folder): the tree keeps what it shows.
    if (open) void window.atelier.files.list(entry.path, showHidden).then((next) => setChildren((prev) => (sameEntries(prev, next) ? prev : next)));
  }, [open, entry.path, showHidden, treeNonce, dirNonce]);
  if (renaming) return <TreeInput depth={depth} initial={entry.name} kind={entry.dir ? 'folder' : null} onDone={(n) => void commitEdit(edit, n)} />;
  return (
    <>
      {trashing ? <TreeTrashConfirm entry={entry} depth={depth} files={trashing.files} /> : <button type="button" className={`tree-row ${activeTab === entry.path ? 'is-active' : ''} ${entry.hidden ? 'is-hidden' : ''}`}
        style={{ paddingLeft: 6 + depth * 14, ['--depth' as string]: depth }} data-path={entry.path} data-git={!entry.dir ? kind : undefined} aria-expanded={entry.dir ? !!open : undefined}
        // ⌥-click on a file: Open to the Side (split view).
        onClick={(e) => (e.altKey && !entry.dir ? useApp.getState().openFileToSide(entry.path, entry.rel) : act(true))} onDoubleClick={() => { if (!entry.dir) act(); }} onContextMenu={(e) => useApp.getState().openMenu(e, treeMenu({ ...entry, unsure: !!change && candidatesOf(change).length > 0 }, () => act()))}
        // Dragged onto a terminal, it pastes its path.
        draggable onDragStart={(e) => { e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData(TREE_PATH_TYPE, '1'); startTreeDrag(entry.path, entry.dir); }} onDragEnd={endTreeDrag}>
        {Array.from({ length: depth }, (_, i) => <span key={i} className="tree-guide" style={{ left: 13 + i * 14 }} />)}
        <span className={`tree-chev ${open ? 'is-open' : ''}`} aria-hidden="true">{entry.dir && <Icon name="chevron" size={12} stroke={2} />}</span>
        {!entry.dir && <FileIcon name={entry.name} />}
        <span className={`tree-name ${entry.dir ? 'is-dir' : ''} ${kind && !entry.dir ? `g-${kind}` : ''}`}>{entry.name}</span>
        {change && <span className="tree-dots"><OriginMarks row={change} /></span>}
        {kind && !entry.dir && <span className={`tree-badge mono g-${kind}`}>{TREE_GIT_LETTER[kind]}</span>}
        {kind && entry.dir && <span className={`tree-git-dot g-${kind}`} aria-hidden="true" />}
      </button>}
      {open && creatingHere && <TreeInput depth={depth + 1} initial="" kind={creatingHere.mode === 'new-folder' ? 'folder' : 'file'} onDone={(n) => void commitEdit(creatingHere, n)} />}
      {open && children?.map((c) => <Node key={c.path} entry={c} depth={depth + 1} showHidden={showHidden} expanded={expanded} toggle={toggle} changes={changes} git={git} />)}
    </>
  );
}

/** The sections the user folded, by folder: they stay folded while the window lives (a lone folder has none). */
const foldedSections = new Set<string>();

/** The open folders of one of the window's folders, kept across the tree's remounts (and inside closed folders). */
function expandedOf(key: string): Set<string> {
  let set = expandedByProject.get(key);
  if (!set) { set = new Set(); expandedByProject.set(key, set); }
  return set;
}

/** One folder's rows: its listing (again when it changes on disk) and the new file or folder field at its top. */
function FolderRows({ place, showHidden, changes, toggle, onListed, listed }: {
  place: Place; showHidden: boolean; changes: Map<string, ChangeRow>; toggle: (key: string, p: string) => void;
  onListed: (key: string, entries: DirEntry[]) => void; listed: DirEntry[];
}) {
  const repos = useApp((s) => s.repos);
  // Tree and git paths are both real paths: folders stop at the folder's real root.
  const git = useMemo(() => treeGitMap(repos, place.real), [repos, place.real]);
  const treeNonce = useApp((s) => s.treeNonce);
  const rootNonce = useApp((s) => s.dirNonce[place.real] ?? 0);
  const edit = useApp((s) => s.treeEdit);
  const { key } = place;
  useEffect(() => { if (key) void window.atelier.files.list(key, showHidden).then((next) => onListed(key, next)); }, [key, showHidden, treeNonce, rootNonce, onListed]);
  const expanded = expandedOf(key);
  const flip = (p: string) => toggle(key, p);
  const creatingAtRoot = edit && edit.mode !== 'rename' && edit.dir === key ? edit : null;
  return (
    <>
      {creatingAtRoot && <TreeInput depth={0} initial="" kind={creatingAtRoot.mode === 'new-folder' ? 'folder' : 'file'} onDone={(n) => void commitEdit(creatingAtRoot, n)} />}
      {listed.map((e) => <Node key={e.path} entry={e} depth={0} showHidden={showHidden} expanded={expanded} toggle={flip} changes={changes} git={git} />)}
    </>
  );
}

export function FileTree() {
  const project = useApp((s) => s.project);
  const folders = useApp((s) => s.folders);
  const projectColors = useApp((s) => s.settings.projectColors);
  // The starting point is the setting; the chip changes it only for this window.
  const hiddenDefault = useApp((s) => s.settings.showHiddenFiles);
  const [showHidden, setShowHidden] = useState(hiddenDefault);
  useEffect(() => { setShowHidden(hiddenDefault); }, [hiddenDefault]);
  // Each folder's top rows, by the folder's key: Collapse folders reads which are open.
  const [listings, setListings] = useState<Record<string, DirEntry[]>>({});
  const onListed = useCallback((key: string, next: DirEntry[]) => setListings((prev) => (sameEntries(prev[key] ?? null, next) ? prev : { ...prev, [key]: next })), []);
  const [, force] = useState(0);
  const repos = useApp((s) => s.repos);
  const attributions = useApp((s) => s.attributions);
  const changes = useMemo(() => new Map(buildRows(repos, attributions).map((r) => [r.path, r])), [repos, attributions]);
  const root = project?.root ?? '';
  const realRoot = project?.realRoot ?? root;
  // The window's folders: its own first (named and colored as the project), then each extra folder in its order.
  const places = useMemo((): Place[] => [
    { key: root, real: realRoot, color: projectColorFor(projectColors, root), s: { path: root, name: project?.name ?? '', color: null, primary: true } },
    ...folders.map((x) => ({ key: x.path, real: x.realPath, color: x.color, s: { path: x.path, name: x.name, color: x.color, primary: false, ...(x.missing ? { missing: true } : {}) } }))
  ], [root, realRoot, project?.name, projectColors, folders]);
  const sections = folders.length > 0;
  const placeOf = (p: string) => places.find((x) => x.key === p || x.real === p || isBelow(x.real, p) || isBelow(x.key, p)) ?? null;
  const toggle = (key: string, p: string) => { const set = expandedOf(key); if (set.has(p)) set.delete(p); else set.add(p); force((n) => n + 1); };
  const fold = (key: string) => { if (foldedSections.has(key)) foldedSections.delete(key); else foldedSections.add(key); force((n) => n + 1); };
  const edit = useApp((s) => s.treeEdit);
  // Back to the window: every open folder is listed again (changes made while no event reached Atelier).
  useEffect(() => {
    const again = () => useApp.getState().bumpTree();
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, []);
  // New file or folder: the target folder opens to show the field (its section unfolds).
  useEffect(() => {
    if (!edit || edit.mode === 'rename') return;
    const place = placeOf(edit.dir);
    if (!place) return;
    let moved = foldedSections.delete(place.key);
    const set = expandedOf(place.key);
    if (edit.dir !== place.key && edit.dir !== place.real && !set.has(edit.dir)) { set.add(edit.dir); moved = true; }
    if (moved) force((n) => n + 1);
  }, [edit, places]);
  // Collapse folders is enabled when a folder is visibly open: a top-level one of an unfolded folder (folders inside a
  // closed one keep their state for when it reopens, but don't count).
  const anyOpen = places.some((p) => (!sections || !foldedSections.has(p.key)) && (listings[p.key] ?? []).some((e) => e.dir && expandedOf(p.key).has(e.path)));
  useEffect(() => {
    const f = () => force((n) => n + 1);
    collapseListeners.add(f);
    return () => { collapseListeners.delete(f); };
  }, []);
  // Reveal in Files: the folders containing the file are opened, then the row is scrolled into view and flashes (a
  // quiet one, Files opened with that file in front, doesn't: the row is already marked as the active one).
  const reveal = useApp((s) => s.treeReveal);
  const treeBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Each reveal is done once: the tree mounting again (back to Files) doesn't redo an old one.
    if (!reveal || !root || revealed.has(reveal.nonce)) return;
    // Tree rows carry real paths: a path given under a folder's link is found under its real root.
    const place = places.find((x) => isBelow(x.real, reveal.path) || isBelow(x.key, reveal.path));
    if (!place || place.s.missing) return;
    const base = isBelow(place.real, reveal.path) ? place.real : place.key;
    revealed.add(reveal.nonce);
    foldedSections.delete(place.key);
    const parts = reveal.path.slice(base.length + 1).split('/');
    if (parts.slice(0, -1).some((p) => HIDDEN_DIRS.has(p))) setShowHidden(true);
    const expanded = expandedOf(place.key);
    for (let i = 1; i < parts.length; i++) expanded.add(`${place.real}/${parts.slice(0, i).join('/')}`);
    force((n) => n + 1);
    let tries = 0;
    const find = () => {
      const row = treeBox.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(`${place.real}/${parts.join('/')}`)}"]`);
      if (row) {
        row.scrollIntoView({ block: 'center' });
        if (!reveal.quiet) { row.classList.remove('is-flash'); void row.offsetWidth; row.classList.add('is-flash'); }
      } else if (tries++ < 40) setTimeout(find, 50);
      else if (!reveal.quiet) useApp.getState().showToast(t.notInTree, undefined, 'info');
    };
    find();
  }, [reveal, root, places]);
  const rows = (p: Place) => <FolderRows place={p} showHidden={showHidden} changes={changes} toggle={toggle} onListed={onListed} listed={listings[p.key] ?? []} />;
  return (
    <>
      <div className="sidebar-head" data-view-head="">
        <span className="section-label">{t.files}</span>
        <span className="grow" />
        <button type="button" className="icon-btn" aria-label={t.menu.newFile} data-tip={t.menu.newFile} onClick={() => useApp.getState().startTreeEdit({ mode: 'new-file', dir: root })}><Icon name="plus" size={14} /></button>
        <button type="button" className="icon-btn" aria-label={t.winFolders.addTip} data-tip={t.winFolders.addTip} disabled={!root} onClick={addFromFiles}><Icon name="folderPlus" size={14} /></button>
        <button type="button" className={`icon-btn ${showHidden ? 'is-on' : ''}`} aria-label={t.showHidden} aria-pressed={showHidden}
          data-tip={showHidden ? t.hideHidden : t.showHidden} onClick={() => setShowHidden((v) => !v)}><Icon name={showHidden ? 'eye' : 'eye-off'} size={14} /></button>
        <button type="button" className="icon-btn" aria-label={t.collapseFolders} data-tip={t.collapseFolders} disabled={!anyOpen}
          onClick={() => collapseAllFolders(root)}><Icon name="collapseAll" size={14} /></button>
      </div>
      {/* The empty area below the rows stands for the project root. */}
      <div className={`tree${sections ? ' has-sections' : ''}`} ref={treeBox} onContextMenu={(e) => { if (e.target === e.currentTarget && root) useApp.getState().openMenu(e, treeRootMenu(root)); }}>
        {!sections
          ? rows(places[0]!)
          : <Suspense fallback={null}><FolderSections places={places} folded={foldedSections} onFold={fold} rows={rows} revealed={revealed} box={treeBox} /></Suspense>}
      </div>
    </>
  );
}
