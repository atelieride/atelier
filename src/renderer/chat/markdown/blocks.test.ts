import { describe, expect, it } from 'vitest';
import { took } from '../../../../tests/support/in-time';
import { Blocks } from './blocks';

/** A text written a character at a time. */
const typed = (text: string): Blocks => { const b = new Blocks(); for (const c of text) b.push(c); return b; };
/** Its finished pieces and what is open; `…` before one that is more of the block before it. */
const state = (b: Blocks) => [b.done.map((p) => (p.more ? `…${p.text}` : p.text)), b.more ? `…${b.open}` : b.open];
/** What it says of links and notes. */
const said = (b: Blocks) => [Object.fromEntries(b.defs.links), [...b.defs.notes]];

describe('a text split in blocks while it is written', () => {
  it('a block is finished once the next one has its first line', () => {
    const b = new Blocks();
    b.push('a **b**\n\n');
    expect(state(b)).toEqual([[], 'a **b**\n\n']);
    b.push('- c');
    expect(state(b)).toEqual([[], 'a **b**\n\n- c']);
    b.push('\n- d');
    expect(state(b)).toEqual([['a **b**'], '- c\n- d']);
  });
  it('one that looked like another isn’t taken for it', () => {
    expect(state(typed('1. a\n\n2'))).toEqual([[], '1. a\n\n2']);
    expect(state(typed('1. a\n\n2. b\n\nc\n'))).toEqual([['1. a', '…2. b'], 'c\n']);
    // A line under the words of a table that never was: they are one paragraph.
    const table = new Blocks();
    for (const more of ['Line one\nLine two\n:-', ')\n\nnext\n']) table.push(more);
    expect(state(table)).toEqual([['Line one\nLine two\n:-)'], 'next\n']);
    expect(state(typed('a\n| b |\n|---|\n'))).toEqual([['a'], '| b |\n|---|\n']);
    expect(state(typed('a\n-'))).toEqual([[], 'a\n-']);
    expect(state(typed('a\n- b\n'))).toEqual([['a'], '- b\n']);
    expect(state(typed('- a\n**b** c\nd\n'))).toEqual([[], '- a\n**b** c\nd\n']);
    expect(state(typed('a\n\n    b\n\n    c\n'))).toEqual([['a'], '    b\n\n    c\n']);
  });
  it('code is one block, whatever is in it, until its marks', () => {
    const b = typed('```md\n# a\n\n- b\n\n~~~\n``\n````ts\n');
    expect(state(b)).toEqual([[], '```md\n# a\n\n- b\n\n~~~\n``\n````ts\n']);
    b.push('```');
    b.push('\nc\n');
    expect(state(b)).toEqual([['```md\n# a\n\n- b\n\n~~~\n``\n````ts\n```'], 'c\n']);
    expect(state(typed('  ~~~~\na\n~~~\n   ~~~~~  \nb\n'))).toEqual([['  ~~~~\na\n~~~\n   ~~~~~  '], 'b\n']);
    // Marks that begin a line, but no code.
    expect(state(typed('```a``` b\n\nc\n'))).toEqual([['```a``` b'], 'c\n']);
  });
  it('a section that folds is one block, with all that is in it', () => {
    const whole = '<details>\n<summary>A</summary>\n\na\n\n<details>\n\nb\n\n</details>\n\n```\n</details>\n```\n\n</details>';
    expect(state(typed(whole.slice(0, -1)))).toEqual([[], whole.slice(0, -1)]);
    expect(state(typed(`${whole}\n\nc\n`))).toEqual([[whole], 'c\n']);
    expect(state(typed('a\n\n</details>\n\nb\n'))).toEqual([['a', '</details>'], 'b\n']);
    expect(state(typed('</details>\n\n<details>\n\na\n\n</details>\n\nb\n'))).toEqual([['</details>', '<details>\n\na\n\n</details>'], 'b\n']);
    expect(state(typed('<details>\n<summary>A\n\na\n\n</details>\n\nb\n'))).toEqual([['<details>\n<summary>A\n\na\n\n</details>'], 'b\n']);
    expect(state(typed('<p>the <details> of it</p>\n\na\n\nb\n'))).toEqual([['<p>the <details> of it</p>', 'a'], 'b\n']);
  });
  it('each item of a list is finished once the next one has its first line, and so is each row of a table', () => {
    const b = typed('- a\n- b');
    expect(state(b)).toEqual([[], '- a\n- b']);
    b.push('\n');
    expect(state(b)).toEqual([['- a'], '…- b\n']);
    b.push('  b2\n\n  b3\n- c');
    expect(state(b)).toEqual([['- a'], '…- b\n  b2\n\n  b3\n- c']);
    b.push('\n\nd');
    expect(state(b)).toEqual([['- a', '…- b\n  b2\n\n  b3'], '…- c\n\nd']);
    b.push('\n');
    expect(state(b)).toEqual([['- a', '…- b\n  b2\n\n  b3', '…- c'], 'd\n']);
    // A line that may be more of the item before it: `- a`, then `-b`.
    expect(state(typed('- a\n- b\n-'))).toEqual([['- a'], '…- b\n-']);
    expect(state(typed('- a\n- b\n-c\n- d\n'))).toEqual([['- a', '…- b\n-c'], '…- d\n']);
    // Code with no end in one of them ends with it.
    expect(state(typed('- a\n- ```\n- b\n- c\n'))).toEqual([['- a', '…- ```', '…- b'], '…- c\n']);
    expect(state(typed('- a\n- ```\n\nb\n\nc\n'))).toEqual([['- a', '…- ```\n', 'b'], 'c\n']);
    // Another list is another block, and so is what comes after it.
    expect(state(typed('- a\n- b\n+ c\n+ d\n'))).toEqual([['- a', '…- b', '+ c'], '…+ d\n']);
    expect(state(typed('3. a\n4. b\n5. c\n'))).toEqual([['3. a', '…4. b'], '…5. c\n']);
    const t = typed('| a |\n|:-:|\n| b |\n| c |\n');
    expect(state(t)).toEqual([['| a |\n|:-:|\n| b |'], '…| a |\n|:-:|\n| c |\n']);
    t.push('| d |\n\ne\n');
    expect(state(t)).toEqual([['| a |\n|:-:|\n| b |', '…| a |\n|:-:|\n| c |\n| d |'], 'e\n']);
    // In a quote, or in a section that folds, it is one block with the rest.
    expect(state(typed('> - a\n> - b\n> - c\n'))).toEqual([[], '> - a\n> - b\n> - c\n']);
    const fold = '<details>\n\n- a\n- b\n- c\n\n</details>';
    expect(state(typed(`${fold}\n\nd\n`))).toEqual([[fold], 'd\n']);
  });
  it('one that is over is all of it, and a section ended twice changes nothing of the next', () => {
    const b = typed('- a\n- b\n- c');
    b.end();
    expect(state(b)).toEqual([['- a', '…- b\n- c'], '']);
    const twice = '<details>\n\na\n\n</details>\n</details>\n\n<details>\n\nb\n\n</details>\n\nc\n', all = new Blocks();
    all.set(twice);
    expect(state(all)).toEqual([['<details>\n\na\n\n</details>\n</details>', '<details>\n\nb\n\n</details>'], 'c\n']);
  });
  it('in one go, or in any pieces, the blocks are the same', () => {
    const text = '# a\n\nb\n\n- c\n\n  d\n\n```\ne\n\nf\n```\n\n| g |\n|---|\n| h |\n\n> i\n\nj';
    const all = new Blocks();
    all.set(text);
    for (const size of [1, 2, 3, 7, 50]) {
      const b = new Blocks();
      for (let i = 0; i < text.length; i += size) b.push(text.slice(i, i + size));
      expect(state(b)).toEqual(state(all));
    }
  });
  it('words set to the right after a link’s address are words, not code', () => {
    expect(state(typed('[x]: https://example.com/x\n\ta **b**\n\nc\n'))).toEqual([['[x]: https://example.com/x', 'a **b**'], 'c\n']);
    expect(state(typed('  - a\n  - b\n\nc\n'))).toEqual([['  - a', '…  - b'], 'c\n']);
  });
  it('lines that end the way of Windows are lines all the same', () => {
    expect(state(typed('a\r\n\r\n```\r\nb\r\n```\r\nc\r\n'))).toEqual([['a', '```\nb\n```'], 'c\n']);
    // What is before the first word counts too: four blanks make it code.
    const right = new Blocks();
    for (const more of ['\n  ', '  a\n\nb\n']) right.push(more);
    expect(state(right)).toEqual([['    a'], 'b\n']);
    // And the mark some programs put at the beginning of a text is no part of it.
    for (const b of [typed('\uFEFF# a\n\nb\n'), (() => { const all = new Blocks(); all.set('\uFEFF# a\n\nb\n'); return all; })()]) expect(state(b)).toEqual([['# a'], 'b\n']);
  });
});

describe('a text that is over', () => {
  it('has no open part, and its last line counts for what it says', () => {
    const b = typed('a[^1] [x]\n\nb\n\n[x]: https://example.com/x\n[^1]: c');
    expect(state(b)).toEqual([['a[^1] [x]', 'b'], '[x]: https://example.com/x\n[^1]: c']);
    b.end();
    expect(state(b)).toEqual([['a[^1] [x]', 'b', '[x]: https://example.com/x', '[^1]: c'], '']);
    expect(said(b)).toEqual([{ x: 'https://example.com/x' }, ['1']]);
    const code = typed('```ts\na\n\nb');
    code.end();
    expect(state(code)).toEqual([['```ts\na\n\nb'], '']);
    const none = typed(' \n\n');
    none.end();
    expect(state(none)).toEqual([[], '']);
  });
  it('is the same said twice, and begins again when it goes on after all', () => {
    const b = typed('a\n\nb');
    b.end();
    const { done } = b;
    b.end();
    b.set('a\n\nb');
    expect(b.done).toBe(done);
    b.set('a\n\nb **c');
    expect(state(b)).toEqual([[], 'a\n\nb **c']);
    b.end();
    b.push('**\n');
    expect(state(b)).toEqual([['a'], 'b **c**\n']);
  });
});

describe('a text that is there already', () => {
  it('goes on from what it was, or begins again', () => {
    const b = new Blocks();
    b.set('a\n\nb\n\nc');
    const { done } = b;
    b.set('a\n\nb\n\nc\n\nd\n');
    expect(state(b)).toEqual([['a', 'b', 'c'], 'd\n']);
    expect(b.done.slice(0, done.length)).toEqual(done);
    b.set('a\n\nx\n\ny\n');
    expect(state(b)).toEqual([['a', 'x'], 'y\n']);
    b.set('');
    expect(state(b)).toEqual([[], '']);
    b.set('[x]: https://example.com/x\n\n```\na\n');
    expect(said(b)).toEqual([{ x: 'https://example.com/x' }, []]);
    b.set('- a\n- b\n');
    b.set('a\n\nb\n');
    expect(state(b)).toEqual([['a'], 'b\n']);
    expect(said(b)).toEqual([{}, []]);
  });
  it('a new list each time it changes, the same one until then', () => {
    const b = new Blocks();
    b.push('a\n\nb\n');
    const { done } = b;
    b.push('more');
    expect(b.done).toBe(done);
    b.push('\n\nc\n');
    expect(b.done).not.toBe(done);
    expect(b.done[0]).toBe(done[0]);
    expect(done).toHaveLength(1);
  });
});

describe('what a text says of its links and notes', () => {
  it('is known as soon as it is written, for all of its blocks', () => {
    const b = typed('[a][x] and b[^1] [^two]\n\n[x]: https://example.com/x\n');
    expect(said(b)).toEqual([{ x: 'https://example.com/x' }, []]);
    b.push('[The  Y]: <src/y.ts> "Y"\n\n[^1]: note **c**\n\n    more\n');
    expect(said(b)).toEqual([{ x: 'https://example.com/x', 'the y': 'src/y.ts' }, ['1']]);
    const { defs } = b;
    b.push('\nlast');
    expect(b.defs).toBe(defs);
    b.push('\n\nand\n');
    expect(b.defs).toBe(defs);
  });
  it('wherever it is said, and as it was said first', () => {
    expect(said(typed('> a\n>\n> [x]: src/x.ts\n\n- b\n\n  [y]: src/y.ts\n- [z]: src/z.ts\n- c\n\n[x]: src/other.ts\n\nd\n'))).toEqual([{ x: 'src/x.ts', y: 'src/y.ts', z: 'src/z.ts' }, []]);
  });
  it('once its line is over: half an address is none', () => {
    const b = new Blocks();
    b.set('a\n\n[x]: https://exam');
    expect(said(b)).toEqual([{}, []]);
    b.set('a\n\n[x]: https://example.com/x\n');
    expect(said(b)).toEqual([{ x: 'https://example.com/x' }, []]);
  });
  it('is the same nothing in most of them', () => {
    const b = typed('a [b](c) [d]\n\n```\n[x]: y\n```\n\ne\n');
    expect(said(b)).toEqual([{}, []]);
    expect(b.defs).toBe(new Blocks().defs);
  });
});

// Far more than these take, on a slow computer busy with other tests too; reading it all again at each piece takes far longer still.
it('200 KB in 5,000 pieces: hardly any time a piece', () => {
  const one = 'The total takes **three steps**, always in this order, in `src/cart/total.ts`.\n\n1. sum of the lines\n2. discount by tiers\n   - under 100 € none\n3. tax\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n';
  const text = one.repeat(Math.ceil(200_000 / one.length)), size = Math.floor(text.length / 5000), all: number[] = [], b = new Blocks();
  for (let i = 0; i < text.length; i += size) { const at = performance.now(); b.push(text.slice(i, i + size)); all.push(performance.now() - at); }
  all.sort((x, y) => x - y);
  expect(all.length).toBeGreaterThanOrEqual(5000);
  expect(all[Math.floor(all.length / 2)]).toBeLessThan(4);
  expect(all[Math.floor(all.length * 0.99)]).toBeLessThan(80);
});

it('words on one line, or a long piece of code with others in it, cost nothing until something can end', () => {
  const taken = (text: string, size: number, most: number) => took(() => { const b = new Blocks(); for (let i = 0; i < text.length; i += size) b.push(text.slice(i, i + size)); }, most);
  expect(taken('word '.repeat(6000), 60, 200)).toBeLessThan(200);
  expect(taken(`\`\`\`\`md\n${'```ts\nconst a = 1;\n```\n'.repeat(4500)}`, 20, 2000)).toBeLessThan(2000);
});
