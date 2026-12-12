import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { beforeEach, describe, expect, test } from 'vitest';
import type { FolderEntry, FolderInfo } from '@shared/folders';
import { join, toOut } from './cpath';
import { WindowFolders, UNDO_MS } from './folders-service';
import { WindowScope } from './window-scope';
import { useMachinePlatform } from '../../tests/support/platform';

useMachinePlatform();

const tmp = (prefix: string) => toOut(realpathSync(mkdtempSync(join(tmpdir(), prefix))));
const realOrNull = (p: string) => { try { return toOut(realpathSync(p)); } catch { return null; } };

let primary: string;
let extra: string;
let other: string;
let stored: Record<string, FolderEntry[]>;
let emitted: { primary: string; list: FolderInfo[] }[];
let dropped: { primary: string; path: string; real: string | null }[];
let scope: WindowScope;
let clock: number;
let folders: WindowFolders;

function make() {
  scope = new WindowScope();
  folders = new WindowFolders({
    stored: () => stored,
    store: (map) => { stored = map; },
    scope,
    real: realOrNull,
    isDir: (p) => { try { return statSync(p).isDirectory(); } catch { return false; } },
    home: toOut(realpathSync(tmpdir())),
    windowColor: () => 1,
    emit: (p, list) => { emitted.push({ primary: p, list }); },
    dropped: (p, f) => { dropped.push({ primary: p, ...f }); },
    now: () => clock
  });
}

beforeEach(() => {
  primary = tmp('atl-wf-p-');
  extra = tmp('atl-wf-x-');
  other = tmp('atl-wf-o-');
  writeFileSync(join(extra, 'a.ts'), '');
  stored = {};
  emitted = [];
  dropped = [];
  clock = 1000;
  make();
});

describe('WindowFolders', () => {
  test('a window with no extra folder: nothing in the scope, nothing to show', () => {
    folders.restore(primary);
    expect(folders.info(primary)).toEqual([]);
    expect(scope.extras(primary)).toEqual([]);
    expect(emitted).toEqual([]);
  });

  test('restore puts the saved folders into the window, a missing one listed as missing', () => {
    const gone = join(other, 'unmounted');
    stored = { [primary]: [{ path: extra, color: 4 }, { path: gone, color: 5 }] };
    folders.restore(primary);
    expect(scope.rootFor(primary, join(extra, 'a.ts'))).toBe(extra);
    expect(folders.info(primary)).toEqual([
      { path: extra, realPath: extra, name: extra.split(/[\\/]/).pop(), color: 4 },
      { path: gone, realPath: gone, name: 'unmounted', color: 5, missing: true }
    ]);
    expect(stored[primary]).toHaveLength(2);
  });

  test('restore drops a saved folder that is now a file, inside the window, or holding it, and saves that', () => {
    const file = join(other, 'was-a-folder');
    writeFileSync(file, '');
    mkdirSync(join(primary, 'src'));
    stored = { [primary]: [{ path: extra, color: 4 }, { path: file, color: 5 }, { path: join(primary, 'src'), color: 6 }] };
    folders.restore(primary);
    expect(folders.info(primary).map((f) => f.path)).toEqual([extra]);
    expect(stored[primary]).toEqual([{ path: extra, color: 4 }]);
  });

  test('restore drops a folder whose real path is another folder of the window', () => {
    const link = join(other, 'to-extra');
    symlinkSync(extra, link);
    stored = { [primary]: [{ path: extra, color: 4 }, { path: link, color: 5 }] };
    folders.restore(primary);
    expect(folders.info(primary).map((f) => f.path)).toEqual([extra]);
  });

  test('add: a link inside the window\'s folder, to a folder elsewhere, is in the window already (it would not load again)', () => {
    folders.restore(primary);
    const link = join(primary, 'vendor');
    symlinkSync(extra, link);
    expect(folders.add(primary, link)).toMatchObject({ ok: false, reason: 'inside-window' });
    expect(stored).toEqual({});
  });

  test('dropSaved: a closed window\'s saved list loses a folder (its things moved out meanwhile); nothing told, no Undo', () => {
    stored = { [primary]: [{ path: extra, color: 4 }, { path: other, color: 5 }] };
    folders.restore(primary);
    folders.forget(primary);
    expect(folders.remove(primary, extra)).toEqual({ ok: false });
    folders.dropSaved(primary, extra);
    expect(stored).toEqual({ [primary]: [{ path: other, color: 5 }] });
    expect(emitted).toEqual([]);
    folders.dropSaved(primary, other);
    expect(stored).toEqual({});
  });

  test('add: the folder joins the window with a color of its own, saved and told', () => {
    folders.restore(primary);
    const r = folders.add(primary, extra);
    expect(r).toEqual({ ok: true, folder: { path: extra, realPath: extra, name: extra.split(/[\\/]/).pop(), color: 2 }, absorbed: [] });
    expect(stored).toEqual({ [primary]: [{ path: extra, color: 2 }] });
    expect(scope.inside(primary, join(extra, 'a.ts'))).not.toBeNull();
    expect(emitted).toEqual([{ primary, list: folders.info(primary) }]);
  });

  test('add: refused folders change nothing and say why, by name', () => {
    folders.restore(primary);
    mkdirSync(join(primary, 'src'));
    expect(folders.add(primary, join(primary, 'src'))).toEqual({ ok: false, reason: 'inside-window', inside: primary.split(/[\\/]/).pop() });
    expect(folders.add(primary, join(other, 'nothing'))).toEqual({ ok: false, reason: 'not-a-folder' });
    expect(stored).toEqual({});
    expect(emitted).toEqual([]);
  });

  test('a missing folder that comes back (a volume mounted): the next check shows it again and the scope\'s listeners hear it; one that goes missing, the same', () => {
    const later = join(other, 'vol');
    stored = { [primary]: [{ path: later, color: 3 }] };
    folders.restore(primary);
    expect(folders.info(primary)[0]).toMatchObject({ missing: true });
    const heard: string[] = [];
    scope.onChange((p) => heard.push(p));
    expect(folders.recheck(primary)).toBe(false);
    expect(emitted).toEqual([]);
    mkdirSync(later);
    writeFileSync(join(later, 'a.ts'), '');
    expect(folders.recheck(primary)).toBe(true);
    expect(emitted.at(-1)!.list[0]).not.toHaveProperty('missing');
    expect(heard).toEqual([primary]);
    expect(scope.inside(primary, join(later, 'a.ts'))).toBe(join(realpathSync(later), 'a.ts'));
    // Nothing changed since: nothing said.
    expect(folders.recheck(primary)).toBe(false);
    rmSync(later, { recursive: true });
    expect(folders.recheck(primary)).toBe(true);
    expect(emitted.at(-1)!.list[0]).toMatchObject({ missing: true });
    expect(heard).toEqual([primary, primary]);
  });

  test('absorbs: the extra folders an add would take in (inside the one added), with nothing changed', () => {
    mkdirSync(join(extra, 'api'));
    folders.restore(primary);
    expect(folders.add(primary, join(extra, 'api'))).toMatchObject({ ok: true });
    stored = {};
    emitted.length = 0;
    expect(folders.absorbs(primary, extra)).toEqual(['api']);
    expect(folders.absorbs(primary, join(extra, 'api'))).toEqual([]);
    expect(stored).toEqual({});
    expect(emitted).toEqual([]);
  });

  test('refusal: what add would answer, with nothing changed (a move asks before it adds)', () => {
    folders.restore(primary);
    mkdirSync(join(primary, 'src'));
    expect(folders.refusal(primary, join(primary, 'src'))).toBe('inside-window');
    expect(folders.refusal(extra, primary)).toBe(null);
    expect(folders.refusal(join(primary, 'src'), primary)).toBe('holds-primary');
    expect(folders.refusal(primary, extra)).toBe(null);
    expect(stored).toEqual({});
    expect(emitted).toEqual([]);
    expect(scope.extras(primary)).toEqual([]);
  });

  test('add: a folder holding an extra folder absorbs it', () => {
    const inner = join(other, 'inner');
    mkdirSync(inner);
    folders.restore(primary);
    folders.add(primary, inner);
    const r = folders.add(primary, other);
    expect(r).toMatchObject({ ok: true, absorbed: ['inner'] });
    expect(folders.info(primary).map((f) => f.path)).toEqual([other]);
    // Its files are still the window's: nothing of it is dropped.
    expect(dropped).toEqual([]);
  });

  test('remove: reach ends at once, the change is saved and told, and Undo brings it back with its color', () => {
    folders.restore(primary);
    folders.add(primary, extra);
    emitted = [];
    const r = folders.remove(primary, extra);
    expect(r).toMatchObject({ ok: true });
    expect(scope.inside(primary, join(extra, 'a.ts'))).toBeNull();
    expect(stored).toEqual({});
    expect(emitted).toEqual([{ primary, list: [] }]);
    // What held its files (tabs, pop-outs) is told, with the folder's real path too.
    expect(dropped).toEqual([{ primary, path: extra, real: extra }]);
    const back = folders.undo(primary, (r as { undo: string }).undo);
    expect(back).toMatchObject({ ok: true, folder: { path: extra, color: 2 } });
    expect(scope.inside(primary, join(extra, 'a.ts'))).not.toBeNull();
  });

  test('Undo works once, for its window, within its time', () => {
    folders.restore(primary);
    folders.add(primary, extra);
    const { undo } = folders.remove(primary, extra) as { undo: string };
    expect(folders.undo(other, undo)).toBeNull();
    clock += UNDO_MS + 1;
    expect(folders.undo(primary, undo)).toBeNull();
    folders.add(primary, extra);
    const second = (folders.remove(primary, extra) as { undo: string }).undo;
    expect(folders.undo(primary, second)).toMatchObject({ ok: true });
    expect(folders.undo(primary, second)).toBeNull();
  });

  test('remove: the window’s own folder, or a folder it doesn’t hold, is refused', () => {
    folders.restore(primary);
    expect(folders.remove(primary, primary)).toEqual({ ok: false });
    expect(folders.remove(primary, extra)).toEqual({ ok: false });
  });

  test('recolor changes one folder’s color, saved and told', () => {
    folders.restore(primary);
    folders.add(primary, extra);
    expect(folders.recolor(primary, extra, 9)).toBe(true);
    expect(stored[primary]).toEqual([{ path: extra, color: 9 }]);
    expect(folders.info(primary)[0]!.color).toBe(9);
    expect(folders.recolor(primary, other, 9)).toBe(false);
  });

  test('forget empties the window’s scope but keeps its folders for the next time it opens', () => {
    folders.restore(primary);
    folders.add(primary, extra);
    folders.forget(primary);
    expect(scope.extras(primary)).toEqual([]);
    // Closing the window drops nothing: its tabs come back with it.
    expect(dropped).toEqual([]);
    expect(stored[primary]).toEqual([{ path: extra, color: 2 }]);
    folders.restore(primary);
    expect(scope.extras(primary)).toHaveLength(1);
  });

  test('another window’s folders are left alone', () => {
    stored = { [other]: [{ path: extra, color: 3 }] };
    folders.restore(primary);
    const mine = tmp('atl-wf-m-');
    folders.add(primary, mine);
    expect(stored[other]).toEqual([{ path: extra, color: 3 }]);
  });

  test('a folder that went missing and came back is found again', () => {
    stored = { [primary]: [{ path: extra, color: 4 }] };
    const away = `${extra}-away`;
    renameSync(extra, away);
    folders.restore(primary);
    expect(folders.info(primary)[0]!.missing).toBe(true);
    renameSync(away, extra);
    expect(folders.info(primary)[0]!.missing).toBeUndefined();
    expect(scope.rootFor(primary, join(extra, 'a.ts'))).toBe(extra);
    rmSync(extra, { recursive: true, force: true });
  });
});
