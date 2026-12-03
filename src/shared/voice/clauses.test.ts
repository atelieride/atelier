import { describe, expect, it } from 'vitest';
import { ClauseSplitter } from './clauses';

function run(chunks: string[]): string[] {
  const s = new ClauseSplitter();
  return [...chunks.flatMap((c) => s.push(c)), ...s.flush()];
}

describe('ClauseSplitter', () => {
  it('cuts at a sentence end followed by a space', () => {
    expect(run(['Done. Now the tests! Ok?'])).toEqual(['Done.', 'Now the tests!', 'Ok?']);
  });
  it('waits for the space after a terminator before cutting', () => {
    const s = new ClauseSplitter();
    expect(s.push('Done.')).toEqual([]);
    expect(s.push(' Next')).toEqual(['Done.']);
    expect(s.flush()).toEqual(['Next']);
  });
  it('flush emits a terminator at the very end', () => {
    expect(run(['All good.'])).toEqual(['All good.']);
  });
  it('cuts at an ellipsis', () => {
    expect(run(['Boh… forse domani'])).toEqual(['Boh…', 'forse domani']);
  });
  it('keeps a sentence whole across its commas, semicolons and colons: a piece said alone ends as if the sentence did', () => {
    const it = "Non ci sono pull request aperte in nessuno dei tre repo: atelier, atelier-ios e atelier-relay. In atelier l'ultima, la numero ventisei, è già stata unita.";
    expect(run([it])).toEqual([
      'Non ci sono pull request aperte in nessuno dei tre repo: atelier, atelier-ios e atelier-relay.',
      "In atelier l'ultima, la numero ventisei, è già stata unita."
    ]);
    expect(run(['one two three four five six seven eight, nine; ten: eleven'])).toEqual(['one two three four five six seven eight, nine; ten: eleven']);
  });
  it('cuts a run-on sentence at a comma, semicolon or colon once it has 25 words', () => {
    const words = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `w${i + from}`).join(' ');
    expect(run([`${words(24)}, ${words(3, 25)}`])).toEqual([`${words(24)}, ${words(3, 25)}`]);
    expect(run([`${words(25)}, ${words(3, 26)}`])).toEqual([`${words(25)},`, words(3, 26)]);
    expect(run([`${words(25)}; tail`])).toEqual([`${words(25)};`, 'tail']);
    expect(run([`${words(25)}: tail`])).toEqual([`${words(25)}:`, 'tail']);
  });
  it('never cuts inside a number', () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
    expect(run(['It costs 3.5 euros and 1,5 more today'])).toEqual(['It costs 3.5 euros and 1,5 more today']);
    expect(run([`${words(26)} 1,5 six`])).toEqual([`${words(26)} 1,5 six`]);
  });
  it('never cuts after es. e.g. i.e.', () => {
    expect(run(['Use a tool, es. grep for it. Ok'])).toEqual(['Use a tool, es. grep for it.', 'Ok']);
    expect(run(['A thing e.g. a file. Ok'])).toEqual(['A thing e.g. a file.', 'Ok']);
    expect(run(['A thing i.e. a file. Ok'])).toEqual(['A thing i.e. a file.', 'Ok']);
  });
  it('keeps a closing quote or paren with the sentence it closes', () => {
    expect(run(['He said "go." Then he left'])).toEqual(['He said "go."', 'Then he left']);
    expect(run(['It is (done.) Next'])).toEqual(['It is (done.)', 'Next']);
    expect(run(['Really?" Yes'])).toEqual(['Really?"', 'Yes']);
  });
  it('holds a terminator and its closers until the next character', () => {
    const s = new ClauseSplitter();
    expect(s.push('He said "go."')).toEqual([]);
    expect(s.push(' Then')).toEqual(['He said "go."']);
  });
  it('gives the same clauses however the text is chunked', () => {
    const text = 'I am updating the readme now, then the tests. Is that fine? Costs 3.5 e.g. less. one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four twenty-five, and the rest.';
    const whole = run([text]);
    expect(run(text.split(''))).toEqual(whole);
  });
});
