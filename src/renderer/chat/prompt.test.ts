import { expect, test } from 'vitest';
import { partsOf } from '@shared/chat/text';
import type { ChatPrompt } from '@shared/chat/types';
import { pastedIn } from '@shared/prompt-text';
import { took } from '../../../tests/support/in-time';
import { marked, pasted } from '../../../tests/support/pasted';
import { apart, asRead, copied, oneLine, promptWords, shortened } from './prompt';

const image = (n: number | null) => ({ id: `i${n}`, mime: 'image/png', n });
const prompt = (text: string, ...images: (number | null)[]): ChatPrompt => ({ text, command: null, images: images.map(image) });
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const LOG = '[Pasted text #1 +42 lines]', log = { n: 1, text: lines(42) };

test('the labels its pictures left at the ends of a prompt go: they are drawn above it', () => {
  const said = (p: ChatPrompt) => promptWords(p).text;
  expect(said(prompt('[Image #1] Make it like this', 1))).toBe('Make it like this');
  expect(said(prompt('Make it like this [Image #1] [Image #2]\n', 1, 2))).toBe('Make it like this');
  expect(said(prompt('[Image #3]', 3))).toBe('');
  // One in the middle stays, and so does the label of a picture that isn't there.
  expect(said(prompt('Between [Image #1] and [Image #2] the first', 1, 2))).toBe('Between [Image #1] and [Image #2] the first');
  expect(said(prompt('[Image #4] what is this?', 1))).toBe('[Image #4] what is this?');
  expect(said(prompt('[Image #4] what is this? [Image #1]', 1))).toBe('[Image #4] what is this?');
  expect(said(prompt('  Two\n\n  lines '))).toBe('  Two\n\n  lines ');
  expect(said(prompt(' [Image #1]\n\n  Two [Image #2] lines [Image #3] \n [Image #1]  [Image #4]', 1, 4))).toBe('Two [Image #2] lines [Image #3]');
});

test('a prompt with thousands of blanks in it is read at once', () => {
  for (const text of [`a${' '.repeat(30_000)}b`, `a${'\n'.repeat(30_000)}[Image #1]`, `[Image #1]${' \n'.repeat(15_000)}b`, '[Image #2]'.repeat(3000)]) expect(took(() => promptWords(prompt(text, 1)), 60), text.slice(0, 12)).toBeLessThan(60);
});

test('of what was pasted in a prompt the long parts stand folded among its words', () => {
  const its = pasted(`[Image #1] Why does this fail? «${log.text}»\nand «${lines(5)}»`);
  expect(promptWords({ ...prompt(its.text, 1), pasted: its.pasted })).toEqual({ text: `Why does this fail? ${LOG}\nand ${lines(5)}`, pastes: [log, { n: 0, text: lines(5), open: true }] });
  // Its own label, at the end of a long one, is a part of that.
  const end = pasted(`Why? «${lines(41)}\n[Image #1]»`);
  expect(promptWords({ ...prompt(end.text, 1), pasted: end.pasted })).toEqual({ text: `Why? ${LOG}`, pastes: [{ n: 1, text: `${lines(41)}\n[Image #1]` }] });
});

test('a short text pasted right behind a word begins on a line of its own, as Claude is told of it', () => {
  const of = (its: string) => { const m = pasted(its); return apart(m.text, m.pasted).text; };
  expect([of(`The rule is«${lines(5)}»`), of(`The rule is «${lines(5)}»`), of(`The rule is\n«${lines(5)}»`), of(`«${lines(5)}»`)]).toEqual([`The rule is\n${lines(5)}`, `The rule is ${lines(5)}`, `The rule is\n${lines(5)}`, lines(5)]);
  // Right behind another one, too; one that is folded is apart as it is, but not when all of it is copied.
  const all = `«${lines(5)}»«${lines(6)}»«${log.text}»: «${lines(7)}»`, m = pasted(all);
  expect(of(all)).toBe(`${lines(5)}\n${lines(6)}${LOG}: ${lines(7)}`);
  expect(copied({ ...prompt(m.text), pasted: m.pasted })).toBe(`${lines(5)}\n${lines(6)}\n${log.text}: ${lines(7)}`);
  expect(copied(prompt('As it is \n[Image #1]', 1))).toBe('As it is \n[Image #1]');
});

test('a long prompt is cut at a line, a word when it is all one line', () => {
  const short = (text: string) => shortened({ text, pastes: [log] });
  expect(short(lines(14))).toBeNull();
  // A button for a couple of lines would take their room.
  expect(short(lines(16))).toBeNull();
  expect(short(lines(17))).toBe(lines(14));
  expect(short('x'.repeat(1200))).toBeNull();
  expect(short('sentence '.repeat(400).trim())).toBe('sentence '.repeat(133).trim());
  expect(short('x'.repeat(5000))).toBe('x'.repeat(1200));
  // Never half of a character, nor of what stands for something pasted.
  expect(short(`${'x'.repeat(1199)}${'😀'.repeat(300)}`)).toBe('x'.repeat(1199));
  expect(short(`${'x'.repeat(1180)} ${LOG} and so on`)).toBe('x'.repeat(1180));
  expect(short(`${'x'.repeat(1180)} [Pasted text #2 +4 lines] and so on`)).toBe(`${'x'.repeat(1180)} [Pasted text #2 +4`);
});

test('on its way a message reads as it will once Claude Code has told it', () => {
  const LOG = lines(5), goes = (its: string) => marked(asRead(pasted(its)));
  // Whether what is right behind something pasted was on a line of its own isn't told: there it is.
  expect([goes(`Why? «${LOG}»and so`), goes(`Why? «${LOG}»\nand so`), goes(`Why? «${LOG}» and so`)]).toEqual([`Why? «${LOG}»\nand so`, `Why? «${LOG}»\nand so`, `Why? «${LOG}» and so`]);
  // Nor is the break it ends with; nor any blank at the ends.
  expect([goes(`«${LOG}\n»so`), goes(` \n«${LOG}»\n `), goes(`«${LOG}»«${lines(6)}»`)]).toEqual([`«${LOG}»\nso`, `«${LOG}»`, `«${LOG}»«${lines(6)}»`]);
  expect(goes(`See «\tone\n${LOG}»`)).toBe(`See «    one\n${LOG}»`);
  // What Claude Code takes for words is told as words: a short one, the same one again, and all of it behind a name with a slash.
  expect([goes(`So: «${lines(3)}»now`), goes(`«${LOG}» or «${LOG}»`), goes(`/nonesuch is «${LOG}»so`), goes(`! «${LOG}»`)]).toEqual([`So: ${lines(3)}now`, `«${LOG}» or ${LOG}`, `/nonesuch is ${LOG}so`, `! «${LOG}»`]);
  expect(goes('  Fix it\n')).toBe('Fix it');
  // Whatever is around it: as the conversation reads what Claude Code tells of what was typed.
  const block = (s: string) => `\n\n<pasted_content id="3c1f">\n${s}${s.endsWith('\n') ? '' : '\n'}</pasted_content id="3c1f">\n`;
  const told = (m: ReturnType<typeof pasted>) => partsOf(m.text, m.pasted).map((p, i) => (p.pasted ? block(p.text) : i > 0 && /^[^\n]/.test(p.text) ? `\n${p.text}` : p.text)).join('').trimEnd();
  for (const before of ['', 'Why? ', ' \n', 'See\n']) for (const it of [LOG, `${LOG}\n`, `${LOG}\n\n`, `\t${LOG}`, ` ${LOG} `]) for (const behind of ['', 'so', ' so', '\nso', '\n so', '\n\nso', '\n\n so', '\tso', `«${lines(6)}»so`, `\n«${lines(6)}»`, ` or «${lines(6)}» `]) {
    const m = pasted(`${before}«${it}»${behind}`);
    expect(marked(asRead(m)), JSON.stringify([before, it.replace(LOG, 'LOG'), behind])).toBe(marked(pastedIn(told(m))));
  }
});

test('in one line: its first words, a picture when it has none', () => {
  expect(oneLine(prompt('\n  Add the discount\nand a test')).text).toBe('Add the discount and a test');
  expect(oneLine(prompt('[Image #1]', 1)).text).toBe('Picture 1');
  expect(oneLine(prompt('x'.repeat(900))).text).toHaveLength(400);
  const its = pasted(`Why?\n«${log.text}»\nand so`);
  expect(oneLine({ ...prompt(its.text), pasted: its.pasted })).toEqual({ text: `Why? ${LOG} and so`, pastes: [log] });
});
