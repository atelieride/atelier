import { describe, expect, test } from 'vitest';
import { spoken } from './spoken';
import { finished } from './writing';

const aloud = (md: string) => finished(md).map(spoken);

describe('a part of the text, read out', () => {
  test('words are read as they are, without the marks', () => {
    expect(aloud('The **total** is in `src/cart.ts`, see [the guide](https://example.com/a) and ![a chart](x.png)')).toEqual(['The total is in src/cart.ts, see the guide and a chart']);
    expect(aloud('## What changed\n\n> Nothing\n> at all')).toEqual(['What changed', 'Nothing at all']);
    expect(aloud('One\\\ntwo')).toEqual(['One two']);
  });

  test('a list, one thing after the other', () => {
    expect(aloud('- First\n- Second, with\n  - one inside\n- [x] Third!')).toEqual(['First. Second, with. one inside. Third!']);
    // What ends with a stop has it, and what says nothing isn't there.
    expect(aloud('- Really?\n- ![](x.png)\n- Yes:\n  - it is')).toEqual(['Really? Yes: it is']);
  });

  test('of code and of tables, what they are and how long', () => {
    expect(aloud('```ts\nconst a = 1;\nconst b = 2;\n```')).toEqual(['Code in TypeScript, 2 lines']);
    expect(aloud('```\nplain\n```')).toEqual(['Code, 1 line']);
    expect(aloud('```ts\n```')).toEqual(['Code in TypeScript, 0 lines']);
    expect(aloud('```mermaid\ngraph TD\n```')).toEqual(['Code, 1 line']);
    expect(aloud('| Sum | Off |\n|---|---|\n| 80 | none |\n| 120 | 5% |')).toEqual(['Table with 2 rows: Sum, Off']);
    expect(aloud('| | Off |\n|---|---|\n| 80 | none |')).toEqual(['Table with 1 row: Off']);
  });

  test('what has a name begins with it; a line across says nothing', () => {
    expect(aloud('> [!WARNING]\n> Not on Fridays')).toEqual(['Warning. Not on Fridays']);
    expect(aloud('<details><summary>The log</summary>\n\nLong\n\n</details>')).toEqual(['The log']);
    expect(aloud('---')).toEqual(['']);
  });
});
