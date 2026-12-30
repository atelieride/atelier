import { afterEach, describe, expect, it } from 'vitest';
import type { FolderInfo } from '@shared/folders';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { took } from '../../../tests/support/in-time';
import { atOnce } from './bits';
import { hereOf, mentionOf, placesOf, placing, type Here, type Listed } from './places';

afterEach(resetPlatformForTests);

const PROJECT = { root: '/w/shop', realRoot: '/w/shop' };
const here = (o: Partial<Here> = {}): Here => ({ cwd: '/w/shop', project: PROJECT, folders: [], worktree: null, ...o });
const N8N: FolderInfo = { path: '/x/n8n', realPath: '/x/n8n', name: 'n8n', color: 1 };
/** How a file is named there, and what is written for it. */
const named = (h: Here, path: string, dir = false) => { const p = placing(h)(path, dir); return p && [p.text, mentionOf(p, h)]; };

describe('a file as the session names it', () => {
  it('is its path from where the session is', () => {
    expect(named(here(), '/w/shop/src/total.ts')).toEqual(['src/total.ts', '@src/total.ts ']);
    expect(named(here({ cwd: '/w/shop/api' }), '/w/shop/api/total.ts')).toEqual(['total.ts', '@total.ts ']);
    expect(named(here({ cwd: '/w/shop/api/src' }), '/w/shop/api/a.ts')).toEqual(['../a.ts', '@../a.ts ']);
    expect(named(here({ cwd: '/w/shop/api/src' }), '/w/shop/web/a.ts')).toEqual(['../../web/a.ts', '@../../web/a.ts ']);
    // A folder with a name that only begins the same is another.
    expect(named(here({ cwd: '/w/shop/api' }), '/w/shop/api2/a.ts')).toEqual(['../api2/a.ts', '@../api2/a.ts ']);
  });
  it('in quotes with a blank in it; a folder is said to be one', () => {
    expect([named(here(), '/w/shop/My notes/a.md'), named(here(), '/w/shop/src', true), named(here(), '/w/shop/My notes', true)]).toEqual([['My notes/a.md', '@"My notes/a.md" '], ['src', '@src/ '], ['My notes', '@"My notes/" ']]);
  });
  it('the project opened by another name for its folder is the same one', () => {
    const linked = here({ cwd: '/var/shop/api', project: { root: '/var/shop', realRoot: '/private/var/shop' } });
    expect([named(linked, '/private/var/shop/api/a.ts'), named(linked, '/private/var/shop/a.ts')]).toEqual([['a.ts', '@a.ts '], ['../a.ts', '@../a.ts ']]);
    // A session may name it either way; so may one in another folder of the window, whose files go by the name the window has for it.
    expect(named({ ...linked, cwd: '/private/var/shop/api' }, '/private/var/shop/a.ts')).toEqual(['../a.ts', '@../a.ts ']);
    const flows: FolderInfo = { path: '/var/n8n', realPath: '/private/var/n8n', name: 'n8n', color: 1 };
    for (const cwd of ['/var/n8n/docs', '/private/var/n8n/docs']) expect([cwd, named({ ...linked, cwd, folders: [flows] }, '/private/var/n8n/a.json')]).toEqual([cwd, ['../a.json', '@../a.json ']]);
    expect(named({ ...linked, folders: [flows] }, '/private/var/n8n/a.json')).toEqual(['n8n/a.json', '@/var/n8n/a.json ']);
    expect(named({ ...linked, cwd: '/tmp' }, '/private/var/shop/a.ts')).toEqual(['a.ts', '@/var/shop/a.ts ']);
  });
  it('a sign at its end is a part of it only in quotes', () => {
    expect([named(here(), '/w/shop/notes (old)'), named(here(), '/w/shop/what?'), named(here(), '/w/shop/v1.'), named(here(), '/w/shop/[id]', true), named(here(), '/w/shop/perché')]).toEqual([
      ['notes (old)', '@"notes (old)" '], ['what?', '@"what?" '], ['v1.', '@"v1." '], ['[id]', '@[id]/ '], ['perché', '@perché ']
    ]);
  });
  it('the project’s own folder has no name there', () => {
    expect(named(here({ cwd: '/w/shop/api' }), '/w/shop', true)).toBeNull();
  });
  it('in another folder of the window goes by that folder’s name, and by its whole path to Claude', () => {
    const h = here({ folders: [N8N] });
    expect(named(h, '/x/n8n/flows/a.json')).toEqual(['n8n/flows/a.json', '@/x/n8n/flows/a.json ']);
    expect(named(here({ folders: [N8N], cwd: '/x/n8n/flows' }), '/x/n8n/a.json')).toEqual(['../a.json', '@../a.json ']);
    expect(named(here({ folders: [N8N], cwd: '/x/n8n' }), '/w/shop/src/a.ts')).toEqual(['src/a.ts', '@/w/shop/src/a.ts ']);
    // In none of them it isn't named.
    expect(named(h, '/elsewhere/a.ts')).toBeNull();
  });
  it('to a session in a worktree is that worktree’s own', () => {
    const own = here({ cwd: '/w/shop/.claude/worktrees/fix/api', worktree: { root: '/w/shop/.claude/worktrees/fix', of: '/w/shop' } });
    expect([named(own, '/w/shop/api/a.ts'), named(own, '/w/shop/src/a.ts')]).toEqual([['a.ts', '@a.ts '], ['../src/a.ts', '@../src/a.ts ']]);
    // One opened from there is that already; another repository of the project's is no part of it, whatever its name begins with.
    expect(named(own, '/w/shop/.claude/worktrees/fix/src/a.ts')).toEqual(['../src/a.ts', '@../src/a.ts ']);
    const one = here({ project: { root: '/w', realRoot: '/w' }, cwd: '/w/api/.claude/worktrees/fix/src', worktree: { root: '/w/api/.claude/worktrees/fix', of: '/w/api' } });
    expect([named(one, '/w/api/a.ts'), named(one, '/w/api-docs/a.md'), named(one, '/w/web/a.ts')]).toEqual([['../a.ts', '@../a.ts '], ['api-docs/a.md', '@/w/api-docs/a.md '], ['web/a.ts', '@/w/web/a.ts ']]);
    // Beside the project, where the window has no folder.
    expect(named(here({ cwd: '/w/shop-fix/src', worktree: { root: '/w/shop-fix', of: '/w/shop' } }), '/w/shop/a.ts')).toEqual(['../a.ts', '@../a.ts ']);
    const beside = here({ cwd: '/w/shop-fix', worktree: { root: '/w/shop-fix', of: '/w/shop' }, folders: [N8N] });
    expect([named(beside, '/w/shop/src/a.ts'), named(beside, '/w/shop-fix/src/a.ts'), named(beside, '/x/n8n/a.json')]).toEqual([['src/a.ts', '@src/a.ts '], ['src/a.ts', '@src/a.ts '], ['n8n/a.json', '@/x/n8n/a.json ']]);
  });
  it('that very file, where it is asked for, isn’t the worktree’s own', () => {
    const own = here({ cwd: '/w/shop/.claude/worktrees/fix/api', worktree: { root: '/w/shop/.claude/worktrees/fix', of: '/w/shop' } }), place = placing(own, true);
    expect(['/w/shop/src/a.ts', '/w/shop/.claude/worktrees/fix/src/a.ts'].map((p) => mentionOf(place(p, false)!, own))).toEqual(['@/w/shop/src/a.ts ', '@../src/a.ts ']);
  });
  it('to a session somewhere else goes by its whole path', () => {
    expect(named(here({ cwd: '/tmp/try' }), '/w/shop/src/a.ts')).toEqual(['src/a.ts', '@/w/shop/src/a.ts ']);
  });
  it('on Windows too, whatever the drive’s letter and the session’s bars are', () => {
    initPlatform('win32');
    const h = here({ cwd: 'c:\\w\\shop\\api', project: { root: 'C:/w/Shop', realRoot: 'C:/w/Shop' } });
    expect([named(h, 'C:/w/Shop/api/a.ts'), named(h, 'C:/w/Shop/src/a.ts')]).toEqual([['a.ts', '@a.ts '], ['../src/a.ts', '@../src/a.ts ']]);
  });
  it('a session is where Claude says it is, else where its terminal started; in a worktree, in that one', () => {
    const fix = '/private/w/shop/.claude/worktrees/fix', project = { root: '/w/shop', realRoot: '/private/w/shop' }, folders = [N8N];
    const repos = [{ root: '/private/w/shop' }, { root: fix, worktreeOf: '/private/w/shop' }, { root: '/x/n8n' }] as never, terminals = [
      { id: 'a', cwd: '/w/shop', session: { cwd: '/w/shop/.claude/worktrees/fix/api' } }, { id: 'b', cwd: '/x/n8n/flows', session: { cwd: undefined } }, { id: 'c', cwd: '/w/shop/api', session: null }
    ] as never, window = { project, folders, repos, terminals };
    expect(['a', 'b', 'c'].map((id) => { const h = hereOf(id, window)!; return [h.cwd, h.worktree]; })).toEqual([['/w/shop/.claude/worktrees/fix/api', { root: fix, of: '/private/w/shop' }], ['/x/n8n/flows', null], ['/w/shop/api', null]]);
    expect([hereOf('a', window)!.project, hereOf('a', window)!.folders, hereOf('a', { ...window, project: null })]).toEqual([project, folders, null]);
  });
  it('all of a window’s are placed a few at a time, once for a list and a session, and from where that was left', () => {
    const api = here({ cwd: '/w/shop/api' }), looked: string[] = [];
    const seen = (path: string) => ({ get path() { looked.push(path); return path; } });
    const list = (n: number): Listed => ({ folders: [seen('/w/shop/src')], files: Array.from({ length: n }, (_, i) => seen(`/w/shop/api/${i}.ts`)) });
    const some = list(20_000), work = placesOf(api, some);
    // Half of the time it had: the most a key would wait for.
    let most = 0;
    for (let i = 0; i < 4; i++) { const had = looked.length; expect(work.next().done).toBe(false); most = Math.max(most, looked.length - had); }
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThan(2000);
    // Left there: whoever asks next has all of them, and none was looked at twice. (The same place, told anew at each menu.)
    const all = atOnce(placesOf(here({ cwd: '/w/shop/api' }), some));
    expect([all.length, new Set(looked).size, looked.length]).toEqual([20_001, 20_001, 20_001]);
    expect([all[0], all[1], all.at(-1)!.text]).toEqual([{ text: '../src', path: '/w/shop/src', dir: true }, { text: '0.ts', path: '/w/shop/api/0.ts', dir: false }, '19999.ts']);
    expect([atOnce(placesOf(api, some)) === all, looked.length]).toEqual([true, 20_001]);
    // Those of another list, or for a session somewhere else, are others.
    const two = list(2);
    expect(atOnce(placesOf(api, two)).map((p) => p.text)).toEqual(['../src', '0.ts', '1.ts']);
    expect(atOnce(placesOf(here(), two)).map((p) => p.text)).toEqual(['src', 'api/0.ts', 'api/1.ts']);
    // And two at a time are each as they would be alone.
    const [a, b] = [placesOf(api, list(9000)), placesOf(here(), list(9000))];
    for (let i = 0; i < 3; i++) { a.next(); b.next(); }
    expect([atOnce(a).at(-1)!.text, atOnce(b).at(-1)!.text, atOnce(placesOf(here(), list(1))).length]).toEqual(['8999.ts', 'api/8999.ts', 2]);
  });
  it('sixty thousand of them in a moment', () => {
    const files = Array.from({ length: 60_000 }, (_, i) => `/w/shop/packages/part-${i % 300}/src/file-${i}.ts`), h = here({ cwd: '/w/shop/api', folders: [N8N] });
    expect(took(() => { const place = placing(h); for (const f of files) place(f, false); }, 150)).toBeLessThan(150);
  });
});
