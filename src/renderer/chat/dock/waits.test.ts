import { describe, expect, test } from 'vitest';
import { NOT_SENT, type Pending } from '@shared/chat/pending';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { NOT_LIVE, type LiveState } from '@shared/chat/live';
import { noticeWords, placeholder, waitWords } from './waits';

const p = (o: Partial<Pending> = {}): Pending => ({ key: 'k', text: 'Then the tests', as: 'words', images: [], is: 'step', ...o });

describe('what a message waits for', () => {
  const words = (o: Partial<Pending>, stopped = false) => waitWords(p(o), stopped);

  test('Claude’s next step, or its end for what isn’t words', () => {
    expect([words({}), words({ as: 'command' }), words({ as: 'shell' }), words({ text: null, as: 'command' }), words({ is: 'working', as: 'command' })])
      .toEqual(['goes in at the next step', ...Array(4).fill('goes in when Claude is done')]);
  });

  test('the person’s answer, a menu, a scheduled prompt, somebody’s typing, its session', () => {
    expect((['answer', 'menu', 'schedule', 'busy', 'going', 'waking'] as const).map((is) => words({ is })))
      .toEqual(['goes after your answer', 'goes once Claude Code’s menu is closed', 'goes after the scheduled prompt', 'goes in a moment', 'goes in a moment', 'goes as soon as Claude is there']);
  });

  test('the person: who stopped Claude, or not', () => {
    expect([words({ is: 'stopped' }, true), words({ is: 'stopped' })]).toEqual(['you stopped Claude', 'waits for you']);
  });

  test('one that didn’t go in says why, each in its words', () => {
    const all = NOT_SENT.map((not) => words({ is: 'stopped', not }, true));
    expect(new Set(all).size).toBe(all.length);
    for (const w of all) expect(w).toMatch(/^(not sent|may have been sent): [a-zA-Z’., -]+$/);
    expect(words({ is: 'stopped', not: 'unsure' })).toBe('may have been sent: look in the terminal first');
  });
});

describe('what didn’t come through', () => {
  test('a message, a stop, one taken back: what, and why', () => {
    expect(noticeWords({ act: 'send', why: 'changed' })).toEqual({ words: 'Not sent: Claude Code’s field didn’t take it as it is written', look: false });
    expect(noticeWords({ act: 'send', why: 'long' }).words).toBe('Not sent: a message has 400,000 characters at most');
    expect(noticeWords({ act: 'send', why: 'lost' }).words).toBe('Not sent: try again');
    expect(noticeWords({ act: 'send', why: 'unsure' }).words).toMatch(/^It may have been sent/);
    expect(noticeWords({ act: 'stop', why: 'menu' })).toEqual({ words: 'Claude goes on: Claude Code has a menu open', look: true });
    expect(noticeWords({ act: 'stop', why: 'stays' })).toEqual({ words: 'What was in line is in the terminal’s own field: only the terminal can send it', look: true });
    expect(noticeWords({ act: 'back', why: 'went' }).words).toBe('Not taken back: it has gone in');
    expect(noticeWords({ act: 'back', why: 'image' })).toEqual({ words: 'Not taken back: one in line has a picture that only the terminal can send', look: true });
  });

  test('every reason there is has its words, and those for the terminal lead there', () => {
    for (const why of NOT_SENT) for (const act of ['send', 'stop', 'back'] as const) expect(noticeWords({ act, why }).words).not.toMatch(/undefined|: $/);
    expect(NOT_SENT.filter((why) => noticeWords({ act: 'send', why }).look)).toEqual(['request', 'menu', 'silent', 'draft', 'typed', 'unsure']);
  });
});

describe('what the empty field says', () => {
  const session = (o: Partial<SessionInfo> = {}) => ({ sessionId: 's', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, ...o }) as SessionInfo;
  const on: LiveState = { ...NOT_LIVE, bridge: 'on' };
  const says = (s: Partial<SessionInfo>, o: { live?: LiveState; asleep?: boolean } = {}) =>
    placeholder({ session: session(s), ...(o.asleep ? { asleep: { since: 1 } as unknown as TerminalInfo['asleep'] } : {}) }, o.live ?? on);

  test('what can be written, and when it goes', () => {
    expect([says({}), says({ state: 'running' }), says({ state: 'running' }, { live: NOT_LIVE }), says({ state: 'waiting', waitingFor: 'permission' }), says({}, { asleep: true })]).toEqual([
      'Ask for a change, / for commands, @ for files',
      'Write now, it goes in at the next step',
      'Write now, it goes when Claude is done',
      'Write now, it goes after your answer',
      'Write to wake it up'
    ]);
    expect(says({ state: 'running', compacting: true } as Partial<SessionInfo>)).toBe('Write now, it goes when Claude is done');
  });
});
