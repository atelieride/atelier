import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { describe, expect, it } from 'vitest';
import { SAMPLES } from '../../../../tests/support/chat-words';
import { took } from '../../../../tests/support/in-time';
import { clean, isBearable, openCode, parse } from './parse';

it('a text’s lines end one way only, and the mark before its first word isn’t of it', () => {
  expect(clean('\uFEFFa\rb\r\nc\n\r\n\uFEFFd')).toBe('a\nb\nc\n\n\uFEFFd');
});

it('a piece of code with no end is told by its first line, once it is over', () => {
  expect([openCode('~~~~ts a\nx\n~~~'), openCode('```\nx\n```'), openCode('```a`\nx'), openCode('```ts'), openCode('a\n```\n')]).toEqual([{ mark: '~~~~', about: 'ts a', from: 9 }, null, null, null, null]);
  for (const text of ['~'.repeat(40_000), '`'.repeat(40_000), `${'~'.repeat(40_000)}\nx`]) expect(took(() => openCode(text), 50), text.slice(0, 5)).toBeLessThan(50);
});

describe('what a text may cost', () => {
  /** The same text as the parser reads it by itself. */
  const plainly = (text: string) => fromMarkdown(text, { extensions: [gfm({ singleTilde: false })], mdastExtensions: [gfmFromMarkdown()] });
  const same = (text: string) => JSON.stringify(parse(text)) === JSON.stringify(plainly(text));
  const LONG = 30_000, long = (one: string) => one.repeat(Math.ceil(LONG / one.length));

  it('is far more than one that somebody wrote does: that is read as it always is', () => {
    for (const [name, text] of Object.entries(SAMPLES)) for (const all of [text, long(`${text}\n\n`)]) expect(same(all), name).toBe(true);
    const words = 'The total takes **three steps**, in `src/cart/total.ts`, and [the page](https://example.com/a) says so (see www.example.com). ';
    for (const all of [words.repeat(90), `[${words.repeat(40)}`, `${words}\n`.repeat(120), long(`- ${words}\n  1. ${words}\n     > ${words}\n`), `| a | b |\n|---|---|\n${long(`| ${words} | ${words} |\n`)}`, `${'> - '.repeat(12)}${words}`]) expect(same(all), all.slice(0, 20)).toBe(true);
  });
  it('an address between brackets is a link whatever else the text says', () => {
    const text = 'See [https://example.com/x], or write to [me@example.com].', word = 'x'.repeat(1500);
    for (const all of [`${text}\n\n\`\`\`\n${word}\n\`\`\``, `${text} \`${word}\``, `${text}\n\n<!-- ${word} -->\n\n- ${text}`]) expect(same(all), all.slice(50, 90)).toBe(true);
    // Only among words as long as that one they aren't looked for.
    const [first, next] = parse(`${text}\n\n[https://example.com/x]${word}`).children;
    expect([first, next].map((p) => p?.type === 'paragraph' && p.children.map((c) => c.type))).toEqual([['text', 'link', 'text', 'text', 'link', 'text'], ['text']]);
  });
  it('is soon spent by what nobody would write', () => {
    const rising = Array.from({ length: 600 }, (_, i) => '`'.repeat(i + 1)).join(' ');
    const all = [
      ...['- ', '1. ', '> ', '>', '> - ', '[^a]: ', ']', '[', '[]', '*_', 'a_', '<?', '<!A', '<![CDATA[', '_www.', '=\n', 'a\n-\n', '- \n', '|a|\n'].map((m) => `${long(m)}x`), rising,
      // One that begins, and all the rest; a few, and many lines; what is deep in a list, and nothing more.
      `[${long('a\n')}`, `${'<?'.repeat(150)}${long('a\n')}`, `${long('a\n')}${'a* '.repeat(1500)}`, `${'- '.repeat(1000)}a${'\n'.repeat(LONG)}`, `${'*'.repeat(9000)}a${'*'.repeat(9000)}`,
      // A quote, or an item, whose words go on in lines that haven't its sign.
      ...['> ', '- ', '1. ', '[^a]: '].map((m) => `${m}${long('a\n')}`), ...['- > a\n', '> a\n> ===\n', '-\n'].map(long)
    ];
    // Far more than these take on a slow computer busy with other tests: each of them took seconds.
    for (const text of all) expect(took(() => parse(text), 2000), JSON.stringify(text.slice(0, 20))).toBeLessThan(2000);
  }, 120_000);
  it('and once it is spent, the signs that are left in a paragraph are only signs, and the next one has its own', () => {
    const [first, next] = parse(`${'**a** '.repeat(8000)}\n\n**b** and [c](d)`).children;
    if (first?.type !== 'paragraph' || next?.type !== 'paragraph') throw new Error();
    expect(first.children[0]!.type).toBe('strong');
    expect(first.children.at(-1)).toMatchObject({ type: 'text', value: expect.stringMatching(/^(?: \*\*a\*\*){3000,}$/) });
    expect(next.children.map((c) => c.type)).toEqual(['strong', 'text', 'link']);
  });
  it('a line begins only so many lists and quotes, one in another', () => {
    for (const [m, as] of [['- ', 'list'], ['1. ', 'list'], ['> ', 'blockquote'], ['>', 'blockquote']]) {
      const text = JSON.stringify(parse(`${m!.repeat(100)}**a**`)), deep = text.split(`"type":"${as}"`).length - 1;
      expect([m, deep]).toEqual([m, 40]);
      expect(text).toContain(`"value":"${m!.repeat(60).trim()}`);
    }
  });
});

describe('a text with more signs than anybody would write', () => {
  const bears = (rows: [string, boolean][]) => { for (const [text, is] of rows) expect([text.slice(0, 60), isBearable(text)]).toEqual([text.slice(0, 60), is]); };
  it('has thousands of them in one paragraph', () => {
    bears([['a* '.repeat(2500), false], ['a* '.repeat(1500), true], ['[a](b'.repeat(2500), false], ['[a][b]'.repeat(2500), false], ['a_b '.repeat(2500), false], [`a\n${'~~a\n'.repeat(2500)}`, false], ['', true]]);
  });
  it('one after another', () => {
    bears([['*_'.repeat(1500), false], ['*_'.repeat(700), true], [`${'*'.repeat(3000)} a`, true]]);
  });
  it('or hundreds of comments that begin', () => {
    bears([['<!-- a '.repeat(300), false], ['<!-- a '.repeat(150), true]]);
  });
  it('and not in many paragraphs, items, titles or rows', () => {
    bears([['*a*\n\n'.repeat(2500), true], ['> *a*\n>\n'.repeat(2500), true], ['- *a*\n'.repeat(2500), true], ['  12. *a*\n'.repeat(2500), true], ['# *a*\n'.repeat(2500), true], ['| *a* |\n'.repeat(2500), true]]);
  });
  it('nor in its code, where they are none', () => {
    bears([
      [`\`\`\`html\n${'<!-- * -->\n'.repeat(2500)}\`\`\``, true], [`\`\`\`html\n${'<!-- * -->\n'.repeat(2500)}`, true], [`> 1. a\n> 2. ~~~\n>    ${'*a '.repeat(2500)}\n>    ~~~`, true],
      [`~~~\n${'*a\n```\n'.repeat(2500)}~~~`, true], [`\`\`\`\`\n\`\`\`\n${'*a '.repeat(2500)}\n\`\`\`\``, true], [`\`\`\`\na\n\`\`\`ts\n${'*a '.repeat(2500)}`, true],
      [`\`\`\`\na\n\`\`\`\n${'*a '.repeat(2500)}`, false], [`\`\`\`a\`\`\` b\n${'*a '.repeat(2500)}`, false]
    ]);
  });
});
