import { describe, expect, it } from 'vitest';
import { commandOf, MOST_TEXT, prepared, sameText } from './text';

describe('prepared: what goes in Claude Code\'s box for what was written', () => {
  it('ends with one space, whatever blanks were at the end: a final backslash adds no line, a list of suggestions closes', () => {
    expect(prepared('va bene :+1', 'words')).toBe('va bene :+1 ');
    expect(prepared('ends with \\', 'words')).toBe('ends with \\ ');
    expect(prepared('Hello  \n\n\t ', 'words')).toBe('Hello ');
    expect(prepared('/effort high\n', 'command')).toBe('/effort high ');
    expect(prepared('ls -la  ', 'shell')).toBe('ls -la ');
  });
  it('makes one line break of every kind Claude Code takes for one', () => {
    expect(prepared('a\r\nb\rc\nd\u0085e\u2028f\u2029g\u000bh\u000ci', 'words')).toBe('a\nb\nc\nd\ne\nf\ng\nh\ni ');
  });
  it('leaves out control characters, never a tab or a line break', () => {
    expect(prepared('a\u0007b\u001b[31mc\u007fd\u0000e\u009bf\tg\nh', 'words')).toBe('ab[31mcdef\tg\nh ');
  });
  it('keeps every other character as it was written, accents and emoji whole', () => {
    for (const s of ['perché', 'e\u0300', '👨‍👩‍👧 🇮🇹 👍🏽', '\u00a0stays inside\u00a0 it', 'می‌خواهم', '  two blanks first', '\ue000', 'x\u200by']) expect(prepared(s, 'words')).toBe(`${s} `);
  });
  it('half a character, which no text can hold, becomes the sign for one that is not known', () => {
    expect(prepared('a\ud800b', 'words')).toBe('a\ufffdb ');
  });
  it('words that begin with a slash or an exclamation mark stay words: a space before them', () => {
    expect(prepared('/usr/bin/env fails', 'words')).toBe(' /usr/bin/env fails ');
    expect(prepared('!important', 'words')).toBe(' !important ');
    expect(prepared('\n/clear is what I typed', 'words')).toBe('\n/clear is what I typed ');
    expect(prepared('see /usr', 'words')).toBe('see /usr ');
  });
  it('a command goes as it was written, without the blanks before it', () => {
    expect(prepared('  /effort high', 'command')).toBe('/effort high ');
    expect(prepared('/review the last\ntwo commits', 'command')).toBe('/review the last\ntwo commits ');
  });
  it('a shell command goes without the exclamation mark that said it was one', () => {
    expect(prepared('npm test\necho done', 'shell')).toBe('npm test\necho done ');
    expect(prepared('\n\t npm test', 'shell')).toBe('npm test ');
  });
  it('nothing to send is nothing', () => {
    for (const as of ['words', 'command', 'shell'] as const) for (const s of ['', '  \n\t', '\u0007', '\u00a0']) expect(prepared(s, as)).toBe('');
  });
  it('made ready twice is made ready once', () => {
    for (const s of ['/usr/bin', '!x', 'a\r\nb  ', 'plain', '']) expect(prepared(prepared(s, 'words'), 'words')).toBe(prepared(s, 'words'));
  });
  it('takes 3,000 lines whole, and says how long is too long', () => {
    const long = Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n');
    expect(prepared(long, 'words')).toBe(`${long} `);
    // Every character of it may take two in the bridge's messages, and one of those is a million long at most.
    expect(JSON.stringify({ t: 'did', n: 1_000_000, ok: true, text: '\\'.repeat(MOST_TEXT) }).length).toBeLessThan(900_000);
    expect(MOST_TEXT).toBeGreaterThanOrEqual(400_000);
  });
});

describe('sameText: what the box says it holds is what was written', () => {
  // Written, and what the real box of Claude Code 2.1.358 made of it.
  const BOX: [string, string, string][] = [
    ['soft hyphen', 'a\u00adb', 'ab'], ['zero width space', 'a\u200bb', 'ab'], ['zero width non-joiner between letters that take none', 'a\u200cb', 'ab'],
    ['zero width joiner between letters that take none', 'a\u200db', 'ab'], ['left to right mark', 'a\u200eb', 'ab'], ['right to left mark', 'a\u200fb', 'ab'],
    ['embedding', 'a\u202ab', 'ab'], ['override', 'a\u202eb', 'ab'], ['word joiner', 'a\u2060b', 'ab'], ['isolates', 'a\u2066b\u2069', 'ab'], ['byte order mark', 'a\ufeffb', 'ab'],
    ['variation selector', 'a\ufe0fb', 'ab'], ['tag letter', 'a\u{e0041}b', 'ab'], ['line separator', 'a\u2028b', 'a\nb'], ['paragraph separator', 'a\u2029b', 'a\nb'],
    ['next line', 'a\u0085b', 'a\nb'], ['delete', 'a\u007fb', 'ab'], ['bell', 'a\u0007b', 'ab'], ['escape', 'a\u001b[31mb', 'a[31mb'], ['carriage return', 'a\rb', 'a\nb'],
    ['vertical tab', 'a\u000bb', 'a\nb'], ['form feed', 'a\u000cb', 'a\nb'], ['half a character', 'a\ud800b', 'a\ufffdb'], ['grapheme joiner', 'a\u034fb', 'ab'], ['arabic mark', 'a\u061cb', 'ab'],
    ['mongolian separator', 'a\u180eb', 'ab'], ['hangul filler', 'a\u3164b', 'ab'], ['interlinear mark', 'a\ufff9b', 'ab'], ['musical mark', 'a\u{1d173}b', 'ab'],
    ['tab', 'a\tb', 'a\tb'], ['no-break space', 'a\u00a0b', 'a\u00a0b'], ['a family', '👨‍👩‍👧', '👨‍👩‍👧'], ['persian', 'می‌خواهم', 'می‌خواهم'], ['an accent of its own', 'e\u0300', 'e\u0300'], ['private use', 'a\ue000b', 'a\ue000b']
  ];
  it.each(BOX)('%s', (_name, written, box) => {
    expect(sameText(prepared(written, 'words'), box)).toBe(true);
    expect(sameText(prepared(written, 'words'), `${box} `)).toBe(true);
  });
  it('a letter more, a letter less, another case, a line less: not the same', () => {
    for (const [a, b] of [['Hello', 'Hello!'], ['Hello', 'Hell'], ['Hello', 'hello'], ['a\nb', 'a b'], ['a\n\nb', 'a\nb'], ['a  b', 'a b'], ['', 'x'], ['[Pasted text #1 +3 lines]', 'a\nb\nc\nd']]) expect(sameText(a!, b!)).toBe(false);
  });
  it('blanks before the words count (a slash there is a command), those after them don\'t', () => {
    expect(sameText(' /clear ', '/clear ')).toBe(false);
    expect(sameText('x ', 'x\n ')).toBe(true);
  });
});

describe('commandOf: a text that begins with a slash', () => {
  it('the name and its words', () => {
    expect(commandOf('/effort high')).toEqual({ name: 'effort', args: 'high' });
    expect(commandOf('  /clear\n')).toEqual({ name: 'clear', args: '' });
    expect(commandOf('/do:tidy src\nand tests')).toEqual({ name: 'do:tidy', args: 'src\nand tests' });
    expect(commandOf('/mcp__tracker__list open')).toEqual({ name: 'mcp__tracker__list', args: 'open' });
    expect(commandOf('/')).toEqual({ name: '', args: '' });
  });
  it('a path, words, a slash with a blank after it: no command', () => {
    for (const s of ['/usr/bin/env fails', '/etc/hosts', 'see /clear', '', 'x', '// a comment', '/ alone']) expect(commandOf(s)).toBeNull();
  });
});
