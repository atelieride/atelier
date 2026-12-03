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
  it('cuts at a comma, semicolon or colon only after six words', () => {
    expect(run(['one two three four five six, seven eight'])).toEqual(['one two three four five six,', 'seven eight']);
    expect(run(['one two three, four five'])).toEqual(['one two three, four five']);
    expect(run(['a b c d e f; g'])).toEqual(['a b c d e f;', 'g']);
    expect(run(['a b c d e f: g'])).toEqual(['a b c d e f:', 'g']);
  });
  it('never cuts inside a number', () => {
    expect(run(['It costs 3.5 euros and 1,5 more today'])).toEqual(['It costs 3.5 euros and 1,5 more today']);
    expect(run(['one two three four five 1,5 six'])).toEqual(['one two three four five 1,5 six']);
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
    const text = 'I am updating the readme now, then the tests. Is that fine? Costs 3.5 e.g. less.';
    const whole = run([text]);
    expect(run(text.split(''))).toEqual(whole);
  });
});
