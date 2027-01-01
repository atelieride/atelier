import { describe, expect, it } from 'vitest';
import { kinds } from '../../../../tests/support/chat-words';
import { took } from '../../../../tests/support/in-time';
import { closed } from './open';
import { read } from './tree';

/** What is written so far → what is drawn of it. `=`: all of it, as it is. */
const all = (rows: [string, string][]) => { for (const [text, drawn] of rows) expect([text, closed(text).trimEnd()]).toEqual([text, (drawn === '=' ? text : drawn).trimEnd()]); };

describe('marks with no end yet', () => {
  it('are closed, whatever is in them', () => {
    all([
      ['a **b', 'a **b**'], ['a *b', 'a *b*'], ['a ***b', 'a ***b***'], ['a __b', 'a __b__'], ['a _b', 'a _b_'], ['a ~~b', 'a ~~b~~'],
      ['**a *b', '**a *b***'], ['*a **b', '*a **b***'], ['~~a **b', '~~a **b**~~'], ['_a **b', '_a **b**_'], ['**a _b', '**a _b_**'],
      ['**a** *b', '**a** *b*'], ['**a**: b **c', '**a**: b **c**'], ['**a:', '**a:**'], ['**a b ', '**a b**'], ['**a\nb', '**a\nb**'], ['## a **b', '## a **b**'],
      ['- **a', '- **a**'], ['> **a\n> b', '> **a\n> b**'], ['> - x\n>   **a\n>   b', '> - x\n>   **a\n>   b**'], ['“**a', '“**a**'], ['(*a', '(*a*']
    ]);
  });
  it('half closed, are closed', () => {
    all([['a **b*', 'a **b**'], ['a ***b*', 'a ***b***'], ['a ***b**', 'a ***b***'], ['a ~~b~', 'a ~~b~~'], ['__a_', '__a__'], ['**a *b*', '**a *b***'], ['**a *b**', '**a *b***'], ['**a**', '='], ['*a*', '='], ['***a***', '=']]);
  });
  it('with nothing after them aren’t there yet', () => {
    all([['a **', 'a'], ['a *', 'a'], ['a ~~', 'a'], ['a ~', 'a'], ['a _', 'a'], ['a **b **', 'a **b**'], ['**a `', '**a**'], ['**a [', '**a**'], ['a **[', 'a'], ['a **`', 'a'], ['a ***', 'a'], ['a **\\', 'a'], ['a **"', 'a **"**']]);
  });
  it('are left alone where they are only signs', () => {
    all([
      ['count(*) is', '='], ['2**10 and', '='], ['5*3 is', '='], ['a * b', '='], ['snake_case_name', '='], ['f(*)', '='], ['a/**/b', '='], ['src/**/*.ts and', '='], ['about ~100', '='], ['~~~', ''],
      ['the price* is', '='], ['2**', '2'], ['snake_', 'snake'], ['\\*a', '='], ['\\**a', '\\**a*'], ['a **b**c', '=']
    ]);
  });
  it('after a word without spaces between words, begin all the same', () => {
    all([['总价要经过**三个', '总价要经过**三个**'], ['合計は**三', '合計は**三**'], ['un**believ', '=']]);
  });
  it('are only text once a blank line has come', () => {
    all([['a **b\n\n', '='], ['> a **b\n>\n', '='], ['a `b\n\nc', '=']]);
  });
  it('are only text once their line is over, where a line is all there is', () => {
    all([['# a **b\n', '='], ['| a |\n|---|\n| **c |', '='], ['| a | b |\n|---|---|\n| **c | *d', '| a | b |\n|---|---|\n| **c | *d*']]);
  });
  it('open and close as Markdown has it, beside a sign or in a word', () => {
    all([
      ['合計**（税込', '='], ['合計**_b', '合計**_b_**'], ['合計_b', '='], ['合* 合*b', '合* 合*b*'], ['**_b_**c', '='], ['_a_b', '_a_b_'], ['*a**b', '*a**b*'], ['*a _b c* d', '='], ['*a _b*', '='], ['x ~~~a', '='], ['Files in **/*.ts', '=']
    ]);
    // A name that begins with a point is bold all the same, once it is there.
    all([['edit **.', 'edit'], ['edit **.env', 'edit **.env**'], ['edit _.env', 'edit _.env_'], ['**.env**', '='], ['a **. b', '='], ['so **...', 'so **...']]);
    // Two that begin and none that ends: both are closed.
    expect(kinds(read(closed('**a.**b')))).toEqual(new Set(['p', 'b']));
  });
});

describe('code in a line', () => {
  it('is closed with the marks it began with', () => {
    all([['a `b', 'a `b`'], ['a ``b `c', 'a ``b `c``'], ['a ``b`', 'a ``b``'], ['a ``b ``', '='], ['**a `b', '**a `b`**'], ['a `**b', 'a `**b`'], ['a `b\\', 'a `b\\`'], ['a `b\nc', 'a `b\nc`'], ['a ` b', 'a ` b `'], ['a `b``', 'a `b`']]);
  });
  it('isn’t there while it is empty', () => {
    all([['a `', 'a'], ['a ``', 'a'], ['a ` ', 'a'], ['a `b` `', 'a `b`']]);
  });
});

describe('links', () => {
  it('show their words until the address is whole', () => {
    all([
      ['see [', 'see'], ['see [the', 'see the'], ['see [the rule]', 'see the rule'], ['see [the rule](', 'see the rule'], ['see [the rule](https://exam', 'see the rule'], ['see [the rule](https://example.com/a "Ti', 'see the rule'],
      ['see [the rule](https://example.com/a)', '='], ['see [a](https://example.com/cart_(shop)', 'see a'], ['see [a](https://example.com/cart_(shop))', '='], ['see [a](<https://example.com/a b', 'see a'],
      ['see [the **ru', 'see the **ru**'], ['see [**the', 'see **the**'], ['**see [the', '**see the**'], ['**see [the](https://e', '**see the**'], ['see [`a', 'see `a`'], ['see [a][ru', 'see a'], ['see [a][rule]', '='],
      ['- [the rule](https://e', '- the rule'], ['a [b](c) [d', 'a [b](c) d'], ['> [a](https://example.com/x\n> "the ti', '> a'], ['[**a](https://example.com/x) b', '='], ['[https://example.com/a](https://exam', 'https://example.com/a'], ['see [a <https://exam', 'see a https://exam']
    ]);
  });
  it('with a bracket that isn’t one’s', () => {
    all([['an array[0] is', '='], ['an array[0', '='], ['[sic] is', '='], ['an [aside] is', '='], ['an [aside](', 'an aside'], ['an [aside]( is', 'an aside'], ['an [aside](is it', '='], ['a [b\nc', 'a b\nc'], ['an array[0]', '='], ['an [aside]*', 'an [aside]'], ['an [aside][', 'an aside'], ['an [aside][**', 'an aside'], ['a] b', '='], ['a](b', '='], ['a][b', '=']]);
    // What stands right after a name or a call is one of its parts.
    all([['f(x)[0', '='], ['f(x)[0]', '='], ['f(x)[0](', 'f(x)[0]('], ['f(x)[0](https://example.com/a)', '='], ['dp[i][j', '='], ['dp[i][j]', '='], ['f([a', 'f(a'], ['**a** [b', '**a** b'], ['文档[链', '文档链']]);
    all([[`see [${'a word '.repeat(40)}`, '=']]);
  });
  it('an address on its own, half way', () => {
    all([['see <', 'see'], ['see <https:/', 'see https:/'], ['see <https://example.com/a_b', 'see https://example.com/a_b'], ['see <https://example.com/a>', '='], ['see https://example.com/a_b_', 'see https://example.com/a_b'], ['**https://example.com/a', '**https://example.com/a**'], ['see <mailto:me', 'see mailto:me'], ['<https://example.com/a b', '='], ['https://example.com/?q=*a b', '='], ['xhttps://example.com/?q=*a b', 'xhttps://example.com/?q=*a b*']]);
  });
  it('a line that may be what a link or a note stands for waits', () => {
    all([['[', ''], ['[rule', ''], ['[rule]', ''], ['[rule]:', ''], ['[rule]: ', ''], ['[rule]: https://e', '='], ['[rule](https://e', 'rule'], ['[rule](https://e)', '='], ['a\n\n[rule', 'a'], ['[^1', ''], ['[^1]: ', ''], ['[^1]: a **b', '[^1]: a **b**'], ['[rule] is', '='], ['a\n\n[^1]:\n', 'a']]);
  });
  it('a note’s mark is a number from the start', () => {
    all([['a[', 'a'], ['a[^', 'a'], ['a[^1', 'a'], ['a[^1]', '='], ['a **b[^1', 'a **b**'], ['a [^1]', '=']]);
  });
  it('a picture is only its place', () => {
    all([['see !', 'see'], ['wow!', '='], ['see ![', 'see ![]()'], ['see ![The ca', 'see ![The ca]()'], ['see ![The cart]', 'see ![The cart]()'], ['see ![The cart](docs/c', 'see ![The cart]()'], ['see ![The cart](docs/cart.png)', '='], ['a![b](https://e', 'a![b]()'], ['![a ![b', '![a ![b]()]()'], ['![a **b', '![a **b**]()'], ['[![The build](https://e', '![The build]()'], ['a [![The build](https://example.com/b.svg)](https://e', 'a ![The build](https://example.com/b.svg)']]);
  });
});

describe('HTML', () => {
  it('a tag half written isn’t there, and one with no end is closed', () => {
    all([['press <k', 'press'], ['press <kbd', 'press'], ['press <kbd>', 'press'], ['press <kbd>B', 'press <kbd>B</kbd>'], ['press <kbd>B</', 'press <kbd>B</kbd>'], ['press <kbd>B</kb', 'press <kbd>B</kbd>'], ['press <kbd>B</kbd>', '='], ['press <kbd>**B', 'press <kbd>**B**</kbd>'], ['**press <kbd>B', '**press <kbd>B</kbd>**'], ['a<br', 'a'], ['a<br>b', '='], ['10<sup>3', '10<sup>3</sup>']]);
  });
  it('one that ends nowhere hides nothing of what comes after it', () => {
    all([['a <br', 'a'], ['a <br /', 'a'], ['a <br and then', '='], ['a <sub and then some', '='], ['a <details op', 'a'], ['a <details class="x" ope', 'a'], ['a <kbd class="x y', 'a'], ['a <kbd> b', 'a <kbd> b</kbd>']]);
  });
  it('one that is only text can be read as it comes', () => {
    all([['a <Pri', '='], ['a <Price val', '='], ['a <Price /> **b', 'a <Price /> **b**'], ['a < b', '='], ['a <', 'a'], ['if a<b and', '='], ['<div>\n**a', '<div>\n**a**'], ['a <x y="**b', 'a <x y="**b**'], ['<!-- **a --> b', '='], ['<!-- **a -->', '=']]);
  });
  it('sections that fold', () => {
    all([['<det', ''], ['<details', ''], ['<details>\n<summ', '<details>'], ['<details>\n<summary>Why **n', '<details>\n<summary>Why **n**</summary>'], ['<details>\n<summary>Why</sum', '<details>\n<summary>Why</summary>'], ['<details>\n<summary>Why</summary>\na **b', '<details>\n<summary>Why</summary>\na **b**'], ['<details>\n<summary>Why</summary>\n\na\n\n</deta', '<details>\n<summary>Why</summary>\n\na']]);
  });
});

describe('a line that can’t be told yet waits', () => {
  it('only the marks of a title, a list, a quote, a rule', () => {
    all([
      ['#', ''], ['## ', ''], ['## T', '='], ['a\n#', 'a'], ['-', ''], ['- ', ''], ['- a\n- ', '- a'], ['- a\n  - ', '- a'], ['+ ', ''], ['* ', ''], ['*', ''], ['1', ''], ['12.', ''], ['1. ', ''], ['1. a\n2', '1. a'], ['1. a\n\n2', '1. a'], ['1) ', ''],
      ['>', ''], ['> ', ''], ['> a\n>', '> a'], ['> - ', ''], ['a\n-', 'a'], ['a\n--', 'a'], ['a\n---', 'a'], ['a\n---\n', '='], ['a\n=', 'a'], ['a\n===\n', '='], ['---', ''], ['---\n', '='], ['* *', ''], ['***', ''], ['_', ''], ['1. a\n2. ***', '1. a'], ['1. a\n2. ***b', '1. a\n2. ***b***'], ['- a\n- ---', '- a'], ['1. a\n2. #', '1. a'], ['> 1. a\n> 2. **', '> 1. a'], ['1. a\n2. |', '1. a'], ['- a\n-- b', '='], ['2 is', '='], ['-5 is', '=']
    ]);
  });
  it('or what is only that until the sign after it can be told', () => {
    all([['- -- `', ''], ['a\n-- `', 'a'], ['a **b\n== `', 'a **b**'], ['a\n-- [', 'a'], ['- a\n- -- **', '- a'], ['> a\n> -- `', '> a'], ['a\nb\n--- `', 'a\nb'], ['| a `', ''], ['a\n-- `b', 'a\n-- `b`'], ['- -- `b', '- -- `b`'], ['- [x] -- `', '- [x] --'], ['- 2 *', '- 2'], ['== --\n!', '== --']]);
  });
  it('a box to tick', () => {
    all([['- [', ''], ['- [ ', ''], ['- [ ]', ''], ['- [ ] ', ''], ['- [x]', ''], ['- [x] a', '='], ['- [x] a\n- [', '- [x] a'], ['1. [X', '']]);
  });
  it('a box by its kind', () => {
    all([['> [', ''], ['> [!', ''], ['> [!WARN', ''], ['> [!WARNING]', ''], ['> [!WARNING]\n', '='], ['> [!WARNING]\n> **a', '> [!WARNING]\n> **a**'], ['> [!WARNING] a', '=']]);
  });
  it('a table until its second line is over', () => {
    all([
      ['|', ''], ['| a', ''], ['| a | b |', ''], ['| a | b |\n', ''], ['| a | b |\n|', ''], ['| a | b |\n|---|', ''], ['| a | b |\n|---|---|', ''], ['| a | b |\n|---|---|\n', '='], ['x\n| a | b |\n|--', 'x'], ['| a | b |\nc', '='],
      ['| a |\n|---|\n|', '| a |\n|---|'], ['| a |\n|---|\n| ', '| a |\n|---|'], ['| a |\n|---|\n| **x', '| a |\n|---|\n| **x**'], ['| a |\n|---|\n| **x** | `y', '| a |\n|---|\n| **x** | `y`'], ['| a | b |\n|---|---|\n| x | **', '| a | b |\n|---|---|\n| x |'], ['| a |\n|---|\n| **x** |', '='], ['| a |\n|---|\n| [x](http', '| a |\n|---|\n| x'], ['> | a |', ''], ['- | a |\n  |--', ''], ['| a | b |\n\n', '='],
      ['| a |\n|---|\n| `x\\', '| a |\n|---|\n| `x`'], ['| a |\n|---|\n| `x\\|y', '| a |\n|---|\n| `x\\|y`'], ['| a |\n|---|\n| `x\\\\', '| a |\n|---|\n| `x\\\\`']
    ]);
  });
  it('lines that begin as a table’s and are none are words, once the one under them is over', () => {
    all([
      ['Results:\n| Name | Value |\n| a | 1 |', 'Results:\n| Name | Value |'], ['Results:\n| Name | Value |\n| a | 1 |\n', 'Results:\n| Name | Value |'], ['Results:\n| Name | Value |\n| a | 1 |\n| b | 2', 'Results:\n| Name | Value |\n| a | 1 |'],
      ['| a | b | c |\n|---|---|\n', '| a | b | c |'], ['| a | b | c |\n|---|---|\n| 1 | 2 | 3 |', '| a | b | c |\n|---|---|'], ['| a | b | c |\n|---|---', ''], ['| a | b | c |\n|---|---|\n| 1 | 2 | 3 |\n\n', '='],
      ['> a\n> | b | c |\n> | d', '> a\n> | b | c |'], ['| a | b |\n**', '| a | b |'], ['| a | b |\n1.', '| a | b |'], ['a\n| b | c |\n|--', 'a'], ['a\n| b |\n| c |\n|-', 'a\n| b |']
    ]);
  });
  it('a sign half written', () => {
    all([['a \\', 'a'], ['a \\\\', '='], ['a &nb', 'a'], ['a &nbsp;b', '='], ['a &#82', 'a'], ['R&D', '='], ['Q&', 'Q'], ['a & b', '=']]);
  });
});

describe('a block of code', () => {
  it('waits for its first line, then shows what there is', () => {
    all([['`', ''], ['``', ''], ['```', ''], ['```ts', ''], ['a\n```ts', 'a'], ['```ts\n', '='], ['```ts\nconst a = `b', '='], ['```ts\n**a', '='], ['```ts\na\n- ', '='], ['```ts\na\n|', '='], ['    a **b', '='], ['- a\n  ```ts', '- a'], ['    a\n    ---', '='], ['> ```ts', ''], ['~~~', '']]);
  });
  it('however long it is, is ready at once', () => {
    const text = `\`\`\`ts\n${'const total = sum(items);\n'.repeat(20_000)}`;
    expect(closed(`${text}\`\``)).toBe(text.slice(0, -1));
    expect(took(() => closed(text), 60)).toBeLessThan(60);
    expect(closed(text)).toBe(text);
  });
  it('never shows the marks that end it', () => {
    all([['```ts\na\n`', '```ts\na'], ['```ts\na\n``', '```ts\na'], ['```ts\na\n```', '='], ['````\na\n```', '````\na'], ['~~~\na\n~~', '~~~\na'], ['~~~\na\n``', '='], ['> ```\n> a\n> ``', '> ```\n> a'], ['- ```\n  a\n  ``', '- ```\n  a'], ['```\n`', '```'], ['```\na\n```\nb **c', '```\na\n```\nb **c**'], ['```a``` **b\nc', '```a``` **b\nc**']]);
  });
});

it('a text of more signs than anybody would write is there as it is', () => {
  const text = `${'a* '.repeat(30_000)}**b`;
  expect(closed(text)).toBe(text);
  expect(took(() => closed(text), 300)).toBeLessThan(300);
});

it('a text of thousands of lines that can’t be told yet has but the last ones left out', () => {
  for (const m of ['|*\n', '-*\n', '-&\n']) {
    const text = m.repeat(2000);
    expect([text.startsWith(closed(text)), text.length - closed(text).length < 30], m).toEqual([true, true]);
    expect(took(() => closed(text), 1000), m).toBeLessThan(1000);
  }
});

// Far more than these take on a slow computer busy with other tests: each of them took seconds, or minutes.
it('a text with thousands of signs and none that ends is only text, and takes no time', () => {
  for (const m of ['*a ', '![a ', '<kbd>a ', '**', '<', '** ', '&a ', '[', '[a](', '](', '`', '\\', '<a ', '~~ ', '_a', '[^a']) for (const text of [`a ${m.repeat(1500)}`, `${m.repeat(1500)}a`]) {
    expect(took(() => closed(text), 600), JSON.stringify(m)).toBeLessThan(600);
  }
  for (const text of ['*a ', '![a ', '<kbd>a ', '**'].map((m) => `${m.repeat(1500)}a`)) expect(read(closed(text), { live: true, last: true }).length).toBe(1);
  for (const text of [`[a]:${' '.repeat(30_000)}x`, `[a](b${' '.repeat(30_000)}x`, `[a](b "c"${' '.repeat(30_000)}x`, '~'.repeat(30_000), '`'.repeat(30_000)]) expect(took(() => closed(text), 100), text.slice(0, 6)).toBeLessThan(100);
  // A thousand runs of a sign, each longer than the one before.
  const rising = Array.from({ length: 1000 }, (_, i) => '`'.repeat(i + 1)).join(' ');
  expect(took(() => closed(rising), 3000)).toBeLessThan(3000);
});

it('nothing written is nothing, and what is whole stays as it is', () => {
  all([['', ''], ['\n', ''], ['   ', ''], ['A **whole** `line`, [with](https://example.com) all.', '=']]);
});
