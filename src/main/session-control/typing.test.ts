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
  return { c, keys, term, host };
}

/** The session waits for a permission that an answer of ours took: `goesOn` when it let the turn go on (a Yes). */
function answeredWait(x: ReturnType<typeof context>, goesOn: boolean) {
  Object.assign(x.term.session!, { state: 'waiting', waitingFor: 'permission', activity: 'waiting: Bash npm test', updatedAt: 2 });
  const ask = x.host.asks.keyOf(x.term)!;
  x.host.answers.begin('t', { ask, page: 'p' });
  x.host.answers.end('t', { ask, page: 'p' }, true, goesOn);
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

  test('not right after a key of a window, whose own Esc it may be: how long after is the caller’s to say', async () => {
    const x = context(await fixture('working')), stop = (o = {}) => typeStop(x.c, 't', (key) => x.c.terms.answerKey('t', key), o);
    x.c.terms.lastWindowInput = () => Date.now() - 400;
    expect([await stop(), await stop({ quietMs: 5000 }), x.keys]).toEqual([TYPED, TYPED, []]);
    expect([await stop({ quietMs: 300 }), x.keys]).toEqual([null, [ESC]]);
  });

  test('refuses, with no key typed, while a dialog is on screen', async () => {
    const { c, keys } = context(await fixture('bash'));
    expect(await typeStop(c, 't', (key) => c.terms.answerKey('t', key))).toEqual(ANSWER_FIRST);
    expect(keys).toEqual([]);
  });

  test('with `typed`, types Esc while a Yes of ours lets Claude run the tool (the hooks still wait under that request)', async () => {
    const x = context(await fixture('working-typed'));
    answeredWait(x, true);
    expect(await typeStop(x.c, 't', (key) => x.c.terms.answerKey('t', key), { typed: true })).toBeNull();
    expect(x.keys).toEqual([ESC]);
  });

  test('with `typed`, refuses after a plain No of ours: Claude stopped at its prompt, where Esc would reach the text', async () => {
    const x = context(await fixture('working-typed'));
    answeredWait(x, false);
    expect(await typeStop(x.c, 't', (key) => x.c.terms.answerKey('t', key), { typed: true })).toEqual(TYPED);
    expect(x.keys).toEqual([]);
  });
});

