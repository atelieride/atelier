import { describe, expect, it } from 'vitest';
import { SAMPLES, kinds, seen } from '../../../../tests/support/chat-words';
import { Blocks } from './blocks';
import { read } from './tree';
import { Writing } from './writing';

/** The signs each sample is written with, that nobody should ever see: not even for the moment before what they mean is known. */
const RAW: Record<string, RegExp> = {
  emphasis: /[*_~]/, 'inline-code': /`|\]\(|\[/, headings: /#|=|--/, lists: /^[-*+]|\n[-*+]|\d[.)]|`|\*\*/, checks: /[[\]*-]/, tables: /[*`]|--|:-|\]\(|\\|^>|\n>/, code: /~|````|^>|\n>|\n- /,
  'plain-code': /^```$/m, diff: /```/, alerts: /\[!|[>\]*`]|\n-/, quotes: /[>*]|---|\[|\]|\^/, links: /[[\]<>*`"]/, references: /[[\]*<>]|https/, images: /[![\]()]|png|svg/, html: /[<>*]|\n-/, answer: /\*\*|`|\]\(|\[[!^x ]|<k|<d|<s|^>|\n>|---|##/
};

/** The text in its blocks, read one by one. */
const inBlocks = (text: string) => { const b = new Blocks(); b.set(text); b.end(); return seen(b.done.flatMap((d) => read(d.text, { defs: b.defs }))); };

describe.each(Object.entries(SAMPLES))('%s, a character at a time', (name, text) => {
  it('shows no mark, takes nothing back, and never touches what is finished', () => {
    const w = new Writing();
    let was = '', done = '', many = 0;
    for (let i = 0; i < text.length; i++) {
      const at = `after ${JSON.stringify(text.slice(Math.max(0, i - 30), i + 1))}`, drawn = w.read(text.slice(0, i + 1)), now = seen(drawn.flows);
      if (RAW[name]) expect(RAW[name].exec(now)?.[0], at).toBeUndefined();
      // Words that were only words so far, and are now a sign's: nothing of the kind but in the text about them.
      if (name !== 'literal') expect(now.startsWith(was), `${at}: ${JSON.stringify(was.slice(-60))} → ${JSON.stringify(now.slice(-60))}`).toBe(true);
      expect(now.length, at).toBeGreaterThanOrEqual(was.length);
      expect(seen(drawn.flows.slice(0, many)), at).toBe(done);
      was = now;
      many = drawn.done;
      done = seen(drawn.flows.slice(0, many));
    }
    expect(w.read(text).flows).toEqual(read(text));
  });
  it('in one piece is what it is as a whole', () => {
    expect(inBlocks(text)).toBe(seen(read(text)));
    expect(new Writing().read(text).flows).toEqual(read(text));
    expect(read(text.trimEnd())).toEqual(read(text));
  });
});

it('marks that are only signs never make anything bold, a link or code on their way', () => {
  const w = new Writing(), text = SAMPLES.literal!;
  for (let i = 1; i <= text.length; i++) expect([...kinds(w.read(text.slice(0, i)).flows)].filter((k) => k !== 'p'), text.slice(Math.max(0, i - 30), i)).toEqual([]);
});

it('every sample has its signs told, or is about them', () => {
  expect(Object.keys(SAMPLES).filter((s) => !RAW[s])).toEqual(['html-text', 'literal', 'long-words']);
});
