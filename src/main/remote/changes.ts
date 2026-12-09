// A project's changes for a paired phone, as Atelier's Changes lists them: how many files the project and each session
// changed (in the state), the files with the sessions that changed them, and one file's difference against HEAD as
// hunks. A phone never names a path: each file goes by an opaque key, and only a file in the current changes is read,
// never through a symbolic link nor out of its repository, and never more than a phone is sent.
import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, type FileHandle } from 'node:fs/promises';
import { buildRows, hideWorktreeFolders, type ChangeBy, type ChangeRow } from '@shared/change-rows';
import { isUnsure, type Attribution } from '@shared/attribution';
import type { RepoStatus } from '@shared/git';
import { hunksOf, unifiedDoc } from '@shared/linediff';
import { isInside, isRepoRel, isSafeRel } from '@shared/paths';
import { dirname, join, realOutAsync } from '../cpath';
import { GitTooLarge, SHOW_GUARDS, runGitBytes } from '../git/exec';
import { openNoFollow } from '../transcript-lines';
import type { RemoteChangeCounts, RemoteChangeList, RemoteChangeRepo, RemoteChangedFile, RemoteDiffBody } from './messages';

export type { RemoteChangeCounts };

/** Files a `changes` answer lists at most. */
const MAX_FILES = 500;
/** Characters of a listed path (its end kept) and of a session's title. */
const PATH_CHARS = 512;
const TITLE_CHARS = 60;
/** Either side of a diff past this many bytes is too large to show; a NUL in its first 8 KiB makes it binary. */
const MAX_SIDE = 1024 * 1024;
const BINARY_PROBE = 8 * 1024;
/**
 * Lines in all of a diff's hunks, characters per line, and bytes of all those lines as JSON (the message stays far
 * below the 8 MiB a message carries, whatever the text escapes to).
 */
const MAX_LINES = 2000;
const LINE_CHARS = 1000;
const MAX_LINE_BYTES = 4 * 1024 * 1024;
/** A color atelierd didn't give as #RRGGBB (never seen): the first session color, as the state's rows have it. */
const HEX = /^#[0-9A-Fa-f]{6}$/;
const FALLBACK_COLOR = '#B794F6';

const hash = (text: string) => createHash('sha256').update(text, 'utf8').digest('base64url');

/** A repository's opaque id: the first 16 characters of base64url(SHA-256("atelier-repo-v1\0" + root)). */
export const repoIdOf = (root: string): string => hash(`atelier-repo-v1\0${root}`).slice(0, 16);

/**
 * A changed file's opaque key: the first 22 characters of base64url(SHA-256("atelier-change-v1\0" + repository root +
 * "\0" + its path in the repository)).
 */
export const changeKeyOf = (repoRoot: string, rel: string): string => hash(`atelier-change-v1\0${repoRoot}\0${rel}`).slice(0, 22);

/**
 * The rows as Changes builds them: a linked worktree's folder inside its repository is that worktree's own group,
 * never an untracked file of the repository.
 */
export function changeRowsOf(repos: RepoStatus[], attributions: Attribution[]): ChangeRow[] {
  return buildRows(hideWorktreeFolders(repos), attributions);
}

/** A project's changes as its Changes lists them: the statuses its windows show and a row per changed file. */
export interface ProjectChanges { repos: RepoStatus[]; rows: ChangeRow[] }

/** Files the repositories' statuses left out past their limit (thousands of untracked files): never listed. */
export const truncatedOf = (repos: readonly Pick<RepoStatus, 'truncated'>[]): number => repos.reduce((n, r) => n + r.truncated, 0);

/**
 * How much is changed: the project's files (null when none), and each session's, by terminal id: the files that name
 * it, surely or as one of the candidates. A file git counts no lines for (untracked, binary) adds only a file, as do
 * the `truncated` files the statuses left out (to the project's count: nobody is known to have made them).
 */
export function changeCounts(rows: ChangeRow[], truncated = 0): { project: RemoteChangeCounts | null; sessions: Map<string, RemoteChangeCounts> } {
  const add = (c: RemoteChangeCounts, r: ChangeRow) => { c.files++; c.added += r.added ?? 0; c.removed += r.removed ?? 0; };
  const project = { files: truncated, added: 0, removed: 0 };
  const sessions = new Map<string, RemoteChangeCounts>();
  for (const r of rows) {
    add(project, r);
    for (const id of new Set(r.by.map((b) => b.terminalId))) {
      let c = sessions.get(id);
      if (!c) { c = { files: 0, added: 0, removed: 0 }; sessions.set(id, c); }
      add(c, r);
    }
  }
  return { project: project.files > 0 ? project : null, sessions };
}

/**
 * At most `max` code points, the last one an ellipsis when cut (never half of a surrogate pair). Past 2 × max UTF-16
 * units a text has more than max code points: only its start is spread into them.
 */
function clipChars(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = Array.from(s.slice(0, 2 * max + 1));
  return head.length <= max ? s : `${head.slice(0, max - 1).join('')}…`;
}

/** A path past PATH_CHARS keeps its end (the file's name), after an ellipsis. */
function clipPath(p: string): string {
  if (p.length <= PATH_CHARS) return p;
  let tail = p.slice(p.length - (PATH_CHARS - 1));
  if (/^[\udc00-\udfff]/.test(tail)) tail = tail.slice(1);
  return `…${tail}`;
}

/** One entry per terminal, in the row's order; unsure only when every one of its entries for the file is. */
function authorsOf(by: ChangeBy[]): RemoteChangedFile['by'] {
  const out = new Map<string, { id: string; color: string; title: string; sure: boolean }>();
  for (const b of by) {
    const seen = out.get(b.terminalId);
    if (seen) { seen.sure ||= !isUnsure(b); continue; }
    out.set(b.terminalId, { id: b.terminalId, color: HEX.test(b.color) ? b.color : FALLBACK_COLOR, title: clipChars(b.title, TITLE_CHARS), sure: !isUnsure(b) });
  }
  return [...out.values()].map(({ sure, ...a }) => (sure ? a : { ...a, unsure: true as const }));
}

/**
 * A project's changed files as a `changes` answer lists them: those some session changed first, then the others, each
 * group by repository (in the project's order) then path; at most `max`, `more` saying how many were left out (with
 * those the statuses left out themselves, which `truncated` counts apart: no session is known to have made them, so a
 * session's own list is never missing one). Only the repositories a listed file is in, by their ids.
 */
export function phoneChangeList(project: string, repos: RepoStatus[], rows: ChangeRow[], max = MAX_FILES): RemoteChangeList {
  const rank = new Map(repos.map((r, n) => [r.root, n]));
  const order = (r: ChangeRow) => rank.get(r.repo) ?? repos.length;
  const sorted = [...rows].sort((a, b) =>
    Number(a.by.length === 0) - Number(b.by.length === 0) || order(a) - order(b) || (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const kept = sorted.slice(0, max);
  const files = kept.map((r): RemoteChangedFile => ({
    key: changeKeyOf(r.repo, r.rel), repo: repoIdOf(r.repo), path: clipPath(r.rel),
    ...(r.origRel ? { from: clipPath(r.origRel) } : {}),
    kind: r.kind,
    ...(r.added !== null ? { added: r.added } : {}),
    ...(r.removed !== null ? { removed: r.removed } : {}),
    by: authorsOf(r.by)
  }));
  const used = new Set(kept.map((r) => r.repo));
  const listed = repos.filter((r) => used.has(r.root)).map((r): RemoteChangeRepo => ({
    id: repoIdOf(r.root), name: r.name, branch: r.branch, ...(r.worktreeOf ? { worktree: true as const } : {})
  }));
  const truncated = truncatedOf(repos);
  const more = sorted.length - kept.length + truncated;
  return { project, repos: listed, files, ...(more > 0 ? { more } : {}), ...(truncated > 0 ? { truncated } : {}) };
}

/** The current row of a key, or null once that file is no longer changed (committed, reverted) or never was. */
export function findChange(rows: ChangeRow[], key: string): ChangeRow | null {
  return rows.find((r) => changeKeyOf(r.repo, r.rel) === key) ?? null;
}

/** Over MAX_SIDE bytes of UTF-8 (a string has at least as many bytes as UTF-16 units). */
const tooLarge = (s: string) => s.length > MAX_SIDE || Buffer.byteLength(s, 'utf8') > MAX_SIDE;
/** A NUL in the first 8 KiB: each byte is at least one unit of the string, so those are within its first 8 Ki units. */
const looksBinary = (s: string) => s.slice(0, BINARY_PROBE).includes('\0');

/**
 * One file's difference as a phone gets it: hunks with 3 lines of context, each line " ", "+" or "-" then its text (cut
 * at 1000 characters with "…"). No original: a new file, all "+"; no current: a deleted one, all "-". Either side
 * binary or over 1 MiB, or a difference too slow to find: no hunks. Past 2000 lines in all (or 4 MiB of them), `cut`.
 */
export function phoneDiff(original: string | null, current: string | null): RemoteDiffBody {
  const before = original ?? '';
  const after = current ?? '';
  if (looksBinary(before) || looksBinary(after)) return { hunks: [], binary: true };
  if (tooLarge(before) || tooLarge(after)) return { hunks: [], large: true };
  const doc = unifiedDoc(before, after);
  if (!doc) return { hunks: [], large: true };
  // A file with CRLF endings: each line without its "\r", as the phone draws a line (one "\r" only: any other is the
  // line's own text).
  const text = doc.text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  const mark = { ctx: ' ', add: '+', del: '-' } as const;
  const hunks: RemoteDiffBody['hunks'] = [];
  let lines = 0;
  let bytes = 0;
  let cut = false;
  for (const h of hunksOf(doc, 3)) {
    const out: string[] = [];
    for (let i = h.from; i < h.to; i++) {
      const line = mark[doc.lines[i]!.kind] + clipChars(text[i] ?? '', LINE_CHARS);
      const size = Buffer.byteLength(JSON.stringify(line), 'utf8') + 1;
      if (lines === MAX_LINES || bytes + size > MAX_LINE_BYTES) { cut = true; break; }
      out.push(line);
      lines++;
      bytes += size;
    }
    if (out.length > 0) hunks.push({ old: h.oldStart, new: h.newStart, lines: out });
    if (cut) break;
  }
  return { hunks, ...(cut ? { cut: true as const } : {}) };
}

/** A file on disk as a diff reads it: its text (null: not there), or why it isn't shown. */
export interface ChangeFile { text: string | null; binary?: true; large?: true }
const BINARY: ChangeFile = { text: null, binary: true };
const LARGE: ChangeFile = { text: null, large: true };
const gone = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '');

/**
 * The flags a changed file is opened with: O_NOFOLLOW, and O_NONBLOCK beside it, so that a FIFO swapped in after the
 * file was looked at opens at once (and is refused as no regular file) instead of holding a thread until a writer
 * comes. Windows has neither (nor FIFOs reached by a path): there openNoFollow checks the handle against the name.
 */
const OPEN_FLAGS = constants.O_NOFOLLOW ? constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0) : 0;

/** `file` opened to read for a diff, never through a link in its last component, never waiting on a FIFO. */
export function openChangeFile(file: string): Promise<FileHandle> {
  return openNoFollow(file, OPEN_FLAGS);
}

/**
 * `rel` of repository `root` as it is on disk, read for a diff: refused unread (binary) when `rel` isn't a plain
 * relative path, when it is a symbolic link, a folder or anything but a regular file, when a folder on the way leads
 * out of the repository, or when what the open finds isn't the file looked at; never through a link (O_NOFOLLOW, and
 * the handle checked against the name where the system has none). Past 1 MiB it is large: by its size, unread, or
 * once a read finds it grew past it.
 */
export async function readChangeFile(root: string, rel: string): Promise<ChangeFile> {
  if (!isSafeRel(rel)) return BINARY;
  const file = join(root, rel);
  let named: BigIntStats;
  try { named = await lstat(file, { bigint: true }); } catch (e) {
    if (gone(e)) return { text: null };
    throw e;
  }
  if (!named.isFile()) return BINARY;
  let realRoot: string, realDir: string;
  try { [realRoot, realDir] = await Promise.all([realOutAsync(root), realOutAsync(dirname(file))]); } catch (e) {
    if (gone(e)) return { text: null };
    throw e;
  }
  if (!isInside(realRoot, realDir)) return BINARY;
  if (named.size > MAX_SIDE) return LARGE;
  let fh: FileHandle;
  try { fh = await openChangeFile(file); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // A link swapped in since it was looked at (EMLINK: some systems' O_NOFOLLOW answer).
    if (code === 'ELOOP' || code === 'EMLINK') return BINARY;
    if (gone(e)) return { text: null };
    throw e;
  }
  try {
    const held = await fh.stat({ bigint: true });
    if (!held.isFile() || held.ino !== named.ino || held.dev !== named.dev) return BINARY;
    if (held.size > MAX_SIDE) return LARGE;
    // Room for the file and one byte more: a file that grew since (Claude still writing it) gets more room, up to one
    // byte past the limit, which tells a file over it from one exactly at it.
    let buf = Buffer.allocUnsafe(Number(held.size) + 1);
    let n = 0;
    for (;;) {
      const { bytesRead } = await fh.read(buf, n, buf.length - n, n);
      if (bytesRead === 0) break;
      n += bytesRead;
      if (n < buf.length) continue;
      if (n > MAX_SIDE) return LARGE;
      const more = Buffer.allocUnsafe(Math.min(buf.length * 2, MAX_SIDE + 1));
      buf.copy(more, 0, 0, n);
      buf = more;
    }
    return { text: buf.toString('utf8', 0, n) };
  } finally {
    await fh.close();
  }
}

/** HEAD's side of a changed file as a diff reads it: its text, why it isn't shown, or that HEAD has no such path. */
export type HeadSide = { text: string } | { large: true } | { binary: true } | { absent: true };

/**
 * What git's show says (its last line, as runGit's error carries it, in the C locale gitEnv sets) when HEAD has no such
 * path, or no commit yet: a conflict deleted on this side, a file added in a repository not committed to yet.
 */
const NOT_AT_HEAD = /(?:^git show: |\n)fatal: (?:path '[^\n]*' (?:does not exist in|exists on disk, but not in) 'HEAD'|invalid object name 'HEAD'\.?)$/;

/** A commit id as git's status gives HEAD's (SHA-1 or SHA-256). */
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * `rel` as HEAD has it, through git's read-only show: past 1 MiB large (git is stopped there, nothing more buffered),
 * a NUL in its first 8 KiB binary, a path git would never print binary and unread, a path HEAD doesn't have (or an
 * unborn HEAD) absent. Any other failure (a timeout, a lost object, git missing) throws: a diff says the file couldn't
 * be read rather than show it with no old side. With HEAD's commit (`oid`, from the status), the blob's size is asked
 * first: git's show inflates a whole blob before printing any of it, so a deleted file of hundreds of MiB (no disk side
 * to stop it before) would cost that much for a show cut at 1 MiB. A size that can't be asked leaves it to the show.
 */
export async function readChangeHead(repo: string, rel: string, oid: string | null = null, run: typeof runGitBytes = runGitBytes): Promise<HeadSide> {
  if (!isRepoRel(rel)) return { binary: true };
  if (oid !== null && COMMIT_ID.test(oid)) {
    const size = await run(repo, ['cat-file', '-s', `${oid}:${rel}`]).then((b) => Number(b.toString('utf8').trim()), () => null);
    if (size !== null && size > MAX_SIDE) return { large: true };
  }
  let buf: Buffer;
  try {
    buf = await run(repo, ['show', ...SHOW_GUARDS, `HEAD:${rel}`], { maxBytes: MAX_SIDE });
  } catch (err) {
    if (err instanceof GitTooLarge) return { large: true };
    if (err instanceof Error && NOT_AT_HEAD.test(err.message)) return { absent: true };
    throw err;
  }
  if (buf.subarray(0, BINARY_PROBE).includes(0)) return { binary: true };
  return { text: buf.toString('utf8') };
}

/** Both sides of a changed file for its diff; `binary` or `large` when either isn't shown (nothing else read). */
export interface ChangeSides { original: string | null; current: string | null; binary?: true; large?: true }

/**
 * A changed file's two sides: the disk's (none for a deleted file) through readChangeFile, first, so that a link, a
 * folder or a file past 1 MiB there ends it with nothing read at HEAD; then HEAD's through `head` (readChangeHead), by
 * its old name for a rename, none for an untracked or added file nor for a path HEAD doesn't have (as Changes shows
 * them). HEAD that can't be read throws. A submodule is never read.
 */
export async function readChangeSides(row: ChangeRow, head: (repo: string, rel: string) => Promise<HeadSide> = readChangeHead): Promise<ChangeSides> {
  if (row.submodule) return { original: null, current: null, binary: true };
  let current: string | null = null;
  if (row.kind !== 'D') {
    const disk = await readChangeFile(row.repo, row.rel);
    if (disk.binary) return { original: null, current: null, binary: true };
    if (disk.large) return { original: null, current: null, large: true };
    current = disk.text;
  }
  if (row.kind === '?' || row.kind === 'A') return { original: null, current };
  const old = await head(row.repo, row.origRel ?? row.rel);
  if ('absent' in old) return { original: null, current };
  if ('binary' in old) return { original: null, current: null, binary: true };
  if ('large' in old) return { original: null, current: null, large: true };
  return { original: old.text, current };
}
