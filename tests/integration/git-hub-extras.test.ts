// A window's extra folders in Source Control: their repositories are found, read and watched as the primary's are,
// and join the same project (one list of working trees, one snapshot). A folder removed takes its repositories and its
// watcher with it; a repository of an extra folder can be hidden by its own path. The phone's "ready" still waits for
// the primary folder alone. Real folders, real git: POSIX only, as the other GitHub tests on real folders.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, vi } from 'vitest';

/** The watchers GitHub starts, by folder, and whether each was closed. */
const watchers = vi.hoisted(() => [] as { dir: string; closed: boolean }[]);
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const watch = (dir: string, o: object, cb: (ev: string, file: string | null) => void) => {
    const w = fs.watch(dir, o, cb);
    const entry = { dir: String(dir), closed: false };
    watchers.push(entry);
    const close = w.close.bind(w);
    w.close = () => { entry.closed = true; close(); };
    return w;
  };
  return { ...fs, watch };
});

import { IPC } from '../../src/shared/api';
import type { RepoStatus } from '../../src/shared/git';
import { GitHub } from '../../src/main/git-hub';
import * as repos from '../../src/main/git/repos';
import * as service from '../../src/main/git/service';
import { posixTest as test } from '../support/platform';
import { commit, git } from '../support/git-fixture';

const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'atl-ghx-')));
function repoAt(dir: string): string {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, 'first', { 'a.ts': '1\n' });
  return dir;
}

const until = async (ok: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 50)); }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const closers: (() => void)[] = [];
afterEach(() => { for (const close of closers.splice(0)) close(); vi.restoreAllMocks(); watchers.splice(0); });

function open(root: string, hidden: string[] = []) {
  const sent: RepoStatus[][] = [];
  const files: string[][] = [];
  let gone: (() => void) | null = null;
  const wc = {
    id: Math.random(), isDestroyed: () => false,
    send: (ch: string, payload: unknown) => {
      if (ch === IPC.evGit) sent.push(payload as RepoStatus[]);
      if (ch === IPC.evFsChanged) files.push(payload as string[]);
    },
    once: (_ev: string, cb: () => void) => { gone = cb; }
  };
  const h = new GitHub({ request: vi.fn(async () => ({})) } as never, { depth: () => 3, hidden: () => hidden });
  const changed: string[] = [];
  h.onFilesChanged = (root) => { changed.push(root); };
  h.open(root, wc as never);
  closers.push(() => gone?.());
  return { h, sent, files, changed };
}

const shown = (h: GitHub, key: string, repo: string) => !!h.info(key)?.repos.includes(repo) && !!h.info(key)?.status.get(repo);
const left = (h: GitHub, key: string, repo: string) => !h.info(key)?.repos.includes(repo) && !h.info(key)?.discovered.includes(repo) && !h.info(key)?.status.has(repo);

test('an extra folder\'s repositories join the window\'s: found, read, in the snapshot; its roots listed', async () => {
  const p = repoAt(join(folder(), 'app'));
  const xRoot = folder();
  const n8n = repoAt(join(xRoot, 'n8n'));
  const { h, sent } = open(p);
  await until(() => shown(h, p, p));
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  await until(() => shown(h, p, n8n));
  expect(h.info(p)?.roots).toEqual([{ path: p, real: p }, { path: xRoot, real: xRoot }]);
  await until(() => (sent.at(-1) ?? []).some((s) => s.root === n8n));
  expect(h.info(p)?.discovered).toEqual([p, n8n]);
});

test('a file changed in an extra folder reaches the windows and Find in Files (by the window\'s own root); a commit there reads its status', async () => {
  const p = repoAt(join(folder(), 'app'));
  const xRoot = folder();
  const n8n = repoAt(join(xRoot, 'n8n'));
  const { h, files, changed } = open(p);
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  await until(() => shown(h, p, n8n) && shown(h, p, p));
  await sleep(400);
  writeFileSync(join(n8n, 'b.ts'), 'new\n');
  await until(() => files.some((f) => f.includes(join(n8n, 'b.ts'))));
  await until(() => changed.includes(p));
  await until(() => !!h.info(p)?.status.get(n8n)?.changes.some((c) => c.rel === 'b.ts'));
});

test('an extra folder removed: its repositories leave at once, its watcher closes, its changes are no longer heard', async () => {
  const p = repoAt(join(folder(), 'app'));
  const xRoot = folder();
  const n8n = repoAt(join(xRoot, 'n8n'));
  const { h, sent, files } = open(p);
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  await until(() => shown(h, p, n8n));
  expect(watchers.some((w) => w.dir === xRoot && !w.closed)).toBe(true);
  h.setExtras(p, []);
  expect(left(h, p, n8n)).toBe(true);
  expect(h.info(p)?.roots).toEqual([{ path: p, real: p }]);
  expect(watchers.filter((w) => w.dir === xRoot).every((w) => w.closed)).toBe(true);
  await until(() => !(sent.at(-1) ?? []).some((s) => s.root === n8n));
  const heard = files.length;
  writeFileSync(join(n8n, 'c.ts'), 'x\n');
  await sleep(800);
  expect(files.slice(heard).flat().some((f) => f.startsWith(xRoot))).toBe(false);
  expect(left(h, p, n8n)).toBe(true);
});

test('a missing extra folder gets no unit; an extra folder the same as before changes nothing', async () => {
  const p = repoAt(join(folder(), 'app'));
  const xRoot = folder();
  const { h } = open(p);
  await until(() => shown(h, p, p));
  h.setExtras(p, [{ path: join(xRoot, 'gone'), real: null }]);
  expect(h.info(p)?.roots).toEqual([{ path: p, real: p }]);
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  const n = watchers.length;
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  expect(watchers.length).toBe(n);
});

test('a repository of an extra folder hidden by its own path never shows; the folder\'s others do', async () => {
  const p = repoAt(join(folder(), 'app'));
  const xRoot = folder();
  const n8n = repoAt(join(xRoot, 'n8n'));
  const tools = repoAt(join(xRoot, 'tools'));
  const { h } = open(p, [n8n]);
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  await until(() => shown(h, p, tools));
  await sleep(300);
  expect(left(h, p, n8n)).toBe(true);
  expect(h.info(p)?.hiddenAt).toContain(n8n);
});

test('ready waits for the primary folder alone: an extra folder still being looked through doesn\'t hold it', async () => {
  const p = repoAt(join(folder(), 'app'));
  const xRoot = folder();
  repoAt(join(xRoot, 'n8n'));
  const real = repos.discoverRepos;
  vi.spyOn(repos, 'discoverRepos').mockImplementation((root, o) => (root === xRoot ? new Promise(() => {}) : real(root, o)));
  const { h } = open(p);
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  await until(() => h.ready(p));
  expect(h.info(p)?.discovered).toEqual([p]);
});

test('ready waits for the primary folder alone: an extra folder\'s repository not read yet doesn\'t hold it', async () => {
  const p = repoAt(join(folder(), 'app'));
  const xRoot = folder();
  const n8n = repoAt(join(xRoot, 'n8n'));
  const real = service.readRepoStatus;
  vi.spyOn(service, 'readRepoStatus').mockImplementation((root, ...rest) => (root === n8n ? new Promise(() => {}) : real(root, ...rest)));
  const { h } = open(p);
  h.setExtras(p, [{ path: xRoot, real: xRoot }]);
  await until(() => !!h.info(p)?.repos.includes(n8n) && h.info(p)!.status.has(p));
  await until(() => h.ready(p));
  expect(h.info(p)?.status.has(n8n)).toBe(false);
});
