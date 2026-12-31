import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import { readDialog, type ScreenDialog } from '../remote/dialog';
import { screenView, type ScreenView } from '../remote/prompt';
import { WaitBook } from '../remote/rows';
import { AnswerBook } from './answers';
import type { ConversationHost } from './host';
import { ANSWER_FIRST, TYPED } from './host';
import { CHANGED, ESC, NOT_THROUGH, typeChoice, typeOption, typeStop, type TypingContext } from './typing';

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

describe('typeChoice', () => {
  test('types the option\'s digit, but not a moment after a window typed there: what is read may be what that answered', async () => {
    const view = await fixture('bash'), { page } = readDialog(view, 'permission')!;
    for (const [ago, keys] of [[60_000, ['1']], [200, []]] as const) {
      const x = context(view);
      Object.assign(x.term.session!, { state: 'waiting', waitingFor: 'permission' });
      x.c.terms.lastWindowInput = () => Date.now() - ago;
      const refused = await typeChoice(x.c, 't', { n: 1, label: 'Yes' }, x.host.asks.keyOf(x.term)!, page, (key) => x.c.terms.answerKey('t', key));
      expect([refused, x.keys]).toEqual([ago < 1000 ? { code: 'busy', message: CHANGED } : null, keys]);
    }
  });
});

describe('typeOption', () => {
  const NO = { n: 3, label: 'No', text: 'Not now' }, DOWN = '\x1b[B';
  const dialog = (change: Partial<ScreenDialog> = {}): ScreenDialog => ({
    kind: 'permission', rows: ['Bash command', 'npm test'], subject: ['Bash command'], options: [{ n: 1, label: 'Yes', amend: true }, { n: 2, label: 'Yes, always' }, { n: 3, label: 'No', amend: true }] as ScreenDialog['options'],
    focused: 1, inField: false, fieldText: null, several: false, trust: false, page: 'p', ...change
  });
  /** What each look shows after so many keys; `at` is how many looks there were since the last of them. */
  const chooser = (shows: (keys: readonly string[], at: number) => ScreenDialog | null, more: { late?: () => boolean; again?: number } = {}) => {
    const keys: string[] = [];
    let at = 0, looks = 0;
    const read = async () => { looks++; return shows(keys, at++); }, type = (key: string) => { keys.push(key); at = 0; };
    return { keys, looks: () => looks, does: (o: { n: number; label: string; text?: string } = NO) => typeOption({ read, type, late: () => false, keyMs: 0, ...more }, o, 'p') };
  };
  /** One that does as it is told: the cursor goes down, the field opens, the words are in it. */
  const asTold = (keys: readonly string[]) => dialog(keys.includes('\t') ? { focused: 3, inField: true, fieldText: keys.includes('Not now') ? 'Not now' : '' } : { focused: 1 + keys.length });
  const failed = { code: 'failed', message: NOT_THROUGH }, changed = { code: 'busy', message: CHANGED };

  test('the arrows, the field, the words and the Enter, each once the last one shows', async () => {
    const t = chooser(asTold);
    expect(await t.does()).toBeNull();
    expect(t.keys).toEqual([DOWN, DOWN, '\t', 'Not now', '\r']);
    const digit = chooser(asTold);
    expect([await digit.does({ n: 1, label: 'Yes' }), digit.keys]).toEqual([null, ['1']]);
  });

  test('nothing is typed in another page, or in one that may be over', async () => {
    for (const t of [chooser(() => null), chooser(() => dialog({ page: 'q' })), chooser(asTold, { late: () => true })]) expect([await t.does(), t.keys]).toEqual([changed, []]);
  });

  test('it stops where a key does something else', async () => {
    // The cursor stays; the page is another; nothing is there; the field has words in it, or never opens.
    const wrong: [(keys: readonly string[]) => ScreenDialog | null, string[]][] = [
      [() => dialog(), [DOWN]], [(k) => (k.length > 1 ? { ...asTold(k), page: 'q' } : asTold(k)), [DOWN, DOWN]], [(k) => (k.length > 0 ? null : asTold(k)), [DOWN]],
      [(k) => (k.includes('\t') ? dialog({ focused: 3, inField: true, fieldText: 'Left there' }) : asTold(k)), [DOWN, DOWN, '\t']],
      [(k) => (k.includes('\t') ? dialog({ focused: 3, inField: false, fieldText: '' }) : asTold(k)), [DOWN, DOWN, '\t']]
    ];
    for (const [shows, keys] of wrong) { const t = chooser(shows); expect([await t.does(), t.keys]).toEqual([failed, keys]); }
    // The Enter would send all that is in the field.
    const more = chooser((k) => (k.includes('Not now') ? dialog({ focused: 3, inField: true, fieldText: 'Not now and more' }) : asTold(k)));
    expect([await more.does(), more.keys.includes('\r')]).toEqual([failed, false]);
  });

  test('it looks once at what a key did, or as many times more as it is told, and no more', async () => {
    const slow = (keys: readonly string[], at: number) => (keys.length === 0 || at >= 3 ? asTold(keys) : asTold(keys.slice(0, -1)));
    const once = chooser(slow), often = chooser(slow, { again: 3 });
    expect([await once.does(), once.keys]).toEqual([failed, [DOWN]]);
    expect([await often.does(), often.keys]).toEqual([null, [DOWN, DOWN, '\t', 'Not now', '\r']]);
    const never = chooser(() => dialog(), { again: 3 });
    expect([await never.does(), never.keys, never.looks()]).toEqual([failed, [DOWN], 5]);
  });
});
