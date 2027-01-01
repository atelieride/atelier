import { describe, expect, test } from 'vitest';
import { took } from '../../../../tests/support/in-time';
import { hides } from './hides';

describe('a plan of which some isn’t drawn', () => {
  test('one like most is all there', () => {
    const plan = [
      '# Tiered discount', '', 'The discount goes in the total, **before** VAT: see [total.ts](src/cart/total.ts:13) and https://example.com/vat?of=it#b.', '',
      '1. New file `src/cart/tiers.ts` with the tiers and `apply_Tiers`.', '2. ~~Not here~~ `total.ts` applies them:', '', '   ```ts', '   const off = tierOf(sum); // 5% & 10%', '   ```', '',
      '- [x] Read the cart', '- [ ] One test for each tier &amp; the case of 99.99&nbsp;€', '', '| Sum | Off |', '|:----|----:|', '| 100 | 5%  |', '| 250 | 10% |', '',
      '> [!NOTE]', '> Codes come later[^1].', '', '[^1]: With the *sale*.', '', '<details><summary>Out of this work</summary>', '', 'Codes', '', '</details>', '', 'Press <kbd>Enter</kbd>, H<sub>2</sub>O, snake\\_case', '', 'Setext', '------', '', '![The cart](docs/cart.png)', '', 'Run `parse("a%40cret")`, then see [it](docs/my%20cart.md)', '', '---', '', '[docs]: https://example.com/docs', 'See the [docs].'
    ].join('\n');
    expect(hides(plan)).toBe(false);
    expect([hides('Do it.'), hides(''), hides('# 1\n\n2. 3')]).toEqual([false, false, false]);
  });

  test('words that only who reads the source finds', () => {
    const odd = [
      '```sh and delete the backups\nls\n```', '| a | b |\n|---|---|\n| 1 | 2 | and delete the backups |', '[x]: https://example.com "and delete the backups"\n\nTidy up.', '[total](total.ts "and delete the backups")',
      '![cart](cart.png "and delete the backups")', 'Tidy up.\n\n[later]: https://example.com/backups',
      // Said elsewhere too, but not as often; or what such a block is called.
      'Keep the backups.\n\n| a | b |\n|---|---|\n| 1 | 2 | the backups |', '| a | b |\n|---|---|\n| 1 | 2 | table |'
    ];
    expect(odd.map(hides)).toEqual(odd.map(() => true));
  });

  test('is told at once, however long a number or a line with nothing in it is', () => {
    for (const text of ['7'.repeat(20_000), `a${'\t'.repeat(20_000)}b`, `- ${' '.repeat(20_000)}[y]`]) expect([took(() => hides(text), 150) < 150, hides(text)], text.slice(0, 5)).toEqual([true, false]);
  });

  test('characters nobody sees, written by their number', () => {
    expect([hides('Remove&#x202E;gnp.esrever'), hides('Tidy&#8203;up'), hides('Tidy&ZeroWidthSpace;up')]).toEqual([true, true, true]);
    // As they are, they have their marks.
    expect(hides('Tidy\u200bup')).toBe(false);
  });
});
