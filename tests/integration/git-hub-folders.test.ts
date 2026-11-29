// The folder pickers' folders come from what each repository says, kept per repository: a picker opened right after a
// folder was made lists it (the watcher's event drops what that repository said, at once), and so does one opened after
// a .gitignore changed or after the OS dropped events; with no event, the kept answer stands.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, vi } from 'vitest';

/**
 * The project watchers GitHub starts: silent, only the test reports what the OS would (the real events would come at
 * their own time and drop the kept answers on their own).
 */
const watchers = vi.hoisted(() => [] as { dir: string; fire: (ev: string, file: string | null) => void }[]);
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  const watch = (dir: string, _o: object, cb: (ev: string, file: string | null) => void) => {
    watchers.push({ dir: String(dir), fire: cb });
    const silent = { on: () => silent, close: () => {} };
    return silent;
  };
  return { ...fs, watch };
});

import { IPC } from '../../src/shared/api';
import { posixTest } from '../support/platform';
import { GitHub } from '../../src/main/git-hub';
import { commit, git } from '../support/git-fixture';

const until = async (ok: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 50)); }
};

const closers: (() => void)[] = [];
afterEach(() => { for (const close of closers.splice(0)) close(); });

async function opened() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'atl-ghfo-')));
  git(root, 'init', '-q', '-b', 'main');
  commit(root, 'first', { 'a.ts': '1\n' });
  const h = new GitHub({ request: vi.fn(async () => ({})) } as never);
  let close: (() => void) | null = null;
  let heard = false;
  const wc = { id: 1, isDestroyed: () => false, send: (ch: string) => { if (ch === IPC.evGit) heard = true; }, once: (_e: string, cb: () => void) => { close = cb; } };
  watchers.length = 0;
  h.open(root, wc as never);
  closers.push(() => close?.());
  await until(() => heard);
  const fire = (ev: string, file: string | null) => { for (const w of watchers) if (w.dir === root) w.fire(ev, file); };
  const rels = async () => (await h.folderIndex(root)).map((f) => f.rel).sort();
  return { root, fire, rels };
}

// POSIX: POSIX path fixtures.
posixTest('a folder made, a .gitignore changed, events dropped: the next picker lists the folders as they are now', async () => {
  const { root, fire, rels } = await opened();
  expect(await rels()).toEqual([]);

  // Nothing heard: the kept answer.
  mkdirSync(join(root, 'later'));
  expect(await rels()).toEqual([]);
  fire('rename', 'later');
  expect(await rels()).toEqual(['later']);

  writeFileSync(join(root, '.gitignore'), 'later/\n');
  fire('change', '.gitignore');
  expect(await rels()).toEqual([]);

  mkdirSync(join(root, 'again'));
  fire('rename', null);
  expect(await rels()).toEqual(['again']);
});
