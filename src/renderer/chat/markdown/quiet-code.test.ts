import { describe, expect, it } from 'vitest';
import { took } from '../../../../tests/support/in-time';
import { changeLines, codeKind, promptOf, quietKind, treeLines } from './quiet-code';

const kinds = (kind: ReturnType<typeof quietKind>, texts: string[]) => { for (const text of texts) expect([text, quietKind(text)]).toEqual([text, kind]); };

describe('code that doesn’t say what it is', () => {
  it('a tree of folders, with its lines or only set to the right', () => {
    kinds('tree', [
      'src/\n├── cart/\n│   ├── total.ts\n│   └── tiers.ts\n└── labels.json', '.\n├── a\n└── b\n\n1 directory, 2 files', 'src\n|-- cart\n|   `-- total.ts\n`-- labels.json', '└─ total.ts',
      'shop/\n  src/\n    total.ts   # the sums\n    tiers.ts\n  package.json', 'shop/\n├── src/          the code\n└── docs/'
    ]);
  });
  it('JSON, when all of it can be read as such', () => {
    kinds('json', ['{ "from": 100, "off": null }', '[\n  1,\n  2\n]', '\n{"a": {"b": []}}\n']);
    kinds('text', ['{ from: 100 }', '{ "from": 100, … }', '[aside] and more', '"words"', '42', 'null']);
  });
  it('a change', () => {
    kinds('diff', ['@@ -1,3 +1,3 @@\n a\n-b\n+c', '@@ -1 +1 @@ function total() {\n-b\n+c', 'diff --git a/x.ts b/x.ts\nindex 1..2 100644', '--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b', '--- a/x.ts\n+++ b/x.ts\n-a\n+b']);
    kinds('text', ['- one\n- two', '-1 + 2', '--- a\n--- b', '+ added']);
  });
  it('what a command said, when it stands before it', () => {
    kinds('output', ['$ npm test\n ✓ 26 passed', '\n$ npm install', '❯ git status\nclean', '~/shop $ npm test\nok', '$ a\n$ b']);
    kinds('text', ['$5 for each', '$HOME/bin', 'cost: $ 5', '> quoted', '# title', '% a']);
  });
  it('in doubt, only text', () => {
    kinds('text', ['From 100 € the cart is 5% off.', '', 'a\n  b\n    c', 'Steps/\n  first do this\n  then that', 'src/\nlib/', 'a | b', 'and/or', 'x -- y']);
    // A drawing has the same lines as a tree.
    kinds('text', ['┌────────┐     ┌────────┐\n│ Client │────▶│ Server │\n└────────┘     └────────┘', '┌─┐\n├── a\n└─┘', 'Client\n  │\n  ├──────────▶ Server\n  └──▶ Cache', '│ a │\n└───┘', '+--------+\n| Client |\n+--------+', '|---|---|\n| a | b |']);
  });
  it('a long one isn’t looked into', () => {
    const long = `[${'1,'.repeat(400_000)}1]`;
    expect(quietKind(long)).toBe('text');
    expect(took(() => quietKind(long), 20)).toBeLessThan(20);
  });
});

describe('a tree’s lines', () => {
  it('the branches, the name, what is said of it', () => {
    expect(treeLines('src/\n├── cart/        the cart\n│   └── total.ts # the sums\n\n2 files')).toEqual([
      { lead: '', name: 'src/', folder: true, note: '' }, { lead: '├── ', name: 'cart/', folder: true, note: '        the cart' }, { lead: '│   └── ', name: 'total.ts', folder: false, note: ' # the sums' },
      { lead: '', name: '', folder: false, note: '' }, { lead: '', name: '2 files', folder: false, note: '' }
    ]);
  });
  it('what has something under it is a folder, whatever its name', () => {
    expect(treeLines('app\n|-- cart\n|   `-- total.ts\n`-- Makefile').map((l) => l.folder)).toEqual([true, true, false, false]);
    expect(treeLines('app\n├── docs/\n└── Makefile').map((l) => l.folder)).toEqual([true, true, false]);
    // However long one is, and whatever sign it ends with.
    expect(took(() => treeLines(`app/\n${'  a'.repeat(10_000)}\u2028`), 60)).toBeLessThan(60);
  });
  it('put together again they are the text', () => {
    for (const text of ['src/\n├── cart/        the cart\n│   └── total.ts # the sums\n\n2 files', '  a/\n\tb  c d', '']) expect(treeLines(text).map((l) => l.lead + l.name + l.note).join('\n')).toBe(text);
  });
});

it('a command and the sign before it', () => {
  expect(promptOf('$ npm test')).toEqual(['$ ', 'npm test']);
  expect(promptOf('~/shop ❯ git status')).toEqual(['~/shop ❯ ', 'git status']);
  expect(promptOf(' ✓ 26 passed')).toBeNull();
  expect(promptOf('it costs $ 5')).toBeNull();
});

describe('the lines of a change', () => {
  it('what came, what went, where, and which file', () => {
    expect(changeLines('diff --git a/x.ts b/x.ts\nindex 1..2 100644\n--- a/x.ts\n+++ b/x.ts\n@@ -1,3 +1,3 @@ function total() {\n a\n-b\n+c\n\\ No newline at end of file').map((l) => l.sign + l.text)).toEqual([
      '#diff --git a/x.ts b/x.ts', '#index 1..2 100644', '#--- a/x.ts', '#+++ b/x.ts', '@@@ -1,3 +1,3 @@ function total() {', ' a', '-b', '+c', '#\\ No newline at end of file'
    ]);
  });
  it('only lines, with nothing before them; one that isn’t set to the right is whole', () => {
    expect(changeLines('const a = 1;\n-- a comment gone\n++i;\n  two blanks\n\n--- a rule gone')).toEqual([
      { sign: ' ', text: 'const a = 1;' }, { sign: '-', text: '- a comment gone' }, { sign: '+', text: '+i;' }, { sign: ' ', text: ' two blanks' }, { sign: ' ', text: '' }, { sign: '-', text: '-- a rule gone' }
    ]);
    expect(changeLines('+++ b;')).toEqual([{ sign: '+', text: '++ b;' }]);
  });
});

describe('how a block of code is drawn', () => {
  const about = (lang: string, text: string, open = false) => { const { as, language, name } = codeKind(lang, text, open); return [as, language, name]; };
  it('by the language it says', () => {
    expect(about('ts', 'const a = 1;')).toEqual(['code', 'typescript', 'ts']);
    expect(about('Bash', 'npm test')).toEqual(['code', 'shellscript', 'Bash']);
    expect(about('nolang', 'x')).toEqual(['code', null, 'nolang']);
    expect(about('diff', '+a')).toEqual(['diff', null, 'diff']);
    expect(about('patch', '+a')).toEqual(['diff', null, 'patch']);
    expect(about('Diff', '+a')).toEqual(['diff', null, 'Diff']);
    expect(about('ansi', '\u001b[31mred')).toEqual(['output', null, 'ansi']);
  });
  it('by what it holds, when it says none or only that it is text', () => {
    expect(about('', 'src/\n├── a')).toEqual(['tree', null, 'folders']);
    expect(about('text', 'src/\n├── a')).toEqual(['tree', null, 'folders']);
    expect(about('', '{"a": 1}')).toEqual(['code', 'json', 'json']);
    expect(about('', '$ npm test\nok')).toEqual(['output', null, 'output']);
    expect(about('console', '$ npm test\nok')).toEqual(['output', null, 'console']);
    expect(about('console', 'npm test')).toEqual(['code', null, 'console']);
    expect(about('', 'words')).toEqual(['code', null, 'text']);
  });
  it('only as text while it is written, until it says what it is', () => {
    expect(about('', '{"a": 1}', true)).toEqual(['code', null, 'text']);
    expect(about('ts', 'const', true)).toEqual(['code', 'typescript', 'ts']);
    expect(about('diff', '+a', true)).toEqual(['diff', null, 'diff']);
    expect(about('console', '$ npm test\nok', true)).toEqual(['code', null, 'console']);
  });
});
