import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatBox, T } from '../../../tests/support/chat-box';
import { draft } from './draft';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const pass = async <X,>(p: Promise<X>, ms = 3000): Promise<X> => { await vi.advanceTimersByTimeAsync(ms); return p; };

describe('what a person has in the terminal’s box', () => {
  it('is told, and stays there', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    expect(await pass(draft(c.hand, T, false))).toEqual({ text: 'My own draft', shell: false });
    c.claude.shell = true;
    c.claude.text = 'ls -la';
    expect(await pass(draft(c.hand, T, false))).toEqual({ text: 'ls -la', shell: true });
    expect([c.claude.text, c.claude.shell, c.claude.held, c.claude.got]).toEqual(['ls -la', true, false, ['hold', 'read', 'free', 'hold', 'read', 'free']]);
  });

  it('nothing is there: nor where that can’t be told', async () => {
    const c = chatBox();
    expect(await pass(draft(c.hand, T, true))).toBeNull();
    // Two blanks, or what Atelier left there itself.
    for (const text of ['  ', '\u200b', '\u200bi\u2060']) {
      c.claude.text = text;
      expect([text, await pass(draft(c.hand, T, true))]).toEqual([text, null]);
    }
    c.claude.text = 'My own draft';
    c.lock.hold(T);
    expect(await pass(draft(c.hand, T, true), 6000)).toBeNull();
    c.lock.release(T);
    c.claude.opens('permission prompt');
    expect(await pass(draft(c.hand, T, true))).toBeNull();
    expect([c.claude.text, c.claude.answered]).toEqual(['My own draft', []]);
  });

  it('taken, it isn’t there any more, nor is the shell’s mode', async () => {
    const c = chatBox();
    c.claude.shell = true;
    c.claude.text = 'ls -la';
    expect(await pass(draft(c.hand, T, true))).toEqual({ text: 'ls -la', shell: true });
    expect([c.claude.text, c.claude.shell]).toEqual(['', false]);
  });

  it('what only the terminal can send stays there', async () => {
    const c = chatBox();
    for (const text of ['Look: [Image #1]', '[Pasted text #1 +39 lines]', `Once [...Truncated text #1 +2 lines...] more`]) {
      c.claude.text = text;
      expect([text, await pass(draft(c.hand, T, true)), c.claude.text]).toEqual([text, { text: null, shell: false }, text]);
    }
  });

  it('isn’t told, nor taken, where nobody can see whether it is words or a line for the shell', async () => {
    const c = chatBox();
    c.claude.shell = true;
    c.claude.text = 'ls -la';
    c.unreadable();
    expect(await pass(draft(c.hand, T, true))).toBeNull();
    expect([c.claude.text, c.claude.shell]).toEqual(['ls -la', true]);
  });

  it('isn’t taken from under who goes on typing it', async () => {
    const c = chatBox(), screen = c.claude.screen.bind(c.claude);
    c.claude.text = 'My own draf';
    c.claude.screen = () => { const rows = screen(); c.types('t'); return rows; };
    expect(await pass(draft(c.hand, T, true))).toBeNull();
    expect([c.claude.text, await pass(draft(c.hand, T, false))]).toEqual(['My own draft', { text: 'My own draft', shell: false }]);
  });

  it('is never lost: where the box doesn’t say that it is empty, it is in both places', async () => {
    const c = chatBox();
    c.claude.text = 'My own draft';
    c.claude.instead('empty', () => ({ why: 'unanswered' }));
    expect(await pass(draft(c.hand, T, true))).toEqual({ text: 'My own draft', shell: false });
  });
});
