import { describe, expect, it } from 'vitest';
import { took } from '../../../tests/support/in-time';
import { clean, type Picked } from './clean';

type Kids = readonly Picked[];
const el = (tag: string, ...kids: Kids): Picked => ({ tag, kids });
const p = (...kids: Kids) => el('p', ...kids), li = (n: number | undefined, ...kids: Kids): Picked => ({ tag: 'li', kids, ...(n === undefined ? {} : { n }) });
const link = (url: string, ...kids: Kids): Picked => ({ tag: 'a', url, kids }), BOX: Picked = { tag: 'input', kids: [], done: false };

describe('what is selected, for other programs', () => {
  it('is formatted as it is here, with nothing of how it looks here; and as it reads', () => {
    expect(clean([
      el('h3', 'Where it is'),
      p('In ', el('strong', 'two ', el('em', 'places')), ', ', el('del', 'three'), ': ', el('code', 'total()'), ' and ', el('a', el('code', el('span', 'src/cart/'), 'total.ts', el('i', ':12'))), '.'),
      el('hr'),
      p('Press ', el('kbd', '⌘S'), ', x', el('sup', '2'), ' < 3 & "more"')
    ])).toEqual({
      html: '<h3>Where it is</h3><p>In <strong>two <em>places</em></strong>, <del>three</del>: <code>total()</code> and <code>src/cart/total.ts:12</code>.</p><hr><p>Press <kbd>⌘S</kbd>, x<sup>2</sup> &lt; 3 &amp; "more"</p>',
      text: 'Where it is\n\nIn two places, three: total() and src/cart/total.ts:12.\n\n---\n\nPress ⌘S, x2 < 3 & "more"'
    });
  });

  it('keeps the lines of a paragraph, and drops what holds no words', () => {
    expect(clean([p('One\ntwo', el('br'), 'three\n'), p(), p('  ', el('strong')), el('ul'), el('div', el('div'))])).toEqual({ html: '<p>One<br>two<br>three</p>', text: 'One\ntwo\nthree' });
    // Three clicks on a paragraph reach the beginning of what is under it.
    for (const next of [el('blockquote', p('')), el('table', el('thead', el('tr', el('th', ''), el('th', '')))), el('pre', el('code', '\n')), el('ol', li(1, p(''))), el('ul', li(undefined, p(BOX, ''))), el('ul', li(undefined, BOX, '')), el('dl', '')]) expect(clean([p('One'), next])).toEqual({ html: '<p>One</p>', text: 'One' });
    expect(clean([el('ol', li(1, p('One')), li(2, p('')))])).toEqual({ html: '<ol><li>One</li></ol>', text: '1. One' });
    expect(clean([p('One'), BOX, ' '])).toEqual({ html: '<p>One</p>', text: 'One' });
    expect(clean([p('One ', el('strong', ''), el('code'), 'two')])).toEqual({ html: '<p>One two</p>', text: 'One two' });
    expect(clean([p(' '), el('ul', li(undefined, ' '))])).toBeNull();
    expect(clean([])).toBeNull();
  });

  it('a code in a line of words is the characters it has', () => {
    expect(clean([p('Only ', el('code', 'a < b && c<br>'), ' holds')])).toEqual({ html: '<p>Only <code>a &lt; b &amp;&amp; c&lt;br&gt;</code> holds</p>', text: 'Only a < b && c<br> holds' });
  });

  it('the items of a list have the numbers they have here, whatever is missing between them', () => {
    expect(clean([el('ol', li(1, p('One')), li(2, p('')), li(3, p('Three')), li(4, p('Four')))])).toEqual({
      html: '<ol><li>One</li><li value="3">Three</li><li>Four</li></ol>', text: '1. One\n3. Three\n4. Four'
    });
  });

  it('words with no paragraph of their own are one, also between two others', () => {
    expect(clean([el('div', 'Some ', el('b', 'words'), p('A paragraph'), 'and more')])).toEqual({ html: '<p>Some <strong>words</strong></p><p>A paragraph</p><p>and more</p>', text: 'Some words\n\nA paragraph\n\nand more' });
  });

  it('a few words picked from a line are just those', () => {
    expect(clean(['a few words'])).toEqual({ html: 'a few words', text: 'a few words' });
    expect(clean([el('strong', 'a few')])).toEqual({ html: '<strong>a few</strong>', text: 'a few' });
    // From the end of a line to the next one, or a long text that has one of its own.
    expect(clean([el('span', '\nwords '), 'as they are\n'])).toEqual({ html: 'words as they are<br>', text: 'words as they are\n' });
  });

  it('a link leads there, and says where in plain words, once', () => {
    expect(clean([p('See ', link('https://example.com/a?b=1&c="2"', 'the ', el('em', 'page')), ', ', link('https://example.com/', 'https://example.com'), ' or ', link('https://example.com/shop', 'example.com/shop'), '.')])).toEqual({
      html: '<p>See <a href="https://example.com/a?b=1&amp;c=%222%22">the <em>page</em></a>, <a href="https://example.com/">https://example.com</a> or <a href="https://example.com/shop">example.com/shop</a>.</p>',
      text: 'See the page (https://example.com/a?b=1&c=%222%22), https://example.com or example.com/shop.'
    });
    // Only to a page: anything else is its words.
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'not an address']) expect(clean([p(link(url, 'here'))])).toEqual({ html: '<p>here</p>', text: 'here' });
  });

  it('lists keep their numbers, what is in them, and what is ticked', () => {
    const inner = el('ul', li(undefined, p('a')), li(undefined, p('b\nc'), el('ol', li(1, p('deep')))));
    expect(clean([el('ol', li(9, p('nine'), inner), li(10, p('ten'), p('and more'), el('pre', 'x\n  y\n')))])).toEqual({
      html: '<ol start="9"><li>nine<ul><li>a</li><li>b<br>c<ol><li>deep</li></ol></li></ul></li><li>ten<p>and more</p><pre><code>x\n  y</code></pre></li></ol>',
      text: '9. nine\n   - a\n   - b\n     c\n     1. deep\n10. ten\n    and more\n    x\n      y'
    });
    expect(clean([el('ul', li(undefined, p({ tag: 'input', kids: [], done: true }, 'Round once')), li(undefined, p(BOX, 'Test it')))])).toEqual({
      html: '<ul><li>☑ Round once</li><li>☐ Test it</li></ul>', text: '- [x] Round once\n- [ ] Test it'
    });
  });

  it('code is as it was written, down to its blanks; alone it is only that', () => {
    const code = el('pre', el('code', el('div', 'const a = 1;\n  b();'), el('div', '\n'), el('div', '\tc();')));
    expect(clean([code])).toEqual({ html: '<pre><code>const a = 1;\n  b();\n\n\tc();</code></pre>', text: 'const a = 1;\n  b();\n\n\tc();' });
    expect(clean([p('Then:'), code, p('Done.')])!.text).toBe('Then:\n\nconst a = 1;\n  b();\n\n\tc();\n\nDone.');
    // Pasted in a terminal, a break at its end would run it.
    expect(clean([el('pre', 'npm test\n')])).toEqual({ html: '<code>npm test</code>', text: 'npm test' });
    expect(clean([el('pre', el('code', '  indented'))])!.text).toBe('  indented');
    // The lines of a change, each with a break of its own.
    expect(clean([el('pre', el('div', el('span', 'a\n')), el('div', el('span', '\n')), el('div', el('span', 'b\n')))])!.text).toBe('a\n\nb');
  });

  it('a table has its cells apart, for a document and for a spreadsheet', () => {
    const table = el('table', el('thead', el('tr', el('th', 'Lines'), el('th', 'Total'))), el('tbody', el('tr', el('td', '3 × ', el('code', '0.1')), el('td', '0.3')), el('tr', el('td'), el('td', 'a\nb'))));
    expect(clean([table])).toEqual({
      html: '<table border="1"><thead><tr><th>Lines</th><th>Total</th></tr></thead><tbody><tr><td>3 × <code>0.1</code></td><td>0.3</td></tr><tr><td></td><td>a<br>b</td></tr></tbody></table>',
      text: 'Lines\tTotal\n3 × 0.1\t0.3\n\ta b'
    });
  });

  it('what somebody else says is told apart: a quote, a note, the person’s own message', () => {
    expect(clean([el('blockquote', p('One'), el('ul', li(undefined, 'two'))), p('After')])).toEqual({ html: '<blockquote><p>One</p><ul><li>two</li></ul></blockquote><p>After</p>', text: '> One\n>\n> - two\n\nAfter' });
    expect(clean([el('blockquote', 'Why?\n\nTell me'), p('So')])).toEqual({ html: '<blockquote><p>Why?<br><br>Tell me</p></blockquote><p>So</p>', text: '> Why?\n>\n> Tell me\n\nSo' });
  });

  it('a note goes on in its line, and a name over some words is in bold', () => {
    expect(clean([p('The tax', el('sup', '[1]'), '.'), el('dl', '[1] ', el('div', p('Before the ', el('em', 'cart'), '.'), p('Always.'))), el('dl', '[2] ', el('ul', li(undefined, 'a'))), el('dl', p('No number'))])).toEqual({
      html: '<p>The tax<sup>[1]</sup>.</p><p>[1] Before the <em>cart</em>.</p><p>Always.</p><p>[2] </p><ul><li>a</li></ul><p>No number</p>'.replace('[2] <', '[2]<'),
      text: 'The tax[1].\n\n[1] Before the cart.\n\nAlways.\n\n[2]\n\n- a\n\nNo number'
    });
  });

  it('code has no break at its end, and thousands of them in it take no time', () => {
    const code = `a${'\n'.repeat(30_000)}b`;
    expect(clean([el('pre', `${code}\n\n`)])!.text).toBe(code);
    expect(took(() => clean([el('pre', code)]), 100)).toBeLessThan(100);
  });

  it('nothing in it is markup of its own', () => {
    expect(clean([p('<img src=x onerror=alert(1)>'), el('pre', '</code></pre><script>'), el('script', 'x'), el('marquee', 'moves')])!.html)
      .toBe('<p>&lt;img src=x onerror=alert(1)&gt;</p><pre><code>&lt;/code&gt;&lt;/pre&gt;&lt;script&gt;</code></pre><p>x</p><p>moves</p>');
  });
});
