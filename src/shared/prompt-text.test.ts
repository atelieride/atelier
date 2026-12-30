import { describe, expect, it } from 'vitest';
import { pastedIn } from './prompt-text';

/** What Claude Code records of a prompt: each thing pasted between its tags, with breaks of its own around them. */
const block = (text: string, id = '3c1f') => `\n\n<pasted_content id="${id}">\n${text}${text.endsWith('\n') ? '' : '\n'}</pasted_content id="${id}">\n`;
const A = 'one\ntwo\nthree\nfour', B = 'five\nsix\nseven\neight';
/** The text, and in it what was pasted. */
const read = (told: string) => { const { text, pasted } = pastedIn(told); return [text, pasted.map(({ from, to }) => text.slice(from, to))]; };

describe('what was pasted in a prompt', () => {
  it('is in its place, and the breaks that were put around it are gone', () => {
    expect(read(`Look at this: ${block(A)}\n and tell me`)).toEqual([`Look at this: ${A} and tell me`, [A]]);
    expect(read(`Look at this:\n${block(A)}\nand tell me`)).toEqual([`Look at this:\n${A}\nand tell me`, [A]]);
    expect(read(`${block(A)}`)).toEqual([A, [A]]);
    expect(read(`See ${block(A)}`)).toEqual([`See ${A}`, [A]]);
    // As it is read once the ends of the prompt are off.
    expect(read(block(A).trim())).toEqual([A, [A]]);
    expect(read(`${block(A)}\n\n\nIs that all?`)).toEqual([`${A}\n\n\nIs that all?`, [A]]);
  });

  it('more than one, with words between them or none', () => {
    expect(read(`A ${block(A)}\n and ${block(B)}\n B`)).toEqual([`A ${A} and ${B} B`, [A, B]]);
    expect(read(`${block(A)}${block(B)}`)).toEqual([`${A}${B}`, [A, B]]);
    expect(read(`${block(A)}\n${block(B)}`)).toEqual([`${A}\n${B}`, [A, B]]);
  });

  it('keeps its own blanks and breaks but the last one, which nothing tells of', () => {
    expect(read(`A ${block(`\n   ${A}  \n\n`)}\n B`)).toEqual([`A \n   ${A}  \n B`, [`\n   ${A}  \n`]]);
  });

  it('the blanks at its ends are no part of it', () => {
    expect(read(` \n${block(`\n${A}\n\n`)}\n `)).toEqual([A, [A]]);
    expect(read(`${block(`\n${A}`)}\n  and tell me \n`)).toEqual([`${A}  and tell me`, [A]]);
    expect([read('\n\n\nSo'), read('\n  So\n\n\n'), read(`\n\nSo ${block(A)}\n\n\n`)]).toEqual([['So', []], ['So', []], [`So ${A}`, [A]]]);
  });

  it('a tag that somebody wrote is as they wrote it, in what was pasted and outside', () => {
    expect(read(`What is <\\pasted_content id="a1">? ${block('<\\pasted_content id="b2">\nx\ny\n<\\/pasted_content id="b2">')}`)).toEqual(['What is <pasted_content id="a1">? <pasted_content id="b2">\nx\ny\n</pasted_content id="b2">', ['<pasted_content id="b2">\nx\ny\n</pasted_content id="b2">']]);
    expect(read('Say </pasted_content> \\pasted_content')).toEqual(['Say </pasted_content> \\pasted_content', []]);
  });

  it('laid out in another way, its words are never run together', () => {
    expect(read(`Look:\n<pasted_content id="3c">\n${A}\n</pasted_content id="3c">\nWhat do you think?`)).toEqual([`Look:\n${A}\nWhat do you think?`, [A]]);
    expect(read(`<pasted_content id="1a">\n${A}\n</pasted_content id="1a">\nand\n<pasted_content id="2b">\n${B}\n</pasted_content id="2b">`)).toEqual([`${A}\nand\n${B}`, [A, B]]);
  });

  it('with nothing pasted it is the text, also with a tag that has no other', () => {
    expect(read('Go on')).toEqual(['Go on', []]);
    expect(read(`<pasted_content id="aa">\n${A}`)).toEqual([`<pasted_content id="aa">\n${A}`, []]);
  });
});
