import { afterEach, describe, expect, test } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { MAX_EXTRA_FOLDERS } from '@shared/folders';
import { PROJECT_COLOR_COUNT } from '@shared/project-color';
import { checkAdd, pickFolderColor, type AddCandidate } from './window-folders';

afterEach(() => resetPlatformForTests());

const base: AddCandidate = { primaryReal: '/w/p', extras: [], real: '/data/n8n', home: '/Users/u' };
const at = (o: Partial<AddCandidate>) => checkAdd({ ...base, ...o });

describe('checkAdd', () => {
  test('a folder outside the window is added, absorbing nothing', () => {
    expect(at({})).toEqual({ ok: true, absorbed: [] });
  });

  test('by the window\'s spelling too, as ui-state keeps them: a link inside the window\'s folder or an extra one is in the window already; one holding an extra by its spelling takes it in', () => {
    // /w/p/vendor is a link to /data/vendor: elsewhere on the disk, but shown inside the window's own folder.
    expect(at({ real: '/data/vendor', spelled: { primary: '/w/p', path: '/w/p/vendor' } })).toEqual({ ok: false, reason: 'inside-window', inside: '/w/p' });
    expect(at({ real: '/data/vendor', spelled: { primary: '/w/p', path: '/w' } })).toEqual({ ok: false, reason: 'holds-primary' });
    const extras = [{ path: '/x/lib', real: '/x/lib' }];
    expect(at({ extras, real: '/data/sub', spelled: { primary: '/w/p', path: '/x/lib/sub' } })).toEqual({ ok: false, reason: 'inside-window', inside: '/x/lib' });
    // /y/tools/lib is a link to /x/lib, the window's extra: adding /y/tools takes it in by its spelling.
    expect(at({ extras: [{ path: '/y/tools/lib', real: '/x/lib' }], real: '/y/tools', spelled: { primary: '/w/p', path: '/y/tools' } })).toEqual({ ok: true, absorbed: ['/y/tools/lib'] });
  });

  test('a path that is no folder (or no longer there) is refused', () => {
    expect(at({ real: null })).toEqual({ ok: false, reason: 'not-a-folder' });
  });

  test('the disk itself is refused', () => {
    expect(at({ real: '/' })).toEqual({ ok: false, reason: 'disk-root' });
  });

  test('the home folder itself is refused; a folder below it is fine', () => {
    expect(at({ real: '/Users/u' })).toEqual({ ok: false, reason: 'home' });
    expect(at({ real: '/Users/u/' })).toEqual({ ok: false, reason: 'home' });
    expect(at({ real: '/Users/u/code' })).toEqual({ ok: true, absorbed: [] });
  });

  test('a folder in a .git folder is refused, at any depth', () => {
    expect(at({ real: '/data/n8n/.git' })).toEqual({ ok: false, reason: 'in-git' });
    expect(at({ real: '/data/n8n/.git/hooks' })).toEqual({ ok: false, reason: 'in-git' });
    expect(at({ real: '/data/n8n/.GIT/x' })).toEqual({ ok: false, reason: 'in-git' });
  });

  test('the window’s own folder, or one inside it, is already in the window', () => {
    expect(at({ real: '/w/p' })).toEqual({ ok: false, reason: 'inside-window', inside: '/w/p' });
    expect(at({ real: '/w/p/src' })).toEqual({ ok: false, reason: 'inside-window', inside: '/w/p' });
  });

  test('an extra folder, or one inside it, is already in the window: the folder named as the window keeps it', () => {
    const extras = [{ path: '/links/n8n', real: '/data/n8n' }];
    expect(at({ extras, real: '/data/n8n' })).toEqual({ ok: false, reason: 'inside-window', inside: '/links/n8n' });
    expect(at({ extras, real: '/data/n8n/nodes' })).toEqual({ ok: false, reason: 'inside-window', inside: '/links/n8n' });
  });

  test('a missing extra folder back at its own path is the same folder', () => {
    expect(at({ extras: [{ path: '/data/n8n', real: null }], real: '/data/n8n' })).toEqual({ ok: false, reason: 'inside-window', inside: '/data/n8n' });
  });

  test('a folder holding the window’s own folder is refused', () => {
    expect(at({ real: '/w' })).toEqual({ ok: false, reason: 'holds-primary' });
  });

  test('a folder holding extra folders absorbs them', () => {
    const extras = [{ path: '/data/a', real: '/data/a' }, { path: '/elsewhere', real: '/elsewhere' }, { path: '/data/b/c', real: '/data/b/c' }];
    expect(at({ extras, real: '/data' })).toEqual({ ok: true, absorbed: ['/data/a', '/data/b/c'] });
  });

  test(`${MAX_EXTRA_FOLDERS} extra folders already: refused, unless the new one absorbs some`, () => {
    const extras = Array.from({ length: MAX_EXTRA_FOLDERS }, (_, i) => ({ path: `/f/${i}`, real: `/f/${i}` }));
    expect(at({ extras, real: '/g' })).toEqual({ ok: false, reason: 'too-many' });
    expect(at({ extras, real: '/f' })).toEqual({ ok: true, absorbed: extras.map((e) => e.path) });
  });

  test('Windows: any case and either separator; the drive itself is the disk root', () => {
    initPlatform('win32');
    const win: AddCandidate = { primaryReal: 'C:/Work/p', extras: [{ path: 'D:/Data/n8n', real: 'D:/Data/n8n' }], real: 'd:\\data\\N8N\\nodes', home: 'C:/Users/u' };
    expect(checkAdd(win)).toEqual({ ok: false, reason: 'inside-window', inside: 'D:/Data/n8n' });
    expect(checkAdd({ ...win, real: 'D:\\' })).toEqual({ ok: false, reason: 'disk-root' });
    expect(checkAdd({ ...win, real: 'c:\\users\\U' })).toEqual({ ok: false, reason: 'home' });
    expect(checkAdd({ ...win, real: 'C:\\work' })).toEqual({ ok: false, reason: 'holds-primary' });
    expect(checkAdd({ ...win, real: 'E:\\x\\GIT~1' })).toEqual({ ok: false, reason: 'in-git' });
    expect(checkAdd({ ...win, real: 'E:\\x' })).toEqual({ ok: true, absorbed: [] });
  });
});

describe('pickFolderColor', () => {
  // By number, as workspaces pick theirs: neighbouring numbers are hues far apart.
  test('the first color worn by neither the window nor its folders', () => {
    expect(pickFolderColor(1, [2])).toBe(3);
    expect(pickFolderColor(9, [6])).toBe(1);
  });

  test('every color worn: the least worn, the lowest number on a tie', () => {
    const all = Array.from({ length: PROJECT_COLOR_COUNT }, (_, i) => i + 1);
    expect(pickFolderColor(1, all.slice(1))).toBe(1);
    expect(pickFolderColor(1, [...all.slice(1), 1, 2])).toBe(3);
  });
});
