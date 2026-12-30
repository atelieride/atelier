import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { add, onScreen, send, type Field } from './adding';
import { drafts, EMPTY } from './draft';
import { marked } from '../../../tests/support/pasted';
import { whole } from './pastes';
import { sending } from './sending';

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const now = () => drafts.get('t');
beforeEach(() => { drafts.set('t', { ...EMPTY }); });
afterEach(() => { vi.restoreAllMocks(); });

describe('what Atelier writes into a session, in the chat’s field', () => {
  test('after what is there, with nothing of it that isn’t text', () => {
    add('t', '@src/a.ts#L3-4 ', 'line');
    add('t', 'GET /\x1b[31mhealth\x1b[0m 500\nnext', 'line');
    expect(now().text).toBe('@src/a.ts#L3-4 GET /health 500next');
    drafts.set('t', EMPTY);
    add('t', 'Fix this:\r\n\tone\rtwo 🙂\x07\x1b[201~ ', 'text');
    expect(now()).toEqual({ ...EMPTY, text: 'Fix this:\n\tone\ntwo 🙂 ' });
    drafts.set('t', EMPTY);
    add('t', 'Review comments:\n@a.ts#L3 rename this\n\n', 'review');
    add('t', '', 'text');
    expect(now().text).toBe('Review comments:\n@a.ts#L3 rename this');
    drafts.set('t', EMPTY);
    for (const words of ['one two ', 'three\n', 'four']) add('t', words, 'dictated');
    expect(now().text).toBe('one two three\nfour');
  });

  test('one line is a word of its own among others', () => {
    const after = (text: string, line = '@src/a.ts ', shell = false) => { drafts.set('t', { ...EMPTY, text, shell }); add('t', line, 'line'); return now().text; };
    expect([after('Look at'), after('Look at '), after('Look at\n'), after(''), after('Why', 'GET /health 500')]).toEqual(['Look at @src/a.ts ', 'Look at @src/a.ts ', 'Look at\n@src/a.ts ', '@src/a.ts ', 'Why GET /health 500']);
    // In a line for the shell it may be a part of one.
    expect(after('ls --in=', '/p/a.ts ', true)).toBe('ls --in=/p/a.ts ');
    drafts.set('t', { ...EMPTY, text: 'Look at' });
    add('t', '. Then', 'text');
    add('t', 'n', 'dictated');
    expect(now().text).toBe('Look at. Thenn');
  });

  test('a long one stands folded; what was dictated is there to be read', () => {
    add('t', lines(42), 'review');
    add('t', ' and ', 'text');
    add('t', lines(50), 'text');
    // The person's own words, and what they brought from elsewhere.
    expect([now().text, marked(whole(now().text, now().pastes))]).toEqual(['[Pasted text #1 +42 lines] and [Pasted text #2 +50 lines]', `${lines(42)} and «${lines(50)}»`]);
    for (const [as, told] of [['text', `«${lines(5)}»`], ['review', lines(5)], ['dictated', lines(5)]] as const) {
      drafts.set('t', EMPTY);
      add('t', lines(5), as);
      expect([now().text, marked(whole(now().text, now().pastes))]).toEqual([lines(5), told]);
    }
    drafts.set('t', EMPTY);
    add('t', lines(42), 'dictated');
    expect(now()).toEqual({ ...EMPTY, text: lines(42) });
  });

  test('it never becomes a line for the shell, but for what is one line', () => {
    drafts.set('t', { ...EMPTY, shell: true });
    add('t', 'Fix the tests', 'text');
    expect(now()).toEqual({ ...EMPTY, text: 'Fix the tests' });
    drafts.set('t', { ...EMPTY, text: 'cat ', shell: true });
    add('t', '@src/a.ts ', 'line');
    expect(now()).toEqual({ ...EMPTY, text: 'cat @src/a.ts ', shell: true });
    add('t', lines(42), 'review');
    expect([now().shell, now().text, whole(now().text, now().pastes).text]).toEqual([false, '!cat @src/a.ts \n[Pasted text #1 +42 lines]', `!cat @src/a.ts \n${lines(42)}`]);
  });

  test('a field on screen puts it where its caret is, and sends it itself', () => {
    const put: string[] = [], field: Field = { insert: (text, apart) => { put.push(`${apart ? 'apart: ' : ''}${text}`, String(drafts.get('t').pastes.length)); }, send: vi.fn() };
    const other = vi.spyOn(sending, 'send').mockResolvedValue();
    const gone = onScreen('t', field);
    add('t', 'Fix it', 'text');
    // What it stands for is known before it is there.
    add('t', lines(42), 'text');
    add('t', '@src/a.ts ', 'line');
    send('t');
    expect([put, now().text, vi.mocked(field.send).mock.calls.length, other.mock.calls.length]).toEqual([['Fix it', '0', '[Pasted text #1 +42 lines]', '1', 'apart: @src/a.ts ', '1'], '', 1, 0]);
    // In a shell line it is no more words of that line: the field begins again with both.
    drafts.set('t', { ...EMPTY, text: 'npm test', shell: true });
    add('t', 'and why', 'review');
    expect([put.length, now()]).toEqual([6, { ...EMPTY, text: '!npm test\nand why' }]);
    gone();
    send('t');
    expect(other.mock.calls).toEqual([['t']]);
  });

  test('a field that takes another’s place isn’t forgotten when that one goes', () => {
    const field = (): Field => ({ insert: vi.fn(), send: vi.fn() }), [one, two] = [field(), field()];
    const first = onScreen('t', one), second = onScreen('t', two);
    first();
    add('t', 'Here', 'text');
    expect([vi.mocked(one.insert).mock.calls.length, vi.mocked(two.insert).mock.calls]).toEqual([0, [['Here', false]]]);
    second();
  });
});
