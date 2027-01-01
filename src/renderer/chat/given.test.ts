import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { MAX_IMAGE_BYTES, MAX_PICTURES } from '@shared/chat/pending';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import type { TerminalInfo } from '@shared/protocol';
import { tchat as tc } from '../i18n/chat';
import { useApp } from '../store';
import { drafts, EMPTY } from './draft';
import { filesOf, give, handed, looksOf, rowOf, type Given } from './given';
import { asData, small } from './small';

vi.mock('./small', () => ({ small: vi.fn(), asData: vi.fn() }));

const bytes = (...of: number[]) => new Blob([new Uint8Array(of)]);
/** What a message has of a picture before it is drawn small. */
const picture = (path: string, name = path.split('/').at(-1)!) => ({ path, name, thumb: null });
const file = (path: string, its: Blob = bytes(1)): Given => ({ path, name: path.split(path.startsWith('/') ? '/' : '\\').at(-1)!, file: its });
/** A picture that is no file: a screenshot. */
const shot = (its: Blob = bytes(7), name = 'image.png'): Given => ({ path: null, name, file: its });

/** Main's side: a file named by what is in it. */
const keeps = async (_: string, b: Uint8Array) => ({ path: `/h/chat/images/${b.join('-')}.png` });

let keepPicture: ReturnType<typeof vi.fn>, readImage: ReturnType<typeof vi.fn>, toasts: string[];
const now = () => drafts.get('t');
const settled = () => vi.waitFor(() => { if (drafts.coming('t')) throw new Error('not yet'); });
const session = (cwd: string, more = {}) => { useApp.setState({ project: { root: '/w/shop', realRoot: '/w/shop' } as never, folders: [], repos: [], terminals: [{ id: 't', cwd: '/w/shop', session: { cwd }, ...more } as unknown as TerminalInfo] }); };

beforeEach(() => {
  keepPicture = vi.fn(keeps);
  readImage = vi.fn(async (path: string) => ({ kind: 'image', path, rel: path, mime: 'image/png', data: 'AQID', size: 3, mtimeMs: 1 }));
  vi.stubGlobal('window', { atelier: { chat: { keepPicture }, files: { readImage }, pathForFile: (f: { at?: string }) => f.at ?? null } });
  vi.mocked(small).mockReset().mockResolvedValue(null);
  vi.mocked(asData).mockReset().mockImplementation(async (b) => `data:${b.type},${b.size}`);
  toasts = [];
  drafts.set('t', EMPTY);
  session('/w/shop/api');
  useApp.setState({ showToast: (text) => { toasts.push(String(text)); } });
});
afterEach(() => { vi.unstubAllGlobals(); resetPlatformForTests(); useApp.setState({ project: null, terminals: [], folders: [], repos: [] }); });

describe('what is given to the chat’s field', () => {
  test('a picture goes with the message, any other file is named in it as its session names it', () => {
    drafts.set('t', { text: 'Look at' });
    give('t', ['/p/a.png', '/w/shop/api/total.ts', '/p/b.JPG', '/w/shop/web/a page.md', '/x/other.pdf', '/w/shop/api', '/w/shop/web'].map((p) => file(p)));
    expect(now()).toEqual({ ...EMPTY, text: 'Look at @total.ts @"../web/a page.md" @/x/other.pdf @../api @../web ', images: [picture('/p/a.png'), picture('/p/b.JPG')] });
    expect([toasts, keepPicture.mock.calls]).toEqual([[], []]);
  });

  test('it is that very file: one of the project’s isn’t the copy that a session in a worktree has of it', () => {
    session('/w/shop/.claude/worktrees/fix/src');
    useApp.setState({ repos: [{ root: '/w/shop' }, { root: '/w/shop/.claude/worktrees/fix', worktreeOf: '/w/shop' }] as never });
    give('t', [file('/w/shop/notes.txt'), file('/w/shop/.claude/worktrees/fix/a.ts')]);
    expect(now().text).toBe('@/w/shop/notes.txt @../a.ts ');
  });

  test('before there is a project, or for a terminal that is gone, a file goes by its whole path', () => {
    useApp.setState({ project: null });
    give('t', [file('/w/shop/api/a.ts')]);
    session('/w/shop/api', { id: 'another' });
    give('t', [file('/w/shop/api/b.ts')]);
    expect(now().text).toBe('@/w/shop/api/a.ts @/w/shop/api/b.ts ');
  });

  test('a picture is what Claude Code takes for one', () => {
    const all = ['a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp', 'a.PNG', 'a.svg', 'a.heic', 'a.png.txt', 'png'];
    give('t', all.map((name) => file(`/p/${name}`)));
    expect([now().images.map((i) => i.name), now().text]).toEqual([all.slice(0, 6), all.slice(6).map((name) => `@/p/${name} `).join('')]);
  });

  test('a file of the window’s own lists is one too, and so is what the system hands over', () => {
    give('t', [rowOf('/w/shop/api/total.ts'), rowOf('/w/shop/logo.png')]);
    expect(now()).toEqual({ ...EMPTY, text: '@total.ts ', images: [picture('/w/shop/logo.png')] });
    const its = Object.assign(new File([], 'cart.png'), { at: '/p/cart.png' }), none = new File([], 'image.png');
    expect(filesOf([its, none])).toEqual([{ path: '/p/cart.png', name: 'cart.png', file: its }, { path: null, name: 'image.png', file: none }]);
  });

  test('a folder is named as one, from the window’s own lists and from the system alike', () => {
    give('t', [rowOf('/w/shop/web', true), rowOf('/w/shop/api', true), { ...file('/x/My notes'), dir: true }, { ...file('/p/shots.png'), dir: true }]);
    expect(now()).toEqual({ ...EMPTY, text: '@../web/ @../api/ @"/x/My notes/" @/p/shots.png/ ' });
    drafts.set('t', { ...EMPTY, text: 'ls ', shell: true });
    give('t', [rowOf('/w/shop/web', true)]);
    expect(now().text).toBe('ls /w/shop/web ');
    // What is dropped, or pasted, says which of its files are folders.
    const [web, total] = ['web', 'total.ts'].map((name) => Object.assign(new File([], name), { at: `/w/shop/${name}` })), entry = (isDirectory: boolean) => ({ kind: 'file', webkitGetAsEntry: () => ({ isDirectory }) });
    const data = { files: [web, total], items: [{ kind: 'string' }, entry(true), entry(false)] } as unknown as DataTransfer;
    expect(handed(data)).toEqual([{ path: '/w/shop/web', name: 'web', file: web, dir: true }, { path: '/w/shop/total.ts', name: 'total.ts', file: total }]);
    expect(handed({ files: [total], items: [{ kind: 'file', webkitGetAsEntry: () => null }] } as unknown as DataTransfer)).toEqual([{ path: '/w/shop/total.ts', name: 'total.ts', file: total }]);
  });

  test('the same one twice is one; of more than a message can have the first are there, and it is said', () => {
    give('t', [file('/p/a.png'), file('/p/b.png'), file('/p/a.png')]);
    give('t', [file('/p/b.png')]);
    expect([now().images.map((i) => i.name), toasts]).toEqual([['a.png', 'b.png'], []]);
    give('t', Array.from({ length: 19 }, (_, i) => file(`/p/${i}.png`)));
    expect([now().images.length, now().images.at(-1)!.name, toasts]).toEqual([20, '17.png', [tc.field.tooMany]]);
    give('t', [file('/p/more.png'), file('/w/shop/api/a.ts')]);
    expect([now().images.length, now().text, toasts.length]).toEqual([20, '@a.ts ', 2]);
  });

  test('in a line for the shell each of them is a path of it', async () => {
    drafts.set('t', { text: 'ls ', shell: true });
    give('t', [file('/w/shop/api/a page.md'), file('/p/a.png')]);
    expect(now()).toEqual({ ...EMPTY, text: 'ls /w/shop/api/a\\ page.md /p/a.png ', shell: true });
    give('t', [shot()]);
    await settled();
    expect(now()).toEqual({ ...EMPTY, text: 'ls /w/shop/api/a\\ page.md /p/a.png /h/chat/images/7.png ', shell: true });
  });
});

describe('a picture that is no file on this computer', () => {
  test('becomes one before it is there; a message waits for it, and all are in the order they were given in', async () => {
    let kept = (): void => {};
    keepPicture.mockImplementation(async (id: string, b: Uint8Array) => { await new Promise<void>((ok) => { kept = ok; }); return keeps(id, b); });
    give('t', [shot(bytes(7, 8)), file('/p/a.png')]);
    expect([now(), drafts.coming('t') !== null]).toEqual([EMPTY, true]);
    await vi.waitFor(() => { expect(keepPicture).toHaveBeenCalled(); });
    drafts.set('t', { text: 'What is this?' });
    kept();
    await settled();
    expect(now()).toEqual({ ...EMPTY, text: 'What is this?', images: [picture('/h/chat/images/7-8.png', tc.field.picture), picture('/p/a.png')] });
    expect(keepPicture.mock.calls).toEqual([['t', new Uint8Array([7, 8])]]);
  });

  test('one out of a web page keeps its name', async () => {
    give('t', [shot(bytes(1), 'logo.png')]);
    await settled();
    expect(now().images).toEqual([picture('/h/chat/images/1.png', 'logo.png')]);
  });

  test('one whose path no message can carry goes by what is in it', async () => {
    give('t', [file('/p/a\\b.png', bytes(5)), file('/p/line\nbreak.png', bytes(6))]);
    await settled();
    expect([now().images.map((i) => [i.path, i.name]), keepPicture.mock.calls.map(([, b]) => [...b as Uint8Array])]).toEqual([[['/h/chat/images/5.png', 'a\\b.png'], ['/h/chat/images/6.png', 'line\nbreak.png']], [[5], [6]]]);
    // One of the window's own lists too.
    drafts.set('t', EMPTY);
    give('t', [rowOf('/w/shop/c\\d.png')]);
    await settled();
    expect([now().images, readImage.mock.calls]).toEqual([[picture('/h/chat/images/1-2-3.png', 'c\\d.png')], [['/w/shop/c\\d.png']]]);
  });

  test('one too large to be kept isn’t even read', async () => {
    const reads = vi.fn(async () => new ArrayBuffer(1)), large = (size: number) => shot(Object.defineProperty(Object.assign(bytes(1), { arrayBuffer: reads }), 'size', { value: size }));
    give('t', [large(MAX_IMAGE_BYTES + 1)]);
    await settled();
    expect([now().images, reads.mock.calls.length, keepPicture.mock.calls.length, toasts]).toEqual([[], 0, 0, [tc.field.tooLarge]]);
    give('t', [large(MAX_IMAGE_BYTES)]);
    await settled();
    expect([now().images.length, reads.mock.calls.length, toasts.length]).toEqual([1, 1, 1]);
  });

  test('one that can’t be kept says why, and the others are there all the same', async () => {
    const gone = Object.assign(bytes(1), { arrayBuffer: () => Promise.reject(new Error('gone')) });
    keepPicture.mockResolvedValueOnce({ tooLarge: true }).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('gone'));
    give('t', [shot(), shot(), shot(), shot(gone), file('/p/a.png')]);
    await settled();
    expect([now().images.map((i) => i.name), toasts.toSorted()]).toEqual([['a.png'], [tc.field.tooLarge, ...[1, 2, 3].map(() => tc.field.noPicture)].toSorted()]);
  });

  test('a message that waits hears whether all of them are there', async () => {
    const all = async (...its: Given[]) => { give('t', its); const there = await drafts.coming('t'); drafts.set('t', EMPTY); return there; };
    expect(await all(shot(), file('/p/a.png'), file('/p/notes.md'))).toBe(true);
    keepPicture.mockResolvedValueOnce(null);
    expect(await all(shot(), file('/p/a.png'))).toBe(false);
    // More than a message can have.
    expect(await all(shot(), ...Array.from({ length: MAX_PICTURES }, (_, i) => file(`/p/${i}.png`)))).toBe(false);
  });
});

describe('how a picture looks', () => {
  test('comes once it is drawn small, and stays out of a message that has let go of it', async () => {
    const done: ((s: string | null) => void)[] = [];
    vi.mocked(small).mockImplementation(() => new Promise((ok) => { done.push(ok); }));
    give('t', ['a', 'b', 'c'].map((n) => file(`/p/${n}.png`, bytes(1, 2))));
    await vi.waitFor(() => { expect(done.length).toBe(3); });
    drafts.set('t', { images: now().images.filter((i) => i.name !== 'b.png') });
    done[1]!('data:b');
    done[0]!('data:a');
    done[2]!(null);
    await vi.waitFor(() => { expect(now().images).toEqual([{ ...picture('/p/a.png'), thumb: 'data:a' }, picture('/p/c.png')]); });
    expect(vi.mocked(small).mock.calls.map(([b]) => b.size)).toEqual([2, 2, 2]);
  });

  test('of a row of the window’s own is read by main; one that isn’t read has none', async () => {
    vi.mocked(small).mockImplementation(async (b) => `data:,${[...new Uint8Array(await b.arrayBuffer())].join()}`);
    give('t', [rowOf('/w/shop/logo.png')]);
    await vi.waitFor(() => { expect(now().images[0]!.thumb).toBe('data:,1,2,3'); });
    readImage.mockResolvedValue({ kind: 'too-large', path: '', rel: '', size: 1 });
    vi.mocked(small).mockClear();
    give('t', [rowOf('/w/shop/big.png')]);
    await vi.waitFor(() => { expect(readImage).toHaveBeenCalledTimes(2); });
    readImage.mockRejectedValue(new Error('gone'));
    give('t', [rowOf('/w/shop/gone.png')]);
    await vi.waitFor(() => { expect(readImage).toHaveBeenCalledTimes(3); });
    await new Promise((r) => { setTimeout(r); });
    expect([vi.mocked(small).mock.calls.length, now().images.slice(1)]).toEqual([0, [picture('/w/shop/big.png'), picture('/w/shop/gone.png')]]);
    expect(await looksOf(now().images[0]!)).toBe('data:image/png,3');
  });

  test('is as large as it is for as long as its draft has it; after that, and after a restart, as large as it was drawn', async () => {
    const outside = vi.fn(async () => { throw new Error('not this window’s'); });
    readImage.mockImplementation(outside);
    give('t', [file('/p/a.png', bytes(1, 2, 3, 4))]);
    const a = { ...now().images[0]!, thumb: 'data:small' };
    expect(await looksOf(a)).toBe('data:,4');
    expect([await looksOf({ ...picture('/p/other.png'), thumb: 'data:small' }), await looksOf(picture('/p/none.png'))]).toEqual(['data:small', null]);
    // A file that has changed since can't be read any more.
    vi.mocked(asData).mockRejectedValueOnce(new Error('changed'));
    expect(await looksOf(a)).toBe('data:small');
    give('t', [file('/p/b.png')]);
    drafts.set('t', { text: 'Which one?' });
    expect(await looksOf(a)).toBe('data:,4');
    // Taken out, or sent: it is let go at once.
    drafts.set('t', { images: now().images.slice(1) });
    expect([await looksOf(a), await looksOf({ ...a, path: '/p/b.png' })]).toEqual(['data:small', 'data:,1']);
    drafts.set('t', EMPTY);
    expect(await looksOf({ ...a, path: '/p/b.png' })).toBe('data:small');
    // Nor is one kept that was read too late.
    let read = (_: unknown): void => {};
    readImage.mockImplementation(() => new Promise((ok) => { read = ok; }));
    give('t', [rowOf('/w/shop/late.png')]);
    drafts.set('t', EMPTY);
    read({ kind: 'image', mime: 'image/png', data: 'AQID' });
    await new Promise((r) => { setTimeout(r); });
    readImage.mockImplementation(outside);
    expect(await looksOf({ ...a, path: '/w/shop/late.png' })).toBe('data:small');
    // One of the project's can be read again.
    readImage.mockResolvedValue({ kind: 'image', mime: 'image/png', data: 'AQID' });
    expect(await looksOf({ ...a, path: '/w/shop/late.png' })).toBe('data:image/png,3');
    // Two drafts may have the same one.
    drafts.set('u', EMPTY);
    readImage.mockImplementation(outside);
    for (const id of ['t', 'u']) give(id, [file('/p/a.png', bytes(1, 2, 3, 4))]);
    drafts.set('u', { text: 'And here?', images: [] });
    expect(await looksOf(a)).toBe('data:,4');
    drafts.set('t', EMPTY);
    expect(await looksOf(a)).toBe('data:small');
    drafts.set('u', EMPTY);
  });
});

test('on Windows a path is written as pages have it; a picture on a share goes by what is in it', async () => {
  initPlatform('win32');
  useApp.setState({ project: { root: 'C:/w/shop', realRoot: 'C:/w/shop' } as never, terminals: [{ id: 't', cwd: 'C:/w/shop', session: { cwd: 'C:\\w\\shop\\api' } } as unknown as TerminalInfo] });
  give('t', [file('C:\\Users\\me\\Pictures\\a.png'), file('C:\\w\\shop\\api\\total.ts'), file('C:\\w\\shop\\web\\a page.md'), file('\\\\nas\\team\\list.txt')]);
  expect(now()).toEqual({ ...EMPTY, text: '@total.ts @"../web/a page.md" @//nas/team/list.txt ', images: [picture('C:/Users/me/Pictures/a.png')] });
  give('t', [file('\\\\nas\\team\\b.png', bytes(9))]);
  await settled();
  expect([now().images[1], [...keepPicture.mock.calls[0]![1] as Uint8Array]]).toEqual([picture('/h/chat/images/9.png', 'b.png'), [9]]);
  // Claude Code runs a line for the shell itself: what the terminal has for one says nothing about it.
  for (const shell of ['C:/WINDOWS/System32/cmd.exe', 'C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/PowerShell/7/pwsh.exe']) {
    useApp.setState({ terminals: [{ id: 't', cwd: 'C:/w/shop', profile: { shell } } as unknown as TerminalInfo] });
    drafts.set('t', { ...EMPTY, text: 'cat ', shell: true });
    give('t', [file('C:\\Users\\me\\a.md'), file('C:\\Users\\me\\it\'s.md')]);
    expect(now().text).toBe('cat \'C:\\Users\\me\\a.md\' "C:/Users/me/it\'s.md" ');
  }
});
