import { describe, expect, it } from 'vitest';
import { shows } from './box';

const LINES = Array.from({ length: 900 }, (_, i) => `line ${i} of a long one`), LONG = LINES.join('\n');
/** As Claude Code shows it: `kept` is what it keeps in sight, `more` how many lines it says it left out. */
const short = (text: string, kept = '', more = text.slice(500, -500).split('\n').length - 1, first = text.slice(0, 500), last = text.slice(-500)) => `${first}${kept}[...Truncated text #1 +${more} lines...]${last}`;

describe('what the box shows is a text', () => {
  it('as it is, but for what isn’t seen in it and the blanks at its end', () => {
    expect([shows('Go on', 'Go on '), shows('Go\u200b on', 'Go on'), shows('Go', 'Go on'), shows('', 'Go on')]).toEqual([true, true, false, false]);
  });

  it('by its beginning and its end, with as many lines left out as it says', () => {
    expect([shows(short(LONG), LONG), shows(`${short(LONG)} `, LONG), shows(short(LONG), `${LONG} `), shows(short(LONG, '[Image #1][Image #2]'), LONG), shows(short(LONG, '\ufffc'), LONG)]).toEqual([true, true, true, true, true]);
    const { length } = LONG.slice(500, -500).split('\n');
    expect([shows(short(LONG, '', length), LONG), shows(short(LONG, '', length - 2), LONG)]).toEqual([false, false]);
    expect([shows(short(LONG).replace('line 3 ', 'line 4 '), LONG), shows(short(LONG).replace('line 899', 'line 898'), LONG)]).toEqual([false, false]);
  });

  it('also where it was cut in the middle of a sign', () => {
    const thumbs = `a${'👍'.repeat(6000)}`;
    expect([shows(short(thumbs), thumbs), shows(short(`${thumbs}b`), `${thumbs}b`)]).toEqual([true, true]);
  });

  it('with the lines of what was pasted there counted too, one or more', () => {
    const around = (label: string) => `${LONG.slice(0, 700)}${label}${LONG.slice(700)}`, left = LONG.slice(500, -500).split('\n').length - 1;
    expect([['[Pasted text # +39 lines]', 39], ['[Pasted text # +1 line]', 1], ['[Pasted text #]', 0]].map(([label, more]) => shows(short(LONG, '', left + Number(more)), around(String(label))))).toEqual([true, true, true]);
    expect(shows(short(LONG), around('[Pasted text # +1 line]'))).toBe(false);
  });

  it('and never one shorter than what is shown of it', () => {
    const line = 'x'.repeat(600);
    expect(shows(short('', '', 0, line, line), 'x'.repeat(1000))).toBe(false);
  });
});
