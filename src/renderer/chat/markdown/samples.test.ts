import { describe, expect, it } from 'vitest';
import { SAMPLES, kinds, seen } from '../../../../tests/support/chat-words';
import { Blocks } from './blocks';
import { closed } from './open';
import { read, type Flow } from './tree';

/** The signs each sample is written with, that nobody should ever see: not even for the moment before what they mean is known. */
const RAW: Record<string, RegExp> = {
  emphasis: /[*_~]/, 'inline-code': /`|\]\(|\[/, headings: /#|=|--/, lists: /^[-*+]|\n[-*+]|\d[.)]|`|\*\*/, checks: /[[\]*-]/, tables: /[*`]|--|:-|\]\(|\\|^>|\n>/, code: /~|````|^>|\n>|\n- /,
  'plain-code': /^```$/m, diff: /```/, alerts: /\[!|[>\]*`]|\n-/, quotes: /[>*]|---|\[|\]|\^/, links: /[[\]<>*`"]/, references: /[[\]*<>]|https/, images: /[![\]()]|png|svg/, html: /[<>*]|\n-/, answer: /\*\*|`|\]\(|\[[!^x ]|<k|<d|<s|^>|\n>|---|##/
};

/** The text as the chat draws it when this much of it has come. */
function drawer(): (b: Blocks) => Flow[] {
  const known = new Map<string, Flow[]>();
  return (b) => {
    const done = b.done.flatMap((d) => { const key = `${b.defs}\u0000${d}`; let f = known.get(key); if (!f) known.set(key, f = read(d, { defs: b.defs, live: true })); return f; });
    return [...done, ...read(closed(b.open), { defs: b.defs, live: true, last: true })];
  };
}
const whole = (text: string): Flow[] => { const b = new Blocks(); b.set(text); b.end(); return b.done.flatMap((d) => read(d, { defs: b.defs })); };

describe.each(Object.entries(SAMPLES))('%s, a character at a time', (name, text) => {
  it('shows no mark, takes nothing back, and never touches what is finished', () => {
    const b = new Blocks(), draw = drawer();
    let was = '', done: readonly string[] = [];
    for (let i = 0; i < text.length; i++) {
      b.push(text[i]!);
      const now = seen(draw(b)), at = `after ${JSON.stringify(text.slice(Math.max(0, i - 30), i + 1))}`;
      if (RAW[name]) expect(RAW[name].exec(now)?.[0], at).toBeUndefined();
      // Words that were only words so far, and are now a sign's: nothing of the kind but in the text about them.
      if (name !== 'literal') expect(now.startsWith(was), `${at}: ${JSON.stringify(was.slice(-60))} → ${JSON.stringify(now.slice(-60))}`).toBe(true);
      expect(now.length, at).toBeGreaterThanOrEqual(was.length);
      expect(b.done.slice(0, done.length), at).toEqual(done);
      was = now;
      done = b.done;
    }
    expect(draw(b)).toEqual(whole(text));
  });
  it('in one piece is what it is as a whole', () => {
    expect(whole(text)).toEqual(read(text));
    expect(whole(text.trimEnd())).toEqual(read(text));
  });
});

it('marks that are only signs never make anything bold, a link or code on their way', () => {
  const b = new Blocks(), draw = drawer();
  for (const c of SAMPLES.literal!) { b.push(c); expect([...kinds(draw(b))].filter((k) => k !== 'p'), b.open.slice(-30)).toEqual([]); }
});

it('every sample has its signs told, or is about them', () => {
  expect(Object.keys(SAMPLES).filter((s) => !RAW[s])).toEqual(['html-text', 'literal', 'long-words']);
});
