import { mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { join, realOut, toOut } from './cpath';
import { createEntry, renameEntry, trashEntry } from './fs/write';
import { mediaReach } from './media-protocol';
import { WindowScope } from './window-scope';
import { useMachinePlatform } from '../../tests/support/platform';

// A window's extra folders at main's boundaries, past what each module's own tests pin: a folder of the window is never
// a target itself, and a removed folder reaches nothing at once. Real folders: the machine's platform (Windows: main's
// canonical C:/ paths).

useMachinePlatform();

function world() {
  const mk = (n: string) => toOut(realpathSync(mkdtempSync(join(tmpdir(), n))));
  const primary = mk('atl-sec-p-');
  const extra = mk('atl-sec-x-');
  writeFileSync(join(extra, 'a.md'), 'a');
  writeFileSync(join(extra, 'v.mp4'), 'v');
  mkdirSync(join(extra, 'sub'));
  mkdirSync(join(extra, '.git'));
  const scope = new WindowScope();
  scope.set(primary, [{ path: extra, color: 2 }]);
  return { primary, extra, scope };
}

test('every folder of the window is refused as a rename or trash target, and an extra folder\'s .git too; its files are not', async () => {
  const { primary, extra, scope } = world();
  const trashed: string[] = [];
  const trash = async (p: string) => { trashed.push(p); };
  const at = (p: string) => scope.rootFor(primary, p);
  for (const root of [primary, extra]) {
    expect(renameEntry(at(root), root, 'renamed')).toHaveProperty('error');
    expect(await trashEntry(at(root), root, trash)).toHaveProperty('error');
  }
  expect(await trashEntry(at(join(extra, '.git')), join(extra, '.git'), trash)).toHaveProperty('error');
  expect(createEntry(at(join(extra, '.git')), join(extra, '.git'), 'x', 'file')).toHaveProperty('error');
  expect(trashed).toEqual([]);
  expect(await trashEntry(at(join(extra, 'a.md')), join(extra, 'a.md'), trash)).toEqual({ ok: true });
  // The writer hands the Trash the file's real path (Windows: its real case and long names).
  expect(trashed).toEqual([realOut(join(extra, 'a.md'))]);
});

test('removal revokes at once: reading, writing, media and starting a process in the folder', () => {
  const { primary, extra, scope } = world();
  const reach = mediaReach(scope, () => () => null);
  let n = 0;
  const can = () => ({
    read: scope.inside(primary, join(extra, 'a.md')) !== null,
    write: !('error' in createEntry(scope.rootFor(primary, join(extra, 'sub')), join(extra, 'sub'), `new-${++n}.md`, 'file')),
    media: reach(primary, join(extra, 'v.mp4')) !== null,
    start: scope.cwdIn(primary, join(extra, 'sub')) !== null
  });
  expect(can()).toEqual({ read: true, write: true, media: true, start: true });
  scope.set(primary, []);
  expect(can()).toEqual({ read: false, write: false, media: false, start: false });
  // Only the write made while the folder was the window's.
  expect(readdirSync(join(extra, 'sub'))).toEqual(['new-1.md']);
});
