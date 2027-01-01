import { describe, expect, it, vi } from 'vitest';
import { SAMPLES, seen } from '../../../../tests/support/chat-words';
import { took } from '../../../../tests/support/in-time';
import { read, type Flow } from './tree';
import { Writing, finished, notesOf } from './writing';

// A reader that gives up on some texts: no text is known that does it.
vi.mock('./tree', async (real) => {
  const tree = await real<typeof import('./tree')>();
  return { ...tree, read: vi.fn((text: string, how?: Parameters<typeof tree.read>[1]) => { if (text.includes('\u0000')) throw new Error('unreadable'); return tree.read(text, how); }) };
});

describe('a text while it is written', () => {
  it('what is finished is the same piece every time, what is open is read again', () => {
    const w = new Writing();
    const a = w.read('# One\n\nTwo **thr');
    expect([seen(a.flows), a.done]).toEqual(['One\nTwo thr', 0]);
    const b = w.read('# One\n\nTwo **three**\n\nFour');
    expect([seen(b.flows), b.done]).toEqual(['One\nTwo three\nFour', 1]);
    const c = w.read('# One\n\nTwo **three**\n\nFour\n\n- fi');
    expect([seen(c.flows), c.done]).toEqual(['One\nTwo three\nFour\nfi', 2]);
    expect(c.flows[0]).toBe(b.flows[0]);
    expect(c.flows[1]).not.toBe(b.flows[1]);
    expect(w.read('# One\n\nTwo **three**\n\nFour\n\n- five').flows[1]).toBe(c.flows[1]);
  });
  it('a link’s address that comes later is known by what was finished before', () => {
    const w = new Writing();
    expect(w.read('See [the rule][r].\n\nMore.\n\n').flows[0]).toEqual({ t: 'p', in: ['See the rule.'] });
    expect(w.read('See [the rule][r].\n\nMore.\n\n[r]: https://example.com/r\n').flows[0]).toEqual({ t: 'p', in: ['See ', { t: 'web', url: 'https://example.com/r', in: ['the rule'] }, '.'] });
  });
  it('the end of it is where the writing is: code goes on, an address isn’t a link yet', () => {
    const w = new Writing();
    expect(w.read('a\n\n```ts\nb').flows[1]).toEqual({ t: 'code', lang: 'ts', text: 'b', open: true });
    expect(w.read('a\n\n```ts\nb\n```\n\nhttps://exam').flows.slice(1)).toEqual([{ t: 'code', lang: 'ts', text: 'b', open: false }, { t: 'p', in: ['https://exam'] }]);
  });
  it('of a list being written the finished items are the same ones every time, and it is one list', () => {
    const w = new Writing(), items = (f: Flow | undefined) => (f?.t === 'list' ? f.items : []);
    const a = w.read('Intro\n\n3. a\n4. b\n5. c');
    expect([seen(a.flows), a.done, a.kept]).toEqual(['Intro\na\nb\nc', 1, 1]);
    const b = w.read('Intro\n\n3. a\n4. b\n5. c\n6. d **e');
    expect([seen(b.flows), b.done, b.kept]).toEqual(['Intro\na\nb\nc\nd e', 1, 2]);
    expect(b.flows[1]).toMatchObject({ t: 'list', start: 3 });
    expect(items(b.flows[1])[0]).toBe(items(a.flows[1])[0]);
    // What comes after it, a line not over, may still be the last item's.
    const c = w.read('Intro\n\n3. a\n4. b\n5. c\n6. d **e**\n\nAfter');
    expect([seen(c.flows), c.done, c.kept]).toEqual(['Intro\na\nb\nc\nd e\nAfter', 1, 3]);
    const d = w.read('Intro\n\n3. a\n4. b\n5. c\n6. d **e**\n\nAfter\n');
    expect([seen(d.flows), d.done, d.kept]).toEqual(['Intro\na\nb\nc\nd e\nAfter', 2, 0]);
    expect(items(d.flows[1])[0]).toBe(items(a.flows[1])[0]);
    // It is the same list from then on, whatever comes.
    expect(w.read('Intro\n\n3. a\n4. b\n5. c\n6. d **e**\n\nAfter\n\n- x\n- y\n- z\n').flows[1]).toBe(d.flows[1]);
  });
  it('those finished stay so while the one after them is only a dash', () => {
    const w = new Writing(), { flows, done, kept } = w.read('- a\n- b\n- \n');
    expect([seen(flows).trim(), done, kept]).toEqual(['a\nb', 0, 2]);
  });
  it('and so are a table’s rows', () => {
    const w = new Writing(), rows = (f: Flow | undefined) => (f?.t === 'table' ? f.rows : []);
    const a = w.read('| h |\n|:-:|\n| a |\n| b |\n| c');
    expect([seen(a.flows), a.done, a.kept]).toEqual(['h\na\nb\nc', 0, 2]);
    const b = w.read('| h |\n|:-:|\n| a |\n| b |\n| c |\n| **d');
    expect([seen(b.flows), b.done, b.kept]).toEqual(['h\na\nb\nc\nd', 0, 3]);
    expect(b.flows[0]).toMatchObject({ t: 'table', align: ['center'], head: [['h']] });
    expect(rows(b.flows[0])[1]).toBe(rows(a.flows[0])[1]);
  });
  it('another text in its place begins again', () => {
    const w = new Writing();
    w.read('a\n\nb\n\nc');
    const { flows, done } = w.read('x **y');
    expect([seen(flows), done]).toEqual(['x y', 0]);
  });
  it('a link’s address or a note that comes at the end has only what names it read again', () => {
    const w = new Writing(), text = Array.from({ length: 50 }, (_, i) => `Paragraph ${i} of [the text ${i}][r${i}]${i === 7 ? ', as [the rule][Rule]' : ''} has a note[^${i}] too.`).join('\n\n').concat('\n\nEnd.');
    w.read(`${text}\n`);
    vi.mocked(read).mockClear();
    const { flows } = w.read(`${text}\n\n[rule]: https://example.com/rule\n`);
    expect(vi.mocked(read).mock.calls.map(([t]) => t.slice(0, 13))).toEqual(['Paragraph 7 o', 'End.', '[rule]: https']);
    expect(JSON.stringify(flows[7])).toContain('https://example.com/rule');
    vi.mocked(read).mockClear();
    w.read(`${text}\n\n[rule]: https://example.com/rule\n[r9]: https://example.com/9\n`);
    w.read(`${text}\n\n[rule]: https://example.com/rule\n[r9]: https://example.com/9\n[r9]: https://example.com/other\n`);
    expect(vi.mocked(read).mock.calls.map(([t]) => t.slice(0, 11)).filter((t) => t.startsWith('P'))).toEqual(['Paragraph 9']);
    // So has a note whose mark could have been anything.
    const noted = new Writing();
    expect(seen(noted.read('A pattern [^abc] here.\n\nMore.\n').flows)).toBe('A pattern [^abc] here.\nMore.');
    expect(noted.read('A pattern [^abc] here.\n\nMore.\n\n[^abc]: Words.\n').flows[0]).toEqual({ t: 'p', in: ['A pattern ', { t: 'mark', id: 'abc' }, ' here.'] });
  });
  it('each sample ends as the whole of it is', () => {
    for (const [name, text] of Object.entries(SAMPLES)) {
      const w = new Writing();
      for (let i = 0; i < text.length; i += 17) w.read(text.slice(0, i));
      expect([name, w.read(text).flows]).toEqual([name, read(text, { live: true })]);
    }
  });
});

// Far more than these take on a slow computer busy with other tests too: each word took longer the longer they were.
describe('a long one, however long, takes no longer at its end', () => {
  /** What each character more takes, on average. */
  const each = (text: string, more: string, most: number): number => {
    const w = new Writing();
    let all = text;
    w.read(all);
    return took(() => { for (const c of more) w.read(all += c); }, most * more.length) / more.length;
  };
  it('a list, a table', () => {
    const words = 'The total takes **three steps**, in `src/cart/total.ts`';
    expect(each(Array.from({ length: 2000 }, (_, i) => `- ${words} ${i}\n`).join(''), `- ${words}\n- ${words}\n`, 12)).toBeLessThan(12);
    expect(each(`| a | b |\n|---|---|\n${Array.from({ length: 2000 }, (_, i) => `| ${words} | ${i} |\n`).join('')}`, `| ${words} | 1 |\n| ${words} | 2 |\n`, 12)).toBeLessThan(12);
  });
  it('the addresses at the end of a long text', () => {
    const text = `${Array.from({ length: 200 }, (_, i) => `Paragraph ${i} of [the text][r${i}] has a note[^${i}] too, and **more** \`words\`.`).join('\n\n')}\n\n`;
    const w = new Writing(), all = () => { w.read(text); for (let i = 1; i <= 200; i++) w.read(text + Array.from({ length: i }, (_, n) => `[r${n}]: https://example.com/${n}\n`).join('')); };
    expect(took(all, 3000)).toBeLessThan(3000);
  });
});

describe('a text of thousands of signs that nobody would write', () => {
  it('is only a text, and takes no time, while it is written and when it is over', () => {
    for (const m of ['a* ', '*a ', '_a_ ', '](', '[a](', '[a][b]', '<!--', '*a*', '**a** ', '~~a', '<']) {
      const text = `x ${m.repeat(8000)}`, w = new Writing(), all = seen(finished(text));
      // Where they do end, the first ones mean what they do.
      if (/^(~~a|([*_]+)a\2 ?)$/.test(m)) expect([all.length < text.length, all.slice(-9000)]).toEqual([true, text.trim().slice(-9000)]); else expect(all).toBe(text.trim());
      for (let i = 0; i < 5; i++) expect(seen(w.read(text.slice(0, text.length - 20 + i)).flows).length).toBeGreaterThan(7000);
      expect(took(() => { finished(text); for (let i = 5; i < 10; i++) w.read(text.slice(0, text.length - 20 + i)); }, 5000), JSON.stringify(m)).toBeLessThan(5000);
    }
    // All of them take seconds, and many more on a computer with too much to do.
  }, 120_000);
  it('whatever it is that nobody would write', () => {
    for (const text of ['- ', '1. ', '> ', '>', '<?', '<!A', '<![CDATA[', ']', '*_', '=\n', 'a\n-\n', 'a_b_', '- a\n'].map((m) => `${m.repeat(30_000 / m.length)}x`).concat(`${'*'.repeat(9000)}x${'*'.repeat(9000)}`, `> ${'a\n'.repeat(8000)}x`)) {
      const w = new Writing(), all = () => { finished(`${text} ${Math.random()}`); w.read(text.slice(0, -1)); w.read(text); };
      expect(took(all, 4000), JSON.stringify(text.slice(0, 20))).toBeLessThan(4000);
    }
  }, 120_000);
});

describe('a text nobody can read', () => {
  const text = 'a **b** \u0000';
  it('is there as it is written, and what comes after it too', () => {
    expect(finished(text)).toEqual([{ t: 'p', in: [text] }]);
    const w = new Writing();
    vi.mocked(read).mockClear();
    for (const t of [text, `${text}\nb`, `${text}\nb\n\nc`]) expect(w.read(t)).toEqual({ flows: [{ t: 'p', in: [t] }], done: 0, kept: 0 });
    // Tried once, not at every word.
    expect(read).toHaveBeenCalledTimes(1);
    // Another in its place is read as any other.
    expect(seen(w.read('a **b').flows)).toBe('a b');
  });
});

describe('a text that is over', () => {
  it('is what it was while it was written, however its lines end', () => {
    for (const text of ['> [!NOTE]\r\n> a\r\n', 'a  \r\nb\r\rc', '\uFEFF# a\n\nb']) {
      expect(finished(text)).toEqual(read(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')));
      expect(new Writing().read(`${text}\n`).flows).toEqual(finished(text));
    }
    expect(finished('> [!NOTE]\r\n> a\r\n')).toMatchObject([{ t: 'alert' }]);
  });
  it('is read once, however many times it is drawn', () => {
    const text = 'a **b** c';
    expect(finished(text)).toBe(finished(`${text}`));
    expect(finished(text)).toEqual(read(text));
  });
  it('those not drawn for long are forgotten, and so are the largest', () => {
    const first = finished('first');
    for (let i = 0; i < 1000; i++) { finished(`text ${i}`); expect(finished('first')).toBe(first); }
    for (let i = 0; i < 1000; i++) finished(`text ${i}`);
    expect(finished('first')).not.toBe(first);
    const large = 'word '.repeat(100_000);
    expect(finished(large)).not.toBe(finished(large));
    expect(finished('text 999')).toBe(finished('text 999'));
  });
});

describe('the numbers of the notes', () => {
  it('in the order they are named, wherever they are', () => {
    expect([...notesOf(read('a[^x] **b[^2]** [^x]\n\n- c[^y]\n\n| d |\n|---|\n| e[^z] |\n\n<details><summary>f[^t]</summary>g</details>\n\n[^2]: two\n[^x]: ex, as in[^w]\n[^y]: why\n[^z]: zed\n[^never]: named\n[^w]: last\n[^t]: title'))]).toEqual([['x', 1], ['2', 2], ['y', 3], ['z', 4], ['t', 5], ['w', 6], ['never', 7]]);
  });
  it('none is the same nothing', () => {
    expect(notesOf(read('a'))).toBe(notesOf(read('b')));
  });
});
