import { describe, expect, it } from 'vitest';
import { SAMPLES, kinds, seen } from '../../../../tests/support/chat-words';
import { took } from '../../../../tests/support/in-time';
import type { Defs } from './defs';
import { read, type Flow, type Inline } from './tree';

const p = (...parts: Inline[]): Flow => ({ t: 'p', in: parts });
const b = (...parts: Inline[]): Inline => ({ t: 'b', in: parts });
const code = (text: string): Inline => ({ t: 'code', text });
/** What the rest of a text says: where its links lead, and its notes. */
const defs = (links: Record<string, string>, ...notes: string[]): Defs => ({ links: new Map(Object.entries(links)), notes: new Set(notes) });
/** The parts of a text of one paragraph. */
const line = (text: string, how?: Parameters<typeof read>[1]): Inline[] => {
  const [one, ...more] = read(text, how);
  expect(more).toEqual([]);
  expect(one?.t).toBe('p');
  return (one as { in: Inline[] }).in;
};

describe('a line of text', () => {
  it('bold, italic, struck through, in any mix', () => {
    expect(line('a **b *c* d** ~~e~~ _f_')).toEqual(['a ', b('b ', { t: 'i', in: ['c'] }, ' d'), ' ', { t: 's', in: ['e'] }, ' ', { t: 'i', in: ['f'] }]);
  });
  it('a single tilde is only a tilde', () => {
    expect(line('about ~100 to ~200, or ~5~ish')).toEqual(['about ~100 to ~200, or ~5~ish']);
  });
  it('code keeps every sign in it', () => {
    expect(line('a `**b** <c>` d')).toEqual(['a ', code('**b** <c>'), ' d']);
    // Broken in two where its line was long, it is one all the same.
    expect(line('a `git log\n--oneline` d')).toEqual(['a ', code('git log --oneline'), ' d']);
  });
  it('a line that ends stays a line of its own, asked for or not', () => {
    expect(line('a\nb  \nc\\\nd')).toEqual(['a\nb', { t: 'br' }, 'c', { t: 'br' }, 'd']);
  });
  it('a page of the web, by what it is called or by its address', () => {
    expect(line('[a **b**](https://example.com/x) <https://example.com/y> https://example.com/z.')).toEqual([
      { t: 'web', url: 'https://example.com/x', in: ['a ', b('b')] }, ' ', { t: 'web', url: 'https://example.com/y', in: ['https://example.com/y'] }, ' ',
      { t: 'web', url: 'https://example.com/z', in: ['https://example.com/z'] }, '.'
    ]);
    expect(line('www.example.com')).toEqual([{ t: 'web', url: 'http://www.example.com', in: ['www.example.com'] }]);
    expect(line('[](https://example.com/x)')).toEqual([{ t: 'web', url: 'https://example.com/x', in: ['https://example.com/x'] }]);
    // The beginning of an address isn't one.
    for (const text of ['Remove the www. prefix', 'the www. of it', 'WWW.', 'www.. a']) expect(line(text)).toEqual([text]);
    // In quotes, it ends before them.
    expect(line('“https://example.com/a”')).toEqual(['“', { t: 'web', url: 'https://example.com/a', in: ['https://example.com/a'] }, '”']);
    expect(took(() => line(`https://example.com/${'”'.repeat(20_000)}a`), 100)).toBeLessThan(100);
  });
  it('a file, at its line when it is told', () => {
    expect(line('[t](src/a.ts#L12)')).toEqual([{ t: 'file', path: 'src/a.ts', line: 12, in: ['t'] }]);
    expect(line('[t](src/a.ts:12)')).toEqual([{ t: 'file', path: 'src/a.ts', line: 12, in: ['t'] }]);
    expect(line('[t](src/a.ts:12:4)')).toEqual([{ t: 'file', path: 'src/a.ts', line: 12, in: ['t'] }]);
    expect(line('[t](/Users/me/shop/a%20b.ts)')).toEqual([{ t: 'file', path: '/Users/me/shop/a b.ts', line: null, in: ['t'] }]);
  });
  it('a file by its address, in a link, in its brackets or as it is', () => {
    const a = { t: 'file', path: '/tmp/a b.png', line: null };
    expect(line('[the **picture**](file:///tmp/a%20b.png)')).toEqual([{ ...a, in: ['the ', b('picture')] }]);
    expect(line('<file:///tmp/a%20b.png>')).toEqual([{ ...a, in: ['file:///tmp/a%20b.png'] }]);
    expect(line('See: file:///tmp/a%20b.png, (file:///tmp/a%20b.png). And **file:///tmp/a.ts#L3**')).toEqual([
      'See: ', { ...a, in: ['file:///tmp/a%20b.png'] }, ', (', { ...a, in: ['file:///tmp/a%20b.png'] }, '). And ', b({ t: 'file', path: '/tmp/a.ts', line: 3, in: ['file:///tmp/a.ts#L3'] })
    ]);
    // Whatever has a sign of its own around it, and what is in its name.
    for (const [text, path] of [['file:///Users/me/shop/app/(auth)/page.tsx', '/Users/me/shop/app/(auth)/page.tsx'], ['file:///tmp/invoice%20(1).png', '/tmp/invoice (1).png'], ['file:///tmp/copy%20(1)', '/tmp/copy (1)']] as const) {
      expect(line(`(${text}) and ${text}.`)).toEqual(['(', { t: 'file', path, line: null, in: [text] }, ') and ', { t: 'file', path, line: null, in: [text] }, '.']);
    }
    // Words of a link lead where the link does, whatever they are in; what isn't a file's address is words.
    const web = (...into: unknown[]) => [{ t: 'web', url: 'https://example.com/x', in: into }];
    expect(line('[file:///tmp/a.ts](https://example.com/x)')).toEqual(web('file:///tmp/a.ts'));
    expect(line('[**file:///tmp/a.ts**](https://example.com/x)')).toEqual(web(b('file:///tmp/a.ts')));
    expect(line('[<kbd>file:///tmp/a.ts</kbd>](https://example.com/x)')).toEqual(web({ t: 'kbd', in: ['file:///tmp/a.ts'] }));
    expect(read('[file:///tmp/a.ts][x]\n\n[x]: https://example.com/x')[0]).toEqual({ t: 'p', in: web('file:///tmp/a.ts') });
    // A folder has nothing to open.
    for (const text of ['a file:// address', 'file:///tmp/out/', 'file:///tmp/out/, then', 'profile:///tmp/a.ts', 'file://server/a.ts']) expect(line(text)).toEqual([text]);
  });
  it('a file’s address being written is words until it is over', () => {
    expect(read('See file:///tmp/a.p', { live: true, last: true })).toEqual([{ t: 'p', in: ['See file:///tmp/a.p'] }]);
    expect(read('See file:///tmp/a.png and', { live: true, last: true })).toEqual([{ t: 'p', in: ['See ', { t: 'file', path: '/tmp/a.png', line: null, in: ['file:///tmp/a.png'] }, ' and'] }]);
  });
  it('an address nothing should be done with is only its words', () => {
    for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'file://server/passwd', 'data:text/html,x', 'vbscript:x', '//example.com/x', '#here', 'mailto:me@example.com']) expect(line(`[words](${url})`)).toEqual(['words']);
    expect(line('me@example.com')).toEqual(['me@example.com']);
  });
  it('a picture, wherever it is, and whatever it is called', () => {
    expect(line('![The **cart**](a.png "t")')).toEqual([{ t: 'img', src: 'a.png', alt: 'The cart' }]);
  });
  it('a key, what is over or under the line, a break: nothing else of HTML is anything but text', () => {
    expect(line('<kbd>**B**</kbd> x<SUB>2</SUB> y<sup>3</sup><br>z<br />')).toEqual([{ t: 'kbd', in: [b('B')] }, ' x', { t: 'sub', in: ['2'] }, ' y', { t: 'sup', in: ['3'] }, { t: 'br' }, 'z', { t: 'br' }]);
    expect(line('<Price /> <b>x</b> <kbd class="a">y</kbd> <kbd>z')).toEqual(['<Price /> <b>x</b> <kbd class="a">y</kbd> <kbd>z']);
    expect(line('a </kbd> b <!-- c --> <a href="javascript:x">d</a>')).toEqual(['a </kbd> b <!-- c --> <a href="javascript:x">d</a>']);
    expect(line('a<sup>b<sup>c</sup></sup>')).toEqual(['a', { t: 'sup', in: ['b', { t: 'sup', in: ['c'] }] }]);
  });
  it('a sign written as an entity is the sign', () => {
    expect(line('a &amp; b &lt;c&gt; &hellip;')).toEqual(['a & b <c> …']);
  });
});

describe('blocks', () => {
  it('titles by their level; one with nothing in it is nothing', () => {
    expect(read('# a\n\n### b **c**\n\n##\n\nd\n===')).toEqual([{ t: 'h', level: 1, in: ['a'] }, { t: 'h', level: 3, in: ['b ', b('c')] }, { t: 'h', level: 1, in: ['d'] }]);
  });
  it('lists keep their number, their nesting and what is done', () => {
    expect(read('4. a\n   - [x] b\n   - [ ] c')).toEqual([{ t: 'list', start: 4, items: [{ done: null, in: [p('a'), { t: 'list', start: null, items: [{ done: true, in: [p('b')] }, { done: false, in: [p('c')] }] }] }] }]);
  });
  it('tables: every row as long as the first', () => {
    expect(read('| a | b |\n| :- | -: |\n| **c** |\n| d | e | f |')).toEqual([{ t: 'table', align: ['left', 'right'], head: [['a'], ['b']], rows: [[[b('c')], []], [['d'], ['e']]] }]);
  });
  it('code with its language, whole or cut', () => {
    expect(read('```ts {1,3}\na\n\nb\n```')).toEqual([{ t: 'code', lang: 'ts', text: 'a\n\nb', open: false }]);
    expect(read('```\na')).toEqual([{ t: 'code', lang: '', text: 'a', open: false }]);
    expect(read('    a\n    b')).toEqual([{ t: 'code', lang: '', text: 'a\nb', open: false }]);
  });
  it('code at the end of what is being written is still open', () => {
    const last = { live: true, last: true };
    expect(read('```ts\na', last)).toEqual([{ t: 'code', lang: 'ts', text: 'a', open: true }]);
    expect(read('```ts\na\n```', last)).toEqual([{ t: 'code', lang: 'ts', text: 'a', open: false }]);
    expect(read('- x\n  ```ts\n  a', last)).toEqual([{ t: 'list', start: null, items: [{ done: null, in: [p('x'), { t: 'code', lang: 'ts', text: 'a', open: true }] }] }]);
    expect(read('- x\n  ```ts\n  a\n  ```', last)).toEqual([{ t: 'list', start: null, items: [{ done: null, in: [p('x'), { t: 'code', lang: 'ts', text: 'a', open: false }] }] }]);
    expect(read('- x\n  ````md\n  ```', last)).toEqual([{ t: 'list', start: null, items: [{ done: null, in: [p('x'), { t: 'code', lang: 'md', text: '```', open: true }] }] }]);
    expect(read('> ```\n> a\n\nafter', last)).toEqual([{ t: 'quote', in: [{ t: 'code', lang: '', text: 'a', open: false }] }, p('after')]);
    expect(read('``` ts title="a"\nx', last)).toEqual([{ t: 'code', lang: 'ts', text: 'x', open: true }]);
    // Marks with a language after them don't end it.
    expect(read('```\na\n```js\nb', last)).toEqual([{ t: 'code', lang: '', text: 'a\n```js\nb', open: true }]);
    // Three marks may be code in a line too.
    expect(read('```a``` b\nc', last)).toEqual([p(code('a'), ' b\nc')]);
    expect(read('```ts\na', { live: true })).toEqual([{ t: 'code', lang: 'ts', text: 'a', open: false }]);
  });
  it('a long piece of code still open is read without looking into it', () => {
    const text = 'const a = `**b**`; // <c>\n'.repeat(3000), again = () => read('```ts\n' + text, { live: true, last: true });
    expect(again()).toEqual([{ t: 'code', lang: 'ts', text: text.slice(0, -1), open: true }]);
    expect(took(() => { for (let i = 0; i < 20; i++) again(); }, 200)).toBeLessThan(200);
  });
  it('quotes, and boxes by their kind', () => {
    expect(read('> a\n> > b')).toEqual([{ t: 'quote', in: [p('a'), { t: 'quote', in: [p('b')] }] }]);
    for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) expect(read(`> [!${kind.toUpperCase()}]\n> a **b**`)).toEqual([{ t: 'alert', kind, in: [p('a ', b('b'))] }]);
    expect(read('> [!NOTE]\n>\n> - a')).toEqual([{ t: 'alert', kind: 'note', in: [{ t: 'list', start: null, items: [{ done: null, in: [p('a')] }] }] }]);
    expect(read('> [!OTHER]\n> a')).toEqual([{ t: 'quote', in: [p('[!OTHER]\na')] }]);
    expect(read('> [!NOTE] a')).toEqual([{ t: 'quote', in: [p('[!NOTE] a')] }]);
    expect(read('> [!NOTE] **a**')).toEqual([{ t: 'quote', in: [p('[!NOTE] ', b('a'))] }]);
  });
  it('a text that begins with a rule has one: it is no file with its data on top', () => {
    expect(read('---\n\na: b\n\n---')).toEqual([{ t: 'rule' }, p('a: b'), { t: 'rule' }]);
  });
});

describe('sections that fold', () => {
  const fold = (title: Inline[], ...inside: Flow[]): Flow => ({ t: 'fold', title, in: inside, open: false });
  it('with blank lines around what is in them, or without', () => {
    expect(read('<details>\n<summary>Why **not**</summary>\n\na **b**\n\n- c\n\n</details>')).toEqual([fold(['Why ', b('not')], p('a ', b('b')), { t: 'list', start: null, items: [{ done: null, in: [p('c')] }] })]);
    expect(read('<details>\n<summary>Why</summary>\na **b**\n</details>\nafter')).toEqual([fold(['Why'], p('a ', b('b'))), p('after')]);
    expect(read('<details><summary>Why</summary>a</details>')).toEqual([fold(['Why'], p('a'))]);
    expect(read('<details open>\n<summary>\nWhy\n</summary>\n- a\n- b\n</details>')).toEqual([fold(['Why'], { t: 'list', start: null, items: [{ done: null, in: [p('a')] }, { done: null, in: [p('b')] }] })]);
  });
  it('one in another, and one in a list', () => {
    expect(read('<details>\n<summary>A</summary>\n\na\n\n<details>\n<summary>B</summary>\n\nb\n\n</details>\n\nc\n\n</details>\n\nd')).toEqual([fold(['A'], p('a'), fold(['B'], p('b')), p('c')), p('d')]);
    expect(read('- x\n\n  <details>\n  <summary>A</summary>\n\n  a\n\n  </details>\n\n  y')).toEqual([{ t: 'list', start: null, items: [{ done: null, in: [p('x'), fold(['A'], p('a')), p('y')] }] }]);
  });
  it('with no name, with no end, and an end alone', () => {
    expect(read('<details>\n\na\n\n</details>')).toEqual([fold([], p('a'))]);
    expect(read('<details>\n<summary>A</summary>\n\na\n\nb')).toEqual([{ t: 'fold', title: ['A'], in: [p('a'), p('b')], open: true }]);
    expect(read('</details>\n\na')).toEqual([p('</details>'), p('a')]);
    expect(read('<details>\n<summary>A\n\na\n\n</details>\n\nb')).toEqual([fold(['A'], p('a')), p('b')]);
    expect(read('<details>\n<summary></details>\n\nb')).toEqual([fold([]), p('b')]);
    expect(read('<details>\n<summary>\n\n**A**\n\n</summary>\n\na\n\n</details>')).toEqual([fold([b('A')], p('a'))]);
    expect(read('<details>\n<summary>\n\n## A\n\n</summary>\n\na\n\n</details>')).toEqual([fold(['A'], p('a'))]);
    expect(read('<details>\n<summary>A</summary>\na\n</summary>\n</details>')).toEqual([fold(['A'], p('a'), p('</summary>'))]);
  });
  it('a name that begins like a list, a quote or anything else keeps its words', () => {
    for (const name of ['1. Install the tools', '- a dash first', '* a star', '> quoted', '2024. A year', '---', '| a | b |', '~~~ts', '[x]: y', '    set to the right', '<b>', '<!-- c -->']) {
      expect([name, read(`<details>\n<summary>${name}</summary>\n\na\n\n</details>`)]).toEqual([name, [fold([name.trim()], p('a'))]]);
      expect([name, read(`<details><summary>${name}</summary>a</details>`)]).toEqual([name, [fold([name.trim()], p('a'))]]);
    }
    expect(read('<details><summary>2024. A **year**</summary>a</details>')).toEqual([fold(['2024. A ', b('year')], p('a'))]);
    expect(read('<details>\n<summary>\n\n1. A **b**\n\n</summary>\n\na\n\n</details>')).toEqual([fold(['1. A ', b('b')], p('a'))]);
    expect(read('<details>\n<summary>\n\nA\n\n- b `c`\n\n</summary>\n\na\n\n</details>')).toEqual([fold(['A - b ', code('c')], p('a'))]);
    expect(read('<details>\n<summary>\nA\n- b\n</summary>\n\na\n\n</details>')).toEqual([fold(['A\n- b'], p('a'))]);
    // What is named in it is known all the same.
    expect(read('<details>\n<summary>1. [the rule][r]</summary>\n\na\n\n</details>\n\n[r]: https://example.com/r')).toEqual([fold(['1. ', { t: 'web', url: 'https://example.com/r', in: ['the rule'] }], p('a'))]);
  });
  it('named in code, or in the middle of a line, it folds nothing', () => {
    expect(read('the <details> of it\n\na')).toEqual([p('the <details> of it'), p('a')]);
    expect(read('<p>the <details> of it</p>\n\na')).toEqual([p('<p>the <details> of it</p>'), p('a')]);
    expect(read('```\n<details>\n```\n\na')).toEqual([{ t: 'code', lang: '', text: '<details>', open: false }, p('a')]);
    // Half a tag is text, wherever it is found.
    expect(read('<details')).toEqual([p('<details')]);
    expect(read('<details\n\na', { live: true })).toEqual([p('<details'), p('a')]);
  });
});

describe('a text no one would write', () => {
  /** How many pieces there are one in another, at most. */
  const deep = (x: unknown): number => (Array.isArray(x) ? Math.max(0, ...x.map(deep)) : typeof x === 'object' && x !== null ? 1 + Math.max(0, ...Object.values(x).map(deep)) : 0);
  it('goes only so deep: what is further in is there as it is written', () => {
    const over = read(`a${'<sup>b'.repeat(3000)}${'</sup>'.repeat(3000)}`);
    expect(deep(over)).toBeLessThan(100);
    expect(seen(over).replace(/<\/?sup>/g, '')).toBe(`a${'b'.repeat(3000)}`);
    const quotes = read(`${'> '.repeat(100)}a **b**`), lists = read(Array.from({ length: 100 }, (_, i) => `${'  '.repeat(i)}- a${i}`).join('\n')), marks = read(`${'*a '.repeat(100)}b${'*'.repeat(100)}`);
    const folds = read(Array.from({ length: 100 }, (_, i) => `<details>\n<summary>a${i}</summary>`).join('\n'));
    for (const all of [quotes, lists, marks, folds]) expect(deep(all)).toBeLessThan(100);
    expect(seen(quotes)).toMatch(/> a \*\*b\*\*$/);
    for (const all of [lists, folds]) for (let i = 0; i < 100; i++) expect(seen(all)).toContain(`a${i}`);
    expect(seen(marks).replace(/[*\s]/g, '')).toBe(`${'a'.repeat(100)}b`);
    // As deep as people go nothing changes, and however many there are one after another.
    expect(seen(read(`${'> '.repeat(12)}a **b**`))).toBe('a b');
    expect(seen(read(Array.from({ length: 60 }, () => '> **a** *b*').join('\n\nand\n\n')))).not.toMatch(/[*>]/);
  });
  it('with thousands of tags that never end takes no time', () => {
    expect(seen(read('<kbd>'.repeat(20_000)))).toBe('<kbd>'.repeat(20_000));
    expect(took(() => read('<kbd>'.repeat(20_000)), 1500)).toBeLessThan(1500);
  });
  it('with thousands of signs in a paragraph has them as they are written, and all else is what it is', () => {
    for (const m of ['a* ', '[a](', '[a][b]', '<!--', '~~a ', 'a] ', '<?', '<!A']) {
      const text = `# A title\n\n${m.repeat(8000)}\n\n1. one\n\n| a |\n|---|\n| b |\n\n\`\`\`ts\nx\n\`\`\``, all = read(text);
      expect(all.map((f) => f.t), m).toEqual(['h', 'p', 'list', 'table', 'code']);
      expect(all[1], m).toEqual(p(m.repeat(8000).trim()));
      expect(took(() => read(text), 1000), JSON.stringify(m)).toBeLessThan(1000);
    }
  });
  it('with hundreds of items or quotes in one line has them as they are written', () => {
    for (const m of ['- ', '1. ', '> ']) {
      const text = `# A title\n\n${m.repeat(3000)}a **b**`;
      expect(seen(read(text)).endsWith(`${m.repeat(2900)}a **b**`), m).toBe(true);
      expect(took(() => read(text), 1000), m).toBeLessThan(1000);
    }
    // Lines that only cut a text in parts are none.
    expect(read(`a\n\n${`${'- '.repeat(40)}\n\n- b\n\n`.repeat(300)}`).filter((f) => f.t === 'list').length).toBe(300);
  });
  it('with a word as long as a file takes no time either', () => {
    for (const word of ['a_'.repeat(50_000), 'a.b-c+'.repeat(20_000), 'www.a'.repeat(20_000)]) expect(took(() => read(`See ${word} **now**`), 2500), word.slice(0, 9)).toBeLessThan(2500);
    expect(seen(read(`See ${'a.b-c+'.repeat(20_000)} **now**, [https://example.com]`))).toMatch(/\+ now, \[https:\/\/example\.com\]$/);
    // What is between brackets leads there all the same.
    expect(read('See [https://example.com].')).toEqual([p('See [', { t: 'web', url: 'https://example.com', in: ['https://example.com'] }, '].')]);
  });
  it('a table of hundreds of columns has in its rows only the cells that are there', () => {
    const [table] = read(`${'|a'.repeat(300)}|\n${'|-'.repeat(300)}|\n${'|b|\n'.repeat(1000)}`);
    if (table?.t !== 'table') throw new Error();
    expect([table.head.length, table.rows.length, Math.max(...table.rows.map((r) => r.length))]).toEqual([300, 1000, 1]);
  });
  it('one with as many in its code, or here and there, is a text like any other', () => {
    for (const [before, code, after] of [['```html\n', '<td>*</td>\n', '```\n\n'], ['- a\n  ~~~c\n', '  char **a, *b;\n', '  ~~~\n- '], ['````md\n```\n', '**a** [b](c)\n', '````\n']]) {
      const all = read(`${before}${code!.repeat(3000)}${after}**bold**`);
      expect(seen(all)).toMatch(/\nbold$/);
    }
    for (const text of ['A **bold** and *light* one.\n\n'.repeat(3000), '- **a** b\n'.repeat(3000), `| a | b |\n|---|---|\n${'| **a** | *b* |\n'.repeat(3000)}`, '# **a**\n'.repeat(3000)]) expect(seen(read(text))).not.toContain('*');
  });
});

describe('what is said elsewhere in the text', () => {
  it('the mark of a note and the note', () => {
    expect(read('a[^x]\n\n[^x]: b **c**')).toEqual([p('a', { t: 'mark', id: 'x' }), { t: 'foot', id: 'x', in: [p('b ', b('c'))] }]);
  });
  it('a note or a link that is elsewhere is known from `defs`', () => {
    expect(line('a[^x] [b][y] [z]', { defs: defs({ y: 'https://example.com/y', z: 'src/z.ts' }, 'x') })).toEqual(['a', { t: 'mark', id: 'x' }, ' ', { t: 'web', url: 'https://example.com/y', in: ['b'] }, ' ', { t: 'file', path: 'src/z.ts', line: null, in: ['z'] }]);
    expect(read('    a[^x]', { defs: defs({}, 'x') })).toEqual([{ t: 'code', lang: '', text: 'a[^x]', open: false }]);
    expect(line('[B][The  Y]', { defs: defs({ 'the y': 'https://example.com/y' }) })).toEqual([{ t: 'web', url: 'https://example.com/y', in: ['B'] }]);
    // Said elsewhere first, that counts; said in the part itself, it is known there.
    expect(read('[b][y]\n\n[y]: https://example.com/2', { defs: defs({ y: 'https://example.com/1' }), live: true })).toEqual([p({ t: 'web', url: 'https://example.com/1', in: ['b'] })]);
    expect(line('[b][y]\n\n[y]: https://example.com/1\n[y]: https://example.com/2')).toEqual([{ t: 'web', url: 'https://example.com/1', in: ['b'] }]);
    expect(read('[b][y] c[^x]\n\n[y]: https://example.com/y\n[^x]: d', { live: true })).toEqual([p({ t: 'web', url: 'https://example.com/y', in: ['b'] }, ' c', { t: 'mark', id: 'x' }), { t: 'foot', id: 'x', in: [p('d')] }]);
  });
  it('is known in a section that folds, and in what else is read on its own', () => {
    const notes = '\n\n[r]: https://example.com/r\n[^t]: x', a: Inline = { t: 'web', url: 'https://example.com/r', in: ['a'] };
    for (const how of [{}, { live: true }]) {
      expect(read(`<details>\n<summary>f[^t]</summary>\n[a][r]\n</details>${notes}`, how).slice(0, 1)).toEqual([{ t: 'fold', title: ['f', { t: 'mark', id: 't' }], in: [p(a)], open: false }]);
      expect(read(`<div>[a][r]</div>\n\n> [r]: https://example.com/r`, how).slice(0, 1)).toEqual([p('<div>', a, '</div>')]);
    }
    expect(read('<details>\n<summary>f</summary>\n\n[a][r]\n\n[r]: https://example.com/r\n\n</details>')).toEqual([{ t: 'fold', title: ['f'], in: [p(a)], open: false }]);
    // The note ends before the code does begin.
    expect(read('<details>\n<summary>f</summary>\n\n    b\n</details>\n\n[^t]: x').slice(0, 1)).toEqual([{ t: 'fold', title: ['f'], in: [{ t: 'code', lang: '', text: 'b', open: false }], open: false }]);
    expect(read('<details>\n<summary>f</summary>\n    b\n</details>\n\n[^t]: x').slice(0, 1)).toEqual([{ t: 'fold', title: ['f'], in: [{ t: 'code', lang: '', text: 'b', open: false }], open: false }]);
  });
  it('one that isn’t there yet doesn’t show how it is written; one that never comes is text', () => {
    expect(line('a[^x] and [the **rule**][y]', { live: true })).toEqual(['a', { t: 'mark', id: 'x' }, ' and the ', b('rule')]);
    expect(line('a [^12] and [Rule][]', { live: true })).toEqual(['a ', { t: 'mark', id: '12' }, ' and Rule']);
    expect(line('![a][y]', { live: true })).toEqual([{ t: 'img', src: '', alt: 'a' }]);
    expect(line('a[^x] and [the **rule**][y]')).toEqual(['a[^x] and [the ', b('rule'), '][y]']);
    expect(line('an [aside] here', { live: true })).toEqual(['an [aside] here']);
  });
  it('signs that only look like one’s are there as they are written, until one is really said', () => {
    for (const text of [
      'dp[i][j] = dp[i-1][j] + dp[i][j-1]', '[1][2] and grid[row][col]', 'the cell [row][col] of it', 'rows[0][] and f(x)[a b][c]', '[i + 1][j] is next', 'the class [^abc] matches', 'x[^a-z]+ and y[^"]* too', 'a [^b] c', '[x][end of the notes]'
    ]) expect(line(text, { live: true })).toEqual([text]);
    expect(line('[i][j] and [^b]', { live: true, defs: defs({ j: 'src/j.ts' }, 'b') })).toEqual([{ t: 'file', path: 'src/j.ts', line: null, in: ['i'] }, ' and ', { t: 'mark', id: 'b' }]);
    expect(read('dp[i][j]\n\n[j]: src/j.ts', { live: true })).toEqual([p('dp', { t: 'file', path: 'src/j.ts', line: null, in: ['i'] })]);
  });
  it('a picture’s address is the one that is said, whatever is in it', () => {
    expect(line('![a][p]', { defs: defs({ p: 'https://example.com/later:/a.png' }) })).toEqual([{ t: 'img', src: 'https://example.com/later:/a.png', alt: 'a' }]);
  });
});

describe('while it is being written', () => {
  it('an address at the very end isn’t a link yet, with its name it is', () => {
    const last = { live: true, last: true };
    expect(line('see https://example.com/a', last)).toEqual(['see https://example.com/a']);
    expect(line('see https://example.com/a', { live: true })).toEqual(['see ', { t: 'web', url: 'https://example.com/a', in: ['https://example.com/a'] }]);
    expect(line('see https://example.com/a and', last)).toEqual(['see ', { t: 'web', url: 'https://example.com/a', in: ['https://example.com/a'] }, ' and']);
    expect(line('[x](https://example.com/a)', last)).toEqual([{ t: 'web', url: 'https://example.com/a', in: ['x'] }]);
    expect(line('see <https://example.com/a>', last)).toEqual(['see ', { t: 'web', url: 'https://example.com/a', in: ['https://example.com/a'] }]);
  });
  it('only at the very end: an address before it is over', () => {
    const last = { live: true, last: true }, web: Inline = { t: 'web', url: 'https://example.com/a', in: ['https://example.com/a'] }, bare = 'https://example.com/a';
    expect(read(`${bare}\n\nb`, last)).toEqual([p(web), p('b')]);
    expect(read(`- ${bare}\n- b`, last)).toEqual([{ t: 'list', start: null, items: [{ done: null, in: [p(web)] }, { done: null, in: [p('b')] }] }]);
    expect(read(`| a | b |\n|---|---|\n| ${bare} | ${bare}`, last)).toEqual([{ t: 'table', align: [null, null], head: [['a'], ['b']], rows: [[[web], [bare]]] }]);
    for (const [mark, t] of [['**', 'b'], ['*', 'i'], ['~~', 's']] as const) expect(line(`${mark}${bare}${mark}`, last)).toEqual([{ t, in: [bare] }]);
    expect(line(`**${bare}** b`, last)).toEqual([b(web), ' b']);
    expect(read(`<details>\n<summary>S</summary>\n\na\n\n</details> ${bare}\n\nb`, last)).toEqual([{ t: 'fold', title: ['S'], in: [p('a')], open: false }, p(web), p('b')]);
  });
  it('a section with no name and nothing in it isn’t there yet', () => {
    expect(read('<details>', { live: true, last: true })).toEqual([]);
    expect(read('<details>\n<summary></summary>', { live: true, last: true })).toEqual([]);
    expect(read('<details>\n<summary>W</summary>', { live: true, last: true })).toEqual([{ t: 'fold', title: ['W'], in: [], open: false }]);
  });
});

describe('a whole text', () => {
  it('has every kind of piece it was written with, and no mark in sight', () => {
    const all = read(SAMPLES.answer!);
    expect([...kinds(all)].sort()).toEqual(['alert', 'b', 'code', 'fold', 'foot', 'h', 'i', 'kbd', 'list', 'mark', 'p', 'rule', 's', 'table', 'web']);
    expect(seen(all)).toMatchInlineSnapshot(`
      "How the discounts work
      The total goes through three steps, always in this order, and lives in src/cart/total.ts:12. The old field discount isn't needed any more°.
      sum of the lines
      discount by tiers
      under 100 € none
      the rest is up to applyTiers
      tax, with the rounding up
      From	Off	Example
      0 €	none	80.00 €
      100 €	5%	114.00 €
      250 €	10%	270.00 €
      export function applyTiers(sum: Money): Money {
        const tier = TIERS.find((t) => sum >= t.from); // from the top
        return tier ? sum * (1 - tier.off) : sum;
      }
      The discount comes before the tax: another order is another price.
      ☑function and tests
      ☐label in the cart
      Why not in the database
      The tiers change twice a year: a constant is read and tried better.
      To try it: ⌘ ⇧ B, then
      -return addVat(lines);
      +return addVat(applyTiers(lines));
      ―
      A component like <Price /> written in the text stays in sight, and $5 stays $5.
      It can still be read in old orders."
    `);
  });
  it('that is only text stays as it was written', () => {
    const all = read(SAMPLES.literal!);
    expect([...kinds(all)]).toEqual(['p']);
    expect(seen(all)).toBe(SAMPLES.literal!.trimEnd().replace(/\n\n/g, '\n').replace(/\\(?=\S)/g, ''));
  });
  it('of HTML that is no use here can be read, and does nothing', () => {
    expect(read('<div>\n**a** and `b`\n</div>')).toEqual([p('<div>\n', b('a'), ' and ', code('b'), '\n</div>')]);
    const all = read(SAMPLES['html-text']!);
    expect([...kinds(all)].sort()).toEqual(['b', 'p']);
    expect(seen(all).replace(/\s+/g, ' ')).toBe(SAMPLES['html-text']!.trim().replace('**bold**', 'bold').replace(/\s+/g, ' '));
  });
});
