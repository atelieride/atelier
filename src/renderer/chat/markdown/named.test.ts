import { describe, expect, it } from 'vitest';
import { awayFrom, colorIn, fileIn, fromUrl, isRun } from './named';

describe('code that names a file', () => {
  it('with its line, or without', () => {
    expect(fileIn('src/cart/total.ts')).toEqual({ path: 'src/cart/total.ts', line: null, said: '' });
    expect(fileIn('src/cart/total.ts:12')).toEqual({ path: 'src/cart/total.ts', line: 12, said: ':12' });
    expect(fileIn('total.ts:12:4')).toEqual({ path: 'total.ts', line: 12, said: ':12:4' });
    expect(fileIn('total.ts:12-20')).toEqual({ path: 'total.ts', line: 12, said: ':12-20' });
    expect(fileIn('total.ts#L12')).toEqual({ path: 'total.ts', line: 12, said: '#L12' });
    expect(fileIn('total.ts#L12-L20')).toEqual({ path: 'total.ts', line: 12, said: '#L12-L20' });
  });
  it('wherever it is, and however it is called', () => {
    for (const path of ['package.json', './a.ts', '../a.ts', '~/shop/a.ts', '/Users/me/shop/a.ts', 'Dockerfile', 'docs/Makefile', '.gitignore', 'src/[id].tsx', 'app/(shop)/page.tsx', 'src/@types/a.d.ts', 'docs/My notes.md', 'notes.txt', 'logo.PNG', 'src/user.name']) expect([path, fileIn(path)?.path]).toEqual([path, path]);
  });
  it('as its system writes it', () => {
    for (const path of ['src\\cart\\total.ts', 'C:\\shop\\a.ts', '..\\a.ts', 'src/a.ts']) expect([path, fileIn(`${path}:12`, 'win32')]).toEqual([path, { path, line: 12, said: ':12' }]);
    for (const path of ['src\\cart\\total.ts', 'C:\\shop\\a.ts', 'C:/shop/a.ts']) expect([path, fileIn(path, 'posix')]).toEqual([path, null]);
  });
  it('by its address, as a browser has it', () => {
    expect(fileIn('file:///private/tmp/notes/the%20invoice.png')).toEqual({ path: '/private/tmp/notes/the invoice.png', line: null, said: '' });
    expect(fileIn('file://localhost/tmp/a.ts#L12')).toEqual({ path: '/tmp/a.ts', line: 12, said: '#L12' });
    expect(fileIn('file:///C:/shop/a.ts:3', 'win32')).toEqual({ path: 'C:/shop/a.ts', line: 3, said: ':3' });
    // A folder, another computer's, one that can't be read.
    for (const text of ['file:///private/tmp/', 'file://server/a.ts', 'file:////server/a.ts', 'file:///tmp/%ZZ.ts', 'file:///tmp/a%0Ab.ts', 'file:']) expect([text, fileIn(text)]).toEqual([text, null]);
  });
  it('an address that is a file’s is its path, any other what it was', () => {
    expect(['file:///tmp/a%20b.ts', 'FILE://localhost/tmp/a.ts', 'https://example.com/a', 'a.ts'].map((u) => fromUrl(u, 'posix'))).toEqual(['/tmp/a%20b.ts', '/tmp/a.ts', 'https://example.com/a', 'a.ts']);
    expect(fromUrl('file:///c:/shop/a.ts', 'win32')).toBe('c:/shop/a.ts');
  });
  it('somewhere on this computer, by all of its path: not a page of a site', () => {
    for (const path of ['~/notes/a.md', '/Users/me/a.ts', '/private/tmp/a.png', '/tmp/a.png', '/etc/hosts.conf', '/Volumes/Disk/a.ts']) expect([path, awayFrom(path, 'posix')]).toEqual([path, true]);
    for (const path of ['a.ts', './a.ts', '../a.ts', '/api/users.json', '/a.ts', '/users/me.json', '/tmpl/a.html']) expect([path, awayFrom(path, 'posix')]).toEqual([path, false]);
    for (const path of ['C:/shop/a.ts', 'c:\\shop\\a.ts', '~/a.ts', '~\\a.ts']) expect([path, awayFrom(path, 'win32')]).toEqual([path, true]);
    expect(awayFrom('/Users/me/a.ts', 'win32')).toBe(false);
  });
  it('is not one where a program is run on it', () => {
    for (const text of ['/usr/local/bin/node server.js', '/opt/homebrew/bin/python3 main.py', '/usr/bin/env python3.12', '/usr/local/bin/node src/server.js', '/usr/bin/python3 -m http.server', '/usr/bin/git diff -- a.ts', '~/bin/deploy.sh prod.env', '~/scripts/deploy.sh prod.env', '/tmp/run.py a/b.txt', '/Users/me/tool -v a.ts', 'C:\\tools\\node.exe server.js', 'C:/tools/run.cmd a.ts']) expect([text, isRun(text)]).toEqual([text, true]);
    for (const text of ['~/Library/Application Support/shop/a.json', '/Users/me/My shop/a.ts', '/Users/me/Screenshot 2027-01-01 at 14.00.12.png', '/tmp/Invoice - March.pdf', '/usr/local/bin/node', '/Users/me/cabin/My notes.md', 'C:/Program Files/shop/a.ts', '/tmp/a.ts']) expect([text, isRun(text)]).toEqual([text, false]);
  });
  it('is nothing else that is written in code', () => {
    for (const text of ['user.name', 'releases/1.2.3', 'node/v20.1', 'npm test', 'npm test -- a.ts', 'a_b_c', '**not bold**', 'applyTiers', 'src/', 'src/cart', 'a/b', '1.2.3', '3.14', 'v2.0.1', 'https://example.com/a.ts', 'www.example.com/a.ts', 'a.ts, b.ts', '*.ts', 'src/**/*.ts', '', '...', 'x'.repeat(400) + '.ts', 'a.ts\nb.ts', '$HOME/a.ts', '--config=a.json', '"a.ts"']) expect([text, fileIn(text)]).toEqual([text, null]);
  });
});

describe('code that names a color', () => {
  it('by its numbers', () => {
    for (const text of ['#8B5CF6', '#fff', '#fffa', '#8b5cf680', 'rgb(52, 211, 153)', 'rgba(52 211 153 / 50%)', 'hsl(160deg 60% 50%)', 'oklch(0.7 0.15 160)', 'oklch(70% .15 160 / .5)', 'HSL(160, 60%, 50%)', 'hsl(-20 10% 10%)', '#abc', '#eee', '#c0ffee']) expect([text, colorIn(text)]).toEqual([text, text]);
  });
  it('is not an issue’s number, a name, nor anything that would ask for something', () => {
    for (const text of ['#123', '#1234', '#123456789', '#12', '#ggg', 'red', 'rgb()', 'rgb(1,2,3); background: url(https://example.com/x)', 'url(https://example.com/x)', 'rgb(var(--x))', 'color(x)', '', 'rgb(-)', 'rgb(.)', 'rgb(52)', 'rgb(1, 2)', 'rgb(1 2 3 4 5)', 'rgb(1deg2 3 4)', 'hsl(%)']) expect([text, colorIn(text)]).toEqual([text, null]);
    expect(colorIn('#123456')).toBe('#123456');
    // The names of a page's parts, that happen to have only these letters.
    for (const text of ['#add', '#bad', '#feed', '#Face', '#facade', '#decade']) expect([text, colorIn(text)]).toEqual([text, null]);
  });
});
