// What reading a text may cost. At some of a paragraph's signs the parser looks back over all that is before them, at
// others it goes on to the paragraph's end and comes back; items in one line are looked at once for each they are in, and
// so is a quote's paragraph at each line that goes on without its sign. With thousands of them, as nobody writes, that
// takes minutes. Here each of those looks is paid for: once a text has spent more than any that somebody wrote does, the
// signs that are left in it are only signs. It is counted and not timed, so that a text is read in the same way on every
// computer.
import { attention, blankLine, blockQuote, codeText, htmlText, labelEnd, labelStartImage, labelStartLink, list, setextUnderline } from 'micromark-core-commonmark';
import type {} from 'micromark-extension-gfm-autolink-literal';
import type { Construct, ConstructRecord, Effects, Event, Extension, TokenizeContext } from 'micromark-util-types';

/** What a text can spend, and what more for each of its characters. The unit is a look at one thing the parser has found: a few nanoseconds. */
const ANY = 4_000_000, EACH = 800;
/** What it takes to read a character, and to end a line; to move one of the things found, as all those of a paragraph are at each line, and all those before an item; to look at one in a paragraph that is open. */
const READ = 10, LINE = 100, MOVED = 1 / 4, OPEN = 4;
/** The lists, quotes and notes that can begin in one line. */
const IN_A_LINE = 40;

/** What is left to spend, and what of it isn't for the paragraph being read: no more than half goes in one. */
let left = 0, kept = 0;
/** The line that containers begin in, and how many have. */
let line = 0, begun = 0;
/** What has been found in those that are open. */
let inside: TokenizeContext | null = null;

/** Reads a text of this length with what it can spend. */
export function allowed<T>(length: number, read: () => T): T {
  left = ANY + EACH * length;
  kept = line = begun = 0;
  inside = null;
  return read();
}

/** The paragraphs whose characters are being counted. */
const counted = new WeakSet<Effects>();
function count(effects: Effects, at: TokenizeContext): void {
  if (counted.has(effects)) return;
  counted.add(effects);
  kept = left / 2;
  const { consume } = effects;
  effects.consume = (code) => { left -= code !== null && code < -2 ? LINE + MOVED * at.events.length : READ; return consume(code); };
}

/** How far back an address looks: to a bracket that hasn't ended, or to where one has looked before. */
function back(events: readonly Event[]): number {
  let i = events.length;
  while (i-- > 0) {
    const t = events[i]![1];
    if (t._gfmAutolinkLiteralWalkedInto || ((t.type === 'labelLink' || t.type === 'labelImage') && !t._balanced)) break;
  }
  return events.length - i;
}

/** A sign of a paragraph, paid for. */
const sign = (c: Construct): Construct => ({
  ...c, name: undefined,
  previous(code) { return left > kept && (!c.previous || c.previous.call(this, code)); },
  tokenize(effects, ok, nok) {
    count(effects, this);
    if (left <= kept) return nok;
    left -= c.name?.endsWith('Autolink') ? back(this.events) : this.events.length;
    if (c !== attention) return c.tokenize.call(this, effects, ok, nok);
    // Of a run of signs each two may pair with others, one in another.
    return c.tokenize.call(this, effects, (code) => {
      const { start, end } = this.events.at(-1)![1];
      left -= 8 * (end.offset - start.offset) ** 2;
      return ok(code);
    }, nok);
  }
});

/**
 * A list, a quote or a note: how many begin in a line, and each line that goes on in it, or only in its last paragraph.
 * With nothing left none begins, and one that is open goes on to the first blank line, whatever each line begins with.
 */
const container = (c: Construct): Construct => ({
  ...c, name: undefined,
  tokenize(effects, ok, nok) {
    if (line === 0) {
      // The parser's own come after these ones. They can't be off, as it goes by them from an item to the next: they aren't where something may begin.
      for (const all of Object.values(this.parser.constructs.document) as Construct[][]) all.length = 1;
      const { flow } = this.parser;
      this.parser.flow = (from) => (inside = flow(from));
    }
    const now = this.now().line;
    if (now !== line) { line = now; begun = 0; }
    return left > 0 && begun++ < IN_A_LINE ? c.tokenize.call(this, effects, ok, nok) : nok;
  },
  continuation: {
    ...c.continuation,
    tokenize(effects, ok, nok) {
      left -= LINE;
      if (left <= 0) return effects.check(blankLine, nok, ok);
      return c.continuation!.tokenize.call(this, effects, (code) => {
        if (this.containerState?._closeFlow) left -= MOVED * this.events.length;
        return ok(code);
      }, (code) => {
        left -= this.events.length + OPEN * (inside?.events.length ?? 0);
        return nok(code);
      });
    }
  }
});

/** The line under a title: all that was found before it is put in its place anew. */
const underline: Construct = {
  ...setextUnderline, name: undefined,
  tokenize(effects, ok, nok) {
    left -= this.events.length;
    return left > 0 ? setextUnderline.tokenize.call(this, effects, ok, nok) : nok;
  }
};

const each = (all: ConstructRecord, as: (c: Construct) => Construct): ConstructRecord =>
  Object.fromEntries(Object.entries(all).map(([code, c]) => [code, [c!].flat().map(as)]));

/** The signs of a paragraph: Markdown's own, in the place of the parser's, and what `marks` adds. */
export const signs = (marks: Extension): Extension[] => [
  {
    text: each({ 33: labelStartImage, 42: attention, 60: htmlText, 91: labelStartLink, 93: labelEnd, 95: attention, 96: codeText }, sign),
    disable: { null: [attention, codeText, htmlText, labelEnd, labelStartImage, labelStartLink].map((c) => c.name!) }
  },
  { ...marks, text: each(marks.text!, sign), document: each(marks.document!, container) }
];

/** Lists, quotes, and titles with a line under them. */
export const blocks: Extension = {
  document: each({ 42: list, 43: list, 45: list, 62: blockQuote, ...Object.fromEntries(Array.from({ length: 10 }, (_, n) => [48 + n, list])) }, container),
  flow: { 45: underline, 61: underline },
  disable: { null: [setextUnderline.name!] }
};
