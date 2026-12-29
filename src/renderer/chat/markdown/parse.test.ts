import { describe, expect, it } from 'vitest';
import { clean, isBearable } from './parse';

it('a text’s lines end one way only, and the mark before its first word isn’t of it', () => {
  expect(clean('\uFEFFa\rb\r\nc\n\r\n\uFEFFd')).toBe('a\nb\nc\n\n\uFEFFd');
});

describe('a text with more signs than anybody would write', () => {
  const bears = (rows: [string, boolean][]) => { for (const [text, is] of rows) expect([text.slice(0, 60), isBearable(text)]).toEqual([text.slice(0, 60), is]); };
  it('has thousands of them in one paragraph', () => {
    bears([['a* '.repeat(2500), false], ['a* '.repeat(1500), true], ['[a](b'.repeat(2500), false], ['[a][b]'.repeat(2500), false], ['a_b '.repeat(2500), false], [`a\n${'~~a\n'.repeat(2500)}`, false], ['', true]]);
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
