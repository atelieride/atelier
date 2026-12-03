import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { screenView, type ScreenView } from '../remote/prompt';
import { WaitBook } from '../remote/rows';
import { AnswerBook } from './answers';
import type { ConversationHost } from './host';
import { ANSWER_FIRST, TYPED } from './host';
import { ESC, typeStop, type TypingContext } from './typing';

const SCREENS = join(__dirname, '../../../tests/fixtures/claude-2.1.332/screens');
const fixture = (name: string) => screenView(readFileSync(join(SCREENS, `${name}.ans`), 'utf8'), { cols: 120, rows: 40 });

function context(view: ScreenView) {
  const term: TerminalInfo = {
    id: 't', projectRoot: '/work/app', cwd: '/work/app', title: 't', name: null, color: '#fff', foreground: 'claude', createdAt: 1,
    session: { sessionId: 's', state: 'running', title: null, activity: null, contextPct: null, unread: false, updatedAt: 1 } as never
  };
  const host: ConversationHost = {
    terminal: () => term, listed: () => true, claude: () => true,
    asks: new WaitBook(), answers: new AnswerBook(), statusChanged: () => {}, log: () => {}
  };
  const keys: string[] = [];
  const c: TypingContext = {
    host, alive: () => true,
    terms: { screenView: async () => view, answerKey: (_id, key) => { keys.push(key); }, lastWindowInput: () => 0 },
    timing: { chatMs: 0, keyMs: 0, enterMs: 0, enterCapMs: 0, imageCapMs: 0, typingCapMs: 0 }
  };
  return { c, keys, term };
}

describe('typeStop', () => {
  test('types Esc while Claude works', async () => {
    const { c, keys } = context(await fixture('working'));
    expect(await typeStop(c, 't', (key) => c.terms.answerKey('t', key))).toBeNull();
    expect(keys).toEqual([ESC]);
  });

  test('refuses text typed in the prompt by default, even while the hooks say Claude works', async () => {
    const { c, keys } = context(await fixture('working-typed'));
    expect(await typeStop(c, 't', (key) => c.terms.answerKey('t', key))).toEqual(TYPED);
    expect(keys).toEqual([]);
  });

  test('with `typed`, types Esc over the sender\'s text in the prompt while the hooks say Claude works: Esc interrupts and keeps it', async () => {
    const { c, keys } = context(await fixture('working-typed'));
    expect(await typeStop(c, 't', (key) => c.terms.answerKey('t', key), { typed: true })).toBeNull();
    expect(keys).toEqual([ESC]);
  });

  test('with `typed`, still refuses text in the prompt when the hooks say Claude is not working', async () => {
    const { c, keys, term } = context(await fixture('working-typed'));
    term.session!.state = 'idle';
    expect(await typeStop(c, 't', (key) => c.terms.answerKey('t', key), { typed: true })).toEqual(TYPED);
    expect(keys).toEqual([]);
  });

  test('refuses, with no key typed, while a dialog is on screen', async () => {
    const { c, keys } = context(await fixture('bash'));
    expect(await typeStop(c, 't', (key) => c.terms.answerKey('t', key))).toEqual(ANSWER_FIRST);
    expect(keys).toEqual([]);
  });
});
