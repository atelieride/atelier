import { describe, expect, test } from 'vitest';
import open from '../../../tests/fixtures/claude-panels.txt?raw';
import first from '../../../tests/fixtures/claude-starts.txt?raw';
import { firstLooks, grown, panelSeen, peekEnd, peekTop, sheetAt, type Extent, type Pane } from './panel';

/** The screens of a recording by their names: Claude Code's version, its renderer, the terminal's size and what is there. */
const screens = (all: string) => new Map(all.split(/^=== /m).slice(1).map((its): [string, string[]] => {
  const [name, ...rows] = its.trimEnd().split(/\r?\n/) as [string, ...string[]];
  return [name, Array.from({ length: Number(/x(\d+)/.exec(name)![1]) }, (_, r) => rows[r] ?? '')];
}));
const panels = screens(open), starts = screens(first);

/** The first words under the line something begins at; null: it isn't known where. */
const begins = (rows: readonly string[]): string | null => {
  const top = peekTop(rows);
  return top === null ? null : rows.slice(top + 1).find((r) => r.trim() !== '')!.trim().slice(0, 16);
};
/** Those recorded of what it asks, and of its box. */
const requests = Object.entries(import.meta.glob<string>('../../../tests/fixtures/claude-*/screens/*.txt', { query: '?raw', import: 'default', eager: true }))
  .map(([file, text]): [string, string[]] => [/claude-([\d.]+)\/screens\/(.*)\.txt$/.exec(file)!.slice(1).join(' '), text.split(/\r?\n/)]);
/** Nothing is open on these, or the terminal is too short for its first line. */
const NONE = /idle|paste|image|typed$|after|queued|working|hint|suggested|short-bash/;

/** What Claude said last, over the prompt's box at rest. */
const said = (...its: string[]): string[] => { const rule = '─'.repeat(80); return [...its, '', rule, '❯ ', rule, '  ⏸ manual mode on']; };

describe('where what Claude Code has open begins', () => {
  test('its panels, from the line over their name, whoever draws them', () => {
    const at = Object.fromEntries([...panels].map(([name, rows]) => [name, begins(rows)]));
    expect(at).toEqual({
      '2.1.358 fullscreen 110x40 nothing': null,
      '2.1.358 fullscreen 110x40 config': 'Settings  Status',
      '2.1.358 fullscreen 110x40 model': 'Select model',
      '2.1.358 fullscreen 110x40 status': 'Settings  Status',
      '2.1.358 fullscreen 110x40 usage': 'Settings  Status',
      '2.1.358 fullscreen 110x40 help': 'Help  General   ',
      '2.1.358 fullscreen 110x40 at work': null,
      '2.1.358 fullscreen 110x40 at work, model': 'Select model',
      '2.1.358 fullscreen 110x40 at work, btw': '/btw what time i',
      '2.1.358 fullscreen 110x40 at work, model over a request': 'Select model',
      '2.1.358 fullscreen 110x40 at work, the request': 'Bash command',
      '2.1.358 fullscreen 110x40 the request, in plan mode': 'Bash command',
      '2.1.358 fullscreen 110x40 its start': 'Make auto mode y',
      // Claude's own rules and tables are further in than a line of Claude Code's.
      '2.1.358 fullscreen 110x40 words with rules': null,
      // There the line is under what is shown.
      '2.1.358 fullscreen 110x40 transcript': null,
      '2.1.358 fullscreen 110x40 agents': null,
      '2.1.358 fullscreen 110x40 editor': null,
      '2.1.358 fullscreen 60x16 status': 'Settings  Status',
      '2.1.358 fullscreen 60x16 model': 'Select model',
      '2.1.358 classic 110x40 model': 'Select model',
      '2.1.358 classic 110x40 status': 'Settings  Status',
      '2.1.358 classic 110x40 help': 'Help  General   ',
      '2.1.358 classic 110x40 theme': 'Theme',
      '2.1.358 classic 110x40 at work': null,
      // Over the prompt's box, which stays.
      '2.1.358 classic 110x40 at work, model': 'Select model',
      '2.1.358 classic 110x40 at work, btw': null,
      '2.1.358 classic 110x40 at work, model over a request': 'Select model',
      '2.1.358 classic 110x40 at work, the request': 'Bash command',
      '2.1.358 classic 110x40 the request, in plan mode': 'Bash command',
      '2.1.358 classic 110x40 its start': 'Make auto mode y',
      '2.1.358 classic 110x40 transcript': null,
      // Taller than the terminal.
      '2.1.358 classic 60x16 status': null,
      '2.1.358 classic 60x16 login': 'Login',
      '2.1.339 fullscreen 110x40 config': 'Settings  Status',
      '2.1.339 classic 110x40 resume': 'Resume session',
      '2.1.339 classic 110x40 at work, permissions': 'Permissions  Rec',
      '2.1.339 classic 110x40 at work, btw': null
    });
  });

  test('what it asks, with all that is asked, also over a message that is being written', () => {
    const asks = requests.filter(([name]) => !NONE.test(name) || /(amend|field|plan|question|several|narrow).*typed$/.test(name)), none = requests.filter((r) => !asks.includes(r));
    for (const [name, rows] of none) expect([name, peekTop(rows)]).toEqual([name, null]);
    const firsts = (which: RegExp) => [...new Set(asks.filter(([name]) => which.test(name)).map(([, rows]) => begins(rows)))];
    expect(asks.length).toBeGreaterThan(40);
    expect(firsts(/bash|held|agent/)).toEqual(['Bash command', 'Bash command · f', 'Bash        · fr']);
    expect(firsts(/edit/)).toEqual(['Edit file']);
    expect(firsts(/plan/)).toEqual(['────────────────', 'Ready to code?']);
    expect(firsts(/2\.1\.332 (question|several)/)).toEqual(['☐ Fruit', '☐ Color', '←  ☐ Season  ☐ D', '←  ☒ Season  ☒ D', '←  ☒ Season  ☐ D', '←  ☒ Pets  ✔ Sub', '←  ☐ Pets  ✔ Sub']);
    expect(firsts(/2\.1\.358 .*(question|several)/).every((words) => words?.startsWith('Ask '))).toBe(true);
  });

  test('a line right over the last rows is none of a panel’s, and one that is short isn’t across the terminal', () => {
    const line = '─'.repeat(40);
    expect(peekTop(['⏺ Done', '', line, '  One', '  Two', '  esc to close  '])).toBe(2);
    expect(peekTop(['⏺ Done', '', line, '', '  One', '  esc to close'])).toBeNull();
    expect(peekTop(['⏺ Done', '', '─────', '  One', '  Two', '  esc to close'])).toBeNull();
    expect(peekTop(['❯ /config   ', '', `${line}   `, '  One', '  Two', '  esc to close', '', ''])).toBe(2);
    // Of something before what is said last; or drawn by Claude, or by what it ran.
    expect(peekTop([line, '  One', '  Two', '  esc to close', '⏺ Done', '', '  Three'])).toBeNull();
    for (const its of [`  ${'▔'.repeat(40)}`, '▔▔▔']) expect([its, peekTop(['⏺ Done', '', its, '  One', '  Two', '  esc to close'])]).toEqual([its, null]);
    // The last panel's.
    expect(peekTop(['▔'.repeat(40), '  One', '▔'.repeat(40), '  Two'])).toBe(2);
    expect(peekTop([])).toBeNull();
    expect(peekTop(['', ''])).toBeNull();
  });
});

describe('over the prompt’s box', () => {
  const line = '─'.repeat(40), panel = ['⏺ Done', '', line, '  Select model', '  1. One', '  2. Two', '  enter to select · esc to cancel', ''];
  test('it is found whatever the box has in it, and in its edge', () => {
    for (const [edge, words] of [[line, '❯ '], [line, '! ls'], [line, '> Fix it'], [`${'─'.repeat(20)} Checkout totals ──`, '❯ ']] as const) {
      const rows = [...panel, edge, words, line, '  ? for shortcuts'];
      expect([words, edge, peekTop(rows), panelSeen(rows)]).toEqual([words, edge, 2, true]);
    }
  });
});

/** At the first look, in a terminal made for it. */
const asksFirst = (rows: string[]): boolean => firstLooks(false)(rows);

describe('before there is a session', () => {
  /** What a terminal has over what is started in it. */
  const shell = ['~/shop on main', '❯ claude --name=checkout'];

  test('whatever Claude Code asks is seen, in every width, also under the lines of the shell that started it', () => {
    expect(starts.size).toBeGreaterThan(10);
    for (const [name, rows] of starts) expect([name, asksFirst(rows), asksFirst([...shell, ...rows])]).toEqual([name, true, true]);
    for (const last of ['Press Enter to continue…', ' Paste code here if prompted > ', '  Login successful. Press Enter to continue']) expect([last, asksFirst([...shell, '', last, ''])]).toEqual([last, true]);
    // Where that begins is known for those that have a line over them.
    expect([...starts].map(([name, rows]) => [name.replace(/^\S+ /, ''), begins(rows)])).toEqual([
      ['classic 110x40 theme', null], ['classic 110x40 sign in', null], ['fullscreen 110x40 trust', 'Trust this folde'], ['classic 60x16 trust', 'Trust this folde'], ['classic 110x40 bypass', 'WARNING: Claude '],
      ['classic 110x40 trust', 'Trust this folde'], ['classic 110x40 servers', 'New MCP server f'], ['classic 110x40 imports', 'Allow external C'], ['classic 110x40 key', 'Detected a custo'],
      ['classic 28x30 trust', 'Trust this folde'], ['classic 28x30 servers', 'New MCP server f'], ['classic 110x40 trust', 'Accessing worksp'], ['classic 60x16 servers', 'New MCP server f']
    ]);
  });

  test('a shell doesn’t ask, at work on the command or at its prompt, nor does a Claude that is there', () => {
    const rule = '─'.repeat(40), its = ['❯ 1. Fix the total', '', '⏺ Done: press Enter to continue, or enter to confirm the next one', '  2. Then the tests'];
    for (const rows of [[], ['', ''], shell, ['me@mac shop % claude'], [...its, ...shell], [...its, '', rule, '❯ ', rule, '  ? for shortcuts'], ...['nothing', 'at work', 'words with rules'].map((x) => panels.get(`2.1.358 fullscreen 110x40 ${x}`)!)])
      expect([rows, asksFirst(rows)]).toEqual([rows, false]);
  });
});

describe('where a Claude was before', () => {
  const left = ['⏺ Which of the two?', '  ❯ 1. Keep both', '    2. Keep one'], last = ['⏺ Done. Press Enter to continue'], trust = [...starts].find(([name]) => name.includes('trust'))![1];
  const again = (...looks: string[][]) => { const asks = firstLooks(true); return looks.map((rows) => asks(rows)); };

  test('what that one left on the screen is asked by nobody, wherever it goes there; what is asked after it is', () => {
    for (const old of [left, last]) {
      const prompt = [...old, '', '~/shop on main', '❯ claude --resume=s1'];
      expect([old, again(old, prompt, ['', ...prompt.slice(1)], trust, trust)]).toEqual([old, [false, false, false, true, true]]);
      // The same words, once they had gone.
      expect([old, again(old, ['~/shop on main'], old)]).toEqual([old, [false, false, true]]);
    }
    expect(again(['~/shop on main'], trust)).toEqual([false, true]);
  });
});

describe('where it ends', () => {
  test('at the screen’s end where all of that is Claude Code’s, else with what is written last', () => {
    expect(peekEnd(panels.get('2.1.358 fullscreen 110x40 usage')!, true)).toBe(40);
    const rows = panels.get('2.1.358 classic 110x40 model')!;
    expect(rows[peekEnd(rows, false) - 1]).toContain('esc to cancel');
    expect(peekEnd(['', ''], false)).toBe(2);
  });

  test('over the prompt’s box, that stays under it while Claude works; with all of it there where it isn’t known where it begins', () => {
    const last = (name: string): string => { const rows = panels.get(name)!; return rows[peekEnd(rows, false) - 1]!.trim(); };
    expect(['2.1.358 classic 110x40 at work, model', '2.1.358 classic 110x40 at work, model over a request', '2.1.339 classic 110x40 at work, permissions'].map(last)).toEqual([
      '↑/↓ to navigate · s to use this session only · enter to save · esc to cancel', '↑/↓ to navigate · s to use this session only · enter to save · esc to cancel', '↓ to navigate · ←/→ to switch · / to search · Esc to close'
    ]);
    expect(last('2.1.358 classic 110x40 at work, btw')).toBe('⏸ manual mode on');
    expect(last('2.1.358 classic 110x40 at work, the request')).toBe('tab to amend · esc to cancel');
  });

  test('over the upper edge of that box, with the session’s name in it, which is there under what Claude asks', () => {
    for (const renderer of ['fullscreen', 'classic']) {
      const rows = panels.get(`2.1.358 ${renderer} 110x40 the request, in plan mode`)!;
      expect([renderer, rows[peekEnd(rows, renderer === 'fullscreen') - 1]!.trim(), begins(rows)]).toEqual([renderer, 'tab to amend · esc to cancel', 'Bash command']);
    }
  });
});

describe('whether something is open that nobody tells of', () => {
  test('a panel is, at rest and at work; what Claude asks, and what isn’t open, isn’t one', () => {
    const seen = [...panels].filter(([, rows]) => panelSeen(rows)).map(([name]) => name.replace(/ \d+x\d+/, ''));
    expect(seen).toEqual([
      '2.1.358 fullscreen config', '2.1.358 fullscreen model', '2.1.358 fullscreen status', '2.1.358 fullscreen usage', '2.1.358 fullscreen help', '2.1.358 fullscreen at work, model', '2.1.358 fullscreen at work, btw',
      '2.1.358 fullscreen at work, model over a request', '2.1.358 fullscreen its start', '2.1.358 fullscreen status', '2.1.358 fullscreen model',
      '2.1.358 classic model', '2.1.358 classic status', '2.1.358 classic help', '2.1.358 classic theme', '2.1.358 classic at work, model', '2.1.358 classic at work, btw', '2.1.358 classic at work, model over a request',
      '2.1.358 classic its start', '2.1.358 classic status', '2.1.358 classic login', '2.1.339 fullscreen config', '2.1.339 classic resume', '2.1.339 classic at work, permissions', '2.1.339 classic at work, btw'
    ]);
    // Of the others only /model, and the folder that is to be trusted before there is a session.
    expect(requests.filter(([, rows]) => panelSeen(rows)).map(([name]) => name)).toEqual(['2.1.332 model', '2.1.332 trust', '2.1.358 model', '2.1.358 trust']);
  });

  test('also where its keys take more than a row, as in a narrow terminal; a request’s words broken there are still one’s', () => {
    const line = '─'.repeat(40);
    expect(panelSeen(['⏺ Done', '', line, '  Select model', '  1. One', '  2. Two', '  enter to set as default · s for this', '  session only · esc', '  to cancel'])).toBe(true);
    expect(panelSeen(['⏺ Done', '', line, '  Bash command', '  rm -rf dist', '  Do you want', '  to proceed?', '❯ 1. Yes', '  2. No', '  esc to cancel'])).toBe(false);
    // What was said before says nothing of it.
    expect(panelSeen(['⏺ Do you want to go on? I would like to proceed.', '', '  /btw what time is it?', '  Noon.', '  esc to close'])).toBe(true);
    // Something that isn't left with a key isn't known for a panel.
    expect(panelSeen(['⏺ Done', '', line, '  One', '  Two', '  Three'])).toBe(false);
  });

  test('the answers to be sent are what it asks still, with their first row out of sight', () => {
    const [, rows] = requests.find(([name]) => name === '2.1.332 questions-review')!;
    const from = rows.findIndex((r) => r.includes('Review your answers'));
    expect(from).toBeGreaterThan(0);
    expect(panelSeen([...rows.slice(from), '  enter to select · esc to cancel'])).toBe(false);
  });

  test('words of Claude’s about the same keys aren’t', () => {
    expect(panelSeen(['⏺ Keys', '', '  Then press esc to close'])).toBe(false);
    expect(panelSeen(['⏺ Keys', '', '  esc to cancel the upload'])).toBe(false);

    expect(panelSeen(['⏺ Before you go, press', '  esc to close'].concat('', '✻ Working… (3s)'))).toBe(false);
    expect(panelSeen(['⏺ It says: press esc to close'])).toBe(false);
    expect(panelSeen(['⏺ Keys', '', '  enter to select · esc to close', '✻ Cooked for 2s'])).toBe(false);
    // Nor are they over the prompt's box: what is open there has a line, or is what was asked on the side.
    expect(panelSeen(said('⏺ At its foot it says:', '', '  enter to select · esc to cancel'))).toBe(false);
    expect(panelSeen(said('⏺ For a question on the side:', '', '  type /btw and the question', '  esc to close'))).toBe(false);
    expect(panelSeen(said('⏺ Done', '', '  /btw what time is it?', '    Noon.', '', '  c to copy · f to fork · esc to close'))).toBe(true);
  });
});

describe('what is seen of it from then on', () => {
  const after = (...all: Extent[]) => all.reduce<Extent | null>(grown, null);
  test('never less: what a person looks at stays where it is', () => {
    expect(after({ top: 26, end: 40 }, { top: 20, end: 40 }, { top: 30, end: 40 })).toEqual({ top: 20, end: 40 });
    // Where it isn't the last thing on the screen it is as tall, over what is its end now.
    expect(after({ top: 12, end: 26 }, { top: 12, end: 20 })).toEqual({ top: 6, end: 20 });
    expect(after({ top: 2, end: 26 }, { top: 2, end: 9 })).toEqual({ top: 0, end: 9 });
    // And goes along with what grows over it.
    expect(after({ top: 5, end: 20 }, { top: 9, end: 24 })).toEqual({ top: 9, end: 24 });
  });

  test('all of it once its first line is out of sight, and just it as soon as it is known where it is', () => {
    expect(after({ top: 12, end: 40 }, { top: null, end: 40 })).toEqual({ top: null, end: 40 });
    expect(after({ top: null, end: 40 }, { top: 26, end: 40 })).toEqual({ top: 26, end: 40 });
  });
});

describe('the place of its sheet', () => {
  // Rows of 17 from 16 down: 40 of them, and 14 left over.
  const pane = (o: Partial<Pane> = {}): Pane => ({ width: 1000, height: 710, from: 16, row: 17, rows: 40, top: 26, end: 40, ...o });
  /** Where a row is drawn once the terminal is moved. */
  const drawn = (p: Pane, r: number, up: number) => p.from + r * p.row - up;

  test('at the bottom of the chat, from the line down, with a head in place of what is over it', () => {
    const p = pane(), s = sheetAt(p);
    // The terminal's last row stands 10 over the sheet's lower edge, and that 22 over the pane's.
    expect(s.up).toBe(18);
    expect(p.height - s.bottom - s.up).toBe(p.height - 22);
    expect(drawn(p, 40, s.up) + 10).toBe(p.height - 22);
    // Its first row is whole under the head, the line isn't there.
    expect(s.cut).toBeLessThan(drawn(p, 27, 0));
    expect(s.cut).toBeGreaterThan(drawn(p, 26, 0) + p.row / 2);
    expect(s.top + 38).toBe(s.cut - s.up);
  });

  test('what is short, high up on its screen, comes down to the same place', () => {
    const p = pane({ top: 5, end: 16 }), s = sheetAt(p);
    expect(drawn(p, 16, s.up) + 10).toBe(p.height - 22);
    expect(s.up).toBeLessThan(0);
    expect(s.top + 38).toBe(s.cut - s.up);
  });

  test('as tall as the pane, it leaves a little of the chat over it, and all its rows are there', () => {
    for (const rows of [16, 40]) {
      const p = pane({ rows, top: 2, end: rows, height: 16 + rows * 17 + 14 }), s = sheetAt(p);
      expect(s.top).toBeGreaterThanOrEqual(8);
      expect(s.cut).toBeLessThan(drawn(p, 3, 0));
      expect(drawn(p, rows, s.up)).toBeLessThanOrEqual(p.height - 4);
    }
  });

  test('where nobody knows its place nearly all of the terminal is there, from a whole row down', () => {
    const p = pane({ top: null }), s = sheetAt(p);
    expect((s.cut - p.from) % p.row).toBe(0);
    expect(s.top).toBeGreaterThanOrEqual(8);
    expect(s.top).toBeLessThan(8 + p.row);
    expect(drawn(p, 40, s.up) + 10).toBe(p.height - 22);
  });

  test('in a pane with no room the last rows are kept, and the head stays in it', () => {
    for (const rows of [3, 5, 8]) for (const top of [0, 1, null]) {
      const p = pane({ rows, top, end: rows, height: 16 + rows * 17 + 12 }), s = sheetAt(p);
      expect(s.top).toBeGreaterThanOrEqual(0);
      expect(drawn(p, rows, s.up)).toBeLessThanOrEqual(p.height);
      expect(s.top + 38).toBe(s.cut - s.up);
      expect(s.bottom).toBeGreaterThanOrEqual(0);
    }
    // Not even a row's worth is left under the last one.
    expect(sheetAt(pane({ height: 700 })).bottom).toBe(0);
    // Of a short terminal no more than a quarter is out of sight where its place isn't known.
    expect(sheetAt(pane({ rows: 8, top: null, end: 8, height: 166 })).cut).toBe(16 + 2 * 17);
  });

  test('a narrow one has it nearer to its edge', () => {
    expect([500, 639, 640].map((width) => sheetAt(pane({ width })).up)).toEqual([6, 6, 18]);
  });

  test('it is moved by whole pixels of the display: letters stay sharp', () => {
    for (const px of [1, 0.5, 0.8, 1 / 1.5]) {
      const s = sheetAt(pane({ row: 16.8, height: 703.3, px }));
      for (const x of [s.up, s.cut]) expect(Math.abs(x / px - Math.round(x / px))).toBeLessThan(1e-6);
      expect(s.top + 38).toBeCloseTo(s.cut - s.up);
    }
  });
});
