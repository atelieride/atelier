import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, toOut } from './cpath';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { insideProject, terminalCwd } from './fs/files';
import { entryInfo, renameEntry, saveFile } from './fs/write';
import { SINGLE_ROOT, WindowScope } from './window-scope';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { useMachinePlatform } from '../../tests/support/platform';

// Real files with native paths: the app's platform switch reads the machine's (win32 on Windows).
useMachinePlatform();

const tmp = (prefix: string) => toOut(realpathSync(mkdtempSync(join(tmpdir(), prefix))));

let root: string;
let outside: string;
let extra: string;
beforeEach(() => {
  root = tmp('atl-scope-');
  outside = tmp('atl-scope-out-');
  extra = tmp('atl-scope-extra-');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src', 'a.ts'), '');
  mkdirSync(join(root, '.git', 'x'), { recursive: true });
  writeFileSync(join(outside, 'secret.txt'), 'secret');
  symlinkSync(join(outside, 'secret.txt'), join(root, 'link-outside.txt'));
  symlinkSync(join(root, 'src', 'a.ts'), join(root, 'link-inside.ts'));
  mkdirSync(join(extra, 'sub'));
  mkdirSync(join(extra, '.git', 'x'), { recursive: true });
  writeFileSync(join(extra, 'a.ts'), '');
  symlinkSync(extra, join(root, 'to-extra'), 'junction');
  mkdirSync(root + '-twin', { recursive: true });
  writeFileSync(join(root + '-twin', 'x.ts'), '');
});

describe('with no extra folder', () => {
  test('every answer is today\'s', () => {
    const linked = join(outside, 'lnk');
    symlinkSync(root, linked, 'junction');
    const files = (r: string) => [
      join(r, 'src', 'a.ts'), join(outside, 'secret.txt'), join(r, 'link-outside.txt'), join(r, 'link-inside.ts'),
      join(r, 'src', '..', '..', 'x'), r, join(r, 'missing.ts'), join(r, '.git', 'x'), join(root + '-twin', 'x.ts'),
      join(r, 'to-extra', 'a.ts')
    ];
    for (const s of [SINGLE_ROOT, new WindowScope()]) {
      for (const primary of [root, linked]) {
        for (const p of files(primary)) {
          expect(s.inside(primary, p), p).toBe(insideProject(primary, p));
          expect(s.cwdIn(primary, dirname(p)), dirname(p)).toBe(terminalCwd(primary, dirname(p)));
          expect(s.cwdIn(primary, p), p).toBe(terminalCwd(primary, p));
          expect(s.rootFor(primary, p), p).toBe(primary);
        }
      }
    }
  });

  test('it never touches the disk', () => {
    const real = vi.fn((p: string) => p);
    const s = new WindowScope(real);
    for (const p of [join(root, 'src', 'a.ts'), join(outside, 'secret.txt'), join(root, 'missing.ts')]) s.rootFor(root, p);
    expect(real).not.toHaveBeenCalled();
  });
});

describe('with extra folders', () => {
  test('a path in an extra folder belongs to it', () => {
    const s = new WindowScope();
    s.set(root, [{ path: extra, color: 2 }]);
    expect(s.rootFor(root, join(extra, 'a.ts'))).toBe(extra);
    expect(s.inside(root, join(extra, 'a.ts'))).toBe(join(extra, 'a.ts'));
    expect(s.cwdIn(root, join(extra, 'sub'))).toBe(join(extra, 'sub'));
    expect(s.cwdIn(root, extra)).toBe(extra);
    expect(s.cwdIn(root, join(extra, '.git', 'x'))).toBeNull();
    expect(s.inside(root, join(outside, 'secret.txt'))).toBeNull();
    expect(s.cwdIn(root, outside)).toBeNull();
    expect(s.rootFor(root, join(root, 'src', 'a.ts'))).toBe(root);
    expect(s.inside(root, join(root, 'src', 'a.ts'))).toBe(join(root, 'src', 'a.ts'));
  });

  test('a link in the primary folder into an extra folder counts for the extra folder', () => {
    const s = new WindowScope();
    s.set(root, [{ path: extra, color: 2 }]);
    expect(s.rootFor(root, join(root, 'to-extra', 'a.ts'))).toBe(extra);
    expect(s.inside(root, join(root, 'to-extra', 'a.ts'))).toBe(join(extra, 'a.ts'));
  });

  test('a link is its own entry, as the writer acts on it: the folder holding the link decides', () => {
    symlinkSync(join(extra, 'a.ts'), join(root, 'link-extra.ts'));
    const s = new WindowScope();
    s.set(root, [{ path: extra, color: 2 }]);
    // The link to the extra folder, renamed or trashed as a link of the primary folder.
    expect(s.rootFor(root, join(root, 'to-extra'))).toBe(root);
    expect(entryInfo(s.rootFor(root, join(root, 'to-extra')), join(root, 'to-extra'))).toEqual({ kind: 'file', files: 1 });
    const renamed = renameEntry(s.rootFor(root, join(root, 'to-extra')), join(root, 'to-extra'), 'to-n8n');
    expect(renamed).toEqual({ path: join(root, 'to-n8n') });
    // A file link into another folder of the window: neither read nor saved as the window's through the link, as a link
    // out of the folder is today (the file itself is, through its own folder).
    expect(s.rootFor(root, join(root, 'link-extra.ts'))).toBe(root);
    expect(s.inside(root, join(root, 'link-extra.ts'))).toBeNull();
    expect(saveFile(s.rootFor(root, join(root, 'link-extra.ts')), join(root, 'link-extra.ts'), 'x', null, 'lf')).toEqual({ kind: 'error', reason: 'outside' });
    expect(s.inside(root, join(extra, 'a.ts'))).toBe(join(extra, 'a.ts'));
  });

  test('a new file under a linked folder belongs to the folder the link leads to', () => {
    const s = new WindowScope();
    s.set(root, [{ path: extra, color: 2 }]);
    expect(s.rootFor(root, join(root, 'to-extra', 'new.ts'))).toBe(extra);
    expect(s.rootFor(root, join(root, 'to-extra', 'new', 'f.ts'))).toBe(extra);
  });

  test('a folder of the window kept under a link\'s spelling is itself, and holds what is below it', () => {
    const spelled = join(outside, 'n8n');
    symlinkSync(extra, spelled, 'junction');
    const s = new WindowScope();
    s.set(root, [{ path: spelled, color: 2 }]);
    expect(s.rootFor(root, spelled)).toBe(spelled);
    expect(s.rootFor(root, join(spelled, 'a.ts'))).toBe(spelled);
    expect(s.inside(root, join(spelled, 'a.ts'))).toBe(join(extra, 'a.ts'));
    expect(s.cwdIn(root, spelled)).toBe(spelled);
  });

  test('a missing path goes by its spelling', () => {
    const s = new WindowScope();
    s.set(root, [{ path: extra, color: 2 }]);
    expect(s.rootFor(root, join(extra, 'new', 'f.ts'))).toBe(extra);
    expect(s.rootFor(root, join(root, 'new.ts'))).toBe(root);
    expect(s.rootFor(root, join(outside, 'nowhere', 'x'))).toBe(root);
  });

  test('the deepest folder wins', () => {
    mkdirSync(join(outside, 'deep'));
    writeFileSync(join(outside, 'deep', 'f'), '');
    const s = new WindowScope();
    s.set(root, [{ path: outside, color: 2 }, { path: join(outside, 'deep'), color: 3 }]);
    expect(s.rootFor(root, join(outside, 'deep', 'f'))).toBe(join(outside, 'deep'));
    expect(s.rootFor(root, join(outside, 'secret.txt'))).toBe(outside);
  });

  test('removing a folder takes its files out at once and tells listeners', () => {
    const s = new WindowScope();
    const heard = vi.fn();
    const off = s.onChange(heard);
    s.set(root, [{ path: extra, color: 2 }]);
    s.set(root, []);
    expect(s.inside(root, join(extra, 'a.ts'))).toBeNull();
    expect(s.cwdIn(root, join(extra, 'sub'))).toBeNull();
    expect(heard.mock.calls).toEqual([[root], [root]]);
    s.set(root, []);
    expect(heard).toHaveBeenCalledTimes(2);
    off();
    s.set(root, [{ path: extra, color: 2 }]);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  test('match: the window\'s folders as main keeps them, and nothing else', () => {
    const s = new WindowScope();
    s.set(root, [{ path: extra, color: 2 }]);
    expect(s.match(root, root)).toBe(root);
    expect(s.match(root, root + '/')).toBe(root);
    expect(s.match(root, extra + '/')).toBe(extra);
    expect(s.match(root, outside)).toBeNull();
    expect(s.match(outside, extra)).toBeNull();
    expect(SINGLE_ROOT.match(root, root + '/')).toBe(root);
    expect(SINGLE_ROOT.match(root, extra)).toBeNull();
  });

  test('match: a Windows folder spelled in another case or with a trailing separator is the same, given as kept', () => {
    initPlatform('win32');
    try {
      const s = new WindowScope(() => null);
      s.set('C:/p', [{ path: 'D:/x', color: 2 }]);
      expect(s.match('C:/p', 'c:/P/')).toBe('C:/p');
      expect(s.match('C:/p', 'd:/X')).toBe('D:/x');
      expect(s.match('C:/p', 'C:/q')).toBeNull();
    } finally {
      resetPlatformForTests();
    }
  });

  test('roots, extras and forget', () => {
    const s = new WindowScope();
    const heard = vi.fn();
    s.onChange(heard);
    expect(s.roots(root)).toEqual([root]);
    expect(s.extras(root)).toEqual([]);
    s.set(root, [{ path: extra, color: 2 }]);
    expect(s.roots(root)).toEqual([root, extra]);
    expect(s.extras(root)).toEqual([{ path: extra, color: 2 }]);
    s.forget(root);
    expect(s.roots(root)).toEqual([root]);
    expect(heard).toHaveBeenCalledTimes(2);
    s.forget(root);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  test('the folders\' real paths are read once, and again only while one is missing or after a refresh', () => {
    let present = false;
    const gone = join(outside, 'gone');
    const real = vi.fn((p: string) => (p === gone && !present ? null : realpathSync(p === gone ? outside : p)));
    const s = new WindowScope(real);
    s.set(root, [{ path: extra, color: 2 }, { path: gone, color: 3 }]);
    const reads = (p: string) => real.mock.calls.filter(([x]) => x === p).length;
    // A file one folder down: placing it reads its own folder, never the window's folders themselves.
    const file = join(extra, 'sub', 'x.ts');
    for (let i = 0; i < 3; i++) expect(s.rootFor(root, file)).toBe(extra);
    expect(reads(root)).toBe(1);
    expect(reads(extra)).toBe(1);
    expect(reads(gone)).toBe(4);
    present = true;
    s.rootFor(root, file);
    s.rootFor(root, file);
    expect(reads(gone)).toBe(5);
    s.refresh(root);
    expect(reads(extra)).toBe(2);
    expect(reads(root)).toBe(2);
  });
});
