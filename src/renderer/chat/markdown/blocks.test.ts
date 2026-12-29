import { describe, expect, it } from 'vitest';
import { Blocks } from './blocks';

/** A text written a character at a time. */
const typed = (text: string): Blocks => { const b = new Blocks(); for (const c of text) b.push(c); return b; };
const state = (b: Blocks) => [b.done, b.open];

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
    expect(state(typed('1. a\n\n2. b\n\nc\n'))).toEqual([['1. a\n\n2. b'], 'c\n']);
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
    expect(state(typed('  - a\n  - b\n\nc\n'))).toEqual([['  - a\n  - b'], 'c\n']);
  });
  it('lines that end the way of Windows are lines all the same', () => {
    expect(state(typed('a\r\n\r\n```\r\nb\r\n```\r\nc\r\n'))).toEqual([['a', '```\nb\n```'], 'c\n']);
  });
});

describe('a text that is over', () => {
  it('has no open part, and its last line counts for what it says', () => {
    const b = typed('a[^1] [x]\n\nb\n\n[x]: https://example.com/x\n[^1]: c');
    expect(state(b)).toEqual([['a[^1] [x]', 'b'], '[x]: https://example.com/x\n[^1]: c']);
    b.end();
    expect(state(b)).toEqual([['a[^1] [x]', 'b', '[x]: https://example.com/x', '[^1]: c'], '']);
    expect(b.defs).toBe('[^1]: .\n\n[x]: https://example.com/x\n');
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
    expect(b.done).toEqual(['a', 'b', 'c']);
    expect(b.done.slice(0, done.length)).toEqual(done);
    b.set('a\n\nx\n\ny\n');
    expect(state(b)).toEqual([['a', 'x'], 'y\n']);
    b.set('');
    expect(state(b)).toEqual([[], '']);
    b.set('[x]: https://example.com/x\n\n```\na\n');
    expect(b.defs).toBe('[x]: https://example.com/x\n');
    b.set('a\n\nb\n');
    expect(state(b)).toEqual([['a'], 'b\n']);
    expect(b.defs).toBe('');
  });
  it('a new list each time it changes, the same one until then', () => {
    const b = new Blocks();
    b.push('a\n\nb\n');
    const { done } = b;
    b.push('more');
    expect(b.done).toBe(done);
    b.push('\n\nc\n');
    expect(b.done).not.toBe(done);
    expect(done).toEqual(['a']);
  });
});

describe('what a text says of its links and notes', () => {
  it('is known as soon as it is written, for all of its blocks', () => {
    const b = typed('[a][x] and b[^1] [^two]\n\n[x]: https://example.com/x\n');
    expect(b.defs).toBe('[x]: https://example.com/x\n');
    b.push('[y]: <src/y.ts> "Y"\n\n[^1]: note **c**\n\n    more\n');
    expect(b.defs).toBe('[^1]: .\n\n[x]: https://example.com/x\n[y]: <src/y.ts> "Y"\n');
    b.push('\nlast');
    expect(b.defs).toBe('[^1]: .\n\n[x]: https://example.com/x\n[y]: <src/y.ts> "Y"\n');
  });
  it('is nothing in most of them', () => {
    expect(typed('a [b](c) [d]\n\n```\n[x]: y\n```\n\ne\n').defs).toBe('');
  });
});

// Far more than these take, on a slow computer busy with other tests too; reading it all again at each piece takes far longer still.
it('200 KB in 5,000 pieces: hardly any time a piece', () => {
  const one = 'The total takes **three steps**, always in this order, in `src/cart/total.ts`.\n\n1. sum of the lines\n2. discount by tiers\n   - under 100 € none\n3. tax\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n';
  const text = one.repeat(Math.ceil(200_000 / one.length)), size = Math.floor(text.length / 5000), took: number[] = [], b = new Blocks();
  for (let i = 0; i < text.length; i += size) { const at = performance.now(); b.push(text.slice(i, i + size)); took.push(performance.now() - at); }
  took.sort((x, y) => x - y);
  expect(took.length).toBeGreaterThanOrEqual(5000);
  expect(took[Math.floor(took.length / 2)]).toBeLessThan(2);
  expect(took[Math.floor(took.length * 0.99)]).toBeLessThan(40);
});

it('words on one line, or a long piece of code with others in it, cost nothing until something can end', () => {
  const taken = (text: string, size: number) => { const b = new Blocks(), from = performance.now(); for (let i = 0; i < text.length; i += size) b.push(text.slice(i, i + size)); return performance.now() - from; };
  expect(taken('word '.repeat(6000), 60)).toBeLessThan(200);
  expect(taken(`\`\`\`\`md\n${'```ts\nconst a = 1;\n```\n'.repeat(4500)}`, 20)).toBeLessThan(2000);
});
