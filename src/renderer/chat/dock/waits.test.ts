import { describe, expect, test } from 'vitest';
import { NOT_SENT, type Pending } from '@shared/chat/pending';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { NOT_LIVE, type LiveState } from '@shared/chat/live';
import { EMPTY } from '../draft';
import { noticeWords, placeholder, waitWords } from './waits';

const p = (o: Partial<Pending> = {}): Pending => ({ key: 'k', text: 'Then the tests', as: 'words', images: [], is: 'step', ...o });

describe('what a message waits for', () => {
  const words = (o: Partial<Pending>, stopped = false) => waitWords(p(o), stopped);

  test('Claude’s next step, or its end for what isn’t words', () => {
    expect([words({}), words({ as: 'command' }), words({ as: 'shell' }), words({ text: null, as: 'command' }), words({ is: 'working', as: 'command' })])
      .toEqual(['goes in at the next step', ...Array(4).fill('goes in when Claude is done')]);
  });

  test('the person’s answer, a menu, a scheduled prompt, somebody’s typing, its session', () => {
    expect((['answer', 'menu', 'schedule', 'busy', 'going', 'waking', 'over'] as const).map((is) => words({ is })))
      .toEqual(['goes after your answer', 'goes once Claude Code’s menu is closed', 'goes after the scheduled prompt', 'goes in a moment', 'goes in a moment', ...Array(2).fill('goes as soon as Claude is there')]);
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
  const words = (n: Omit<Parameters<typeof noticeWords>[0], 'of'>, mode: string | null = null, goesOn = true, asks = true) => noticeWords({ ...n, of: { ...EMPTY, text: '/comp the cart' } }, mode, goesOn, asks)!;

  test('a message, a stop, one taken back: what, and why', () => {
    expect(words({ act: 'send', why: 'changed' })).toEqual({ words: 'Not sent: the terminal didn’t take it as it is written', act: null });
    expect(words({ act: 'send', why: 'long' }).words).toBe('Not sent: a message has 400,000 characters at most');
    expect(words({ act: 'send', why: 'lost' }).words).toBe('Not sent: try again');
    expect(words({ act: 'send', why: 'mended' })).toEqual({ words: 'Not sent: it changed before it could go', act: null });
    expect(words({ act: 'send', why: 'unsure' }).words).toMatch(/^It may have been sent/);
    expect(words({ act: 'stop', why: 'menu' })).toEqual({ words: 'Claude goes on: Claude Code has a menu open', act: 'terminal' });
    expect(words({ act: 'stop', why: 'stays' })).toEqual({ words: 'What was in line is typed in the terminal now: it can only be sent there', act: 'terminal' });
    expect(words({ act: 'back', why: 'went' }).words).toBe('Not taken back: it has gone in');
    expect(words({ act: 'back', why: 'image' })).toEqual({ words: 'Not taken back: one in line has a picture that only the terminal can send', act: 'terminal' });
  });

  test('of a stop, that Claude goes on: not once it has come to its end', () => {
    expect([words({ act: 'stop', why: 'lost' }, null, false), words({ act: 'stop', why: 'menu' }, null, false)]).toEqual([null, null]);
    // What it left in the terminal is there all the same.
    expect(words({ act: 'stop', why: 'stays' }, null, false).words).toMatch(/^What was in line/);
    expect(words({ act: 'send', why: 'lost' }, null, false).words).toBe('Not sent: try again');
  });

  test('a command that isn’t one is named, and can go as a message', () => {
    expect(words({ act: 'send', why: 'unknown' })).toEqual({ words: 'There is no command /comp', act: 'words' });
  });

  test('a command given from around the field is named: what the field holds isn’t it', () => {
    expect(words({ act: 'send', why: 'menu', command: '/model' })).toEqual({ words: '/model didn’t go in: Claude Code has a menu open', act: 'terminal' });
    expect(words({ act: 'send', why: 'lost', command: '/login' })).toEqual({ words: '/login didn’t go in: try again', act: null });
    expect(words({ act: 'send', why: 'unknown', command: '/login' })).toEqual({ words: 'There is no command /login', act: null });
    // By its name alone: what comes with it was never read here.
    expect(words({ act: 'send', why: 'menu', command: '/remote-control Fix the tests' }).words).toBe('/remote-control didn’t go in: Claude Code has a menu open');
    expect(words({ act: 'send', why: 'unknown', command: '/remote-control Fix the tests' }).words).toBe('There is no command /remote-control');
  });

  test('one that takes no pictures is named, and can go without them', () => {
    expect(words({ act: 'send', why: 'pictures' })).toEqual({ words: '/comp takes no pictures', act: 'alone' });
    expect(noticeWords({ act: 'send', why: 'pictures', of: { ...EMPTY, text: 'npm test', shell: true } }, null, true, false)).toEqual({ words: 'A shell line takes no pictures', act: 'alone' });
    expect(words({ act: 'send', why: 'many' })).toEqual({ words: 'Not sent: a message has 20 pictures at most', act: null });
  });

  test('a mode that isn’t the one chosen: what to do about it, or that there is none such', () => {
    expect(words({ act: 'mode', why: 'request', to: 'plan' })).toEqual({ words: 'Answer Claude’s request first', act: 'terminal' });
    // Answered, the mode is still not the one chosen.
    expect(words({ act: 'mode', why: 'request', to: 'plan' }, 'default', true, false)).toEqual({ words: 'Mode not changed: Claude asked something first', act: null });
    expect(words({ act: 'send', why: 'request' })).toEqual({ words: 'Not sent: Claude asked something first', act: 'terminal' });
    expect(words({ act: 'mode', why: 'not-offered', to: 'auto' })).toEqual({ words: 'This session has no Auto mode', act: null });
    expect(words({ act: 'mode', why: 'silent', to: 'auto' })).toEqual({ words: 'Mode not changed: Claude Code didn’t answer', act: 'terminal' });
    expect(words({ act: 'mode', why: 'code', to: 'plan' })).toEqual({ words: 'Mode not changed: in Code Mode it changes only while Claude is at rest', act: null });
    expect(words({ act: 'mode', why: 'lost', to: 'auto' })).toEqual({ words: 'Mode not changed: try again', act: null });
    // The next one, whichever that is.
    expect(words({ act: 'mode', why: 'request' }, 'plan')).toEqual({ words: 'Answer Claude’s request first', act: 'terminal' });
    expect(words({ act: 'mode', why: 'menu' }, 'plan')).toEqual({ words: 'Mode not changed: Claude Code has a menu open', act: 'terminal' });
  });

  test('a mode left on the way to it is said by its name; once the chosen one is there after all, nothing is', () => {
    const its = { act: 'mode', why: 'silent', from: 'default', to: 'plan' } as const;
    expect(words(its, 'default').words).toBe('Mode not changed: Claude Code didn’t answer');
    expect(words(its, 'acceptEdits')).toEqual({ words: 'The mode is Accept edits, not Plan: Claude Code didn’t answer', act: 'terminal' });
    expect(words({ ...its, why: 'request' }, 'acceptEdits')).toEqual({ words: 'The mode is Accept edits, not Plan: Claude asked something first', act: 'terminal' });
    expect(words({ ...its, why: 'gone' }, 'bypassPermissions')).toEqual({ words: 'The mode is Bypass, not Plan: its session isn’t there any more', act: null });
    expect(words(its, 'plan')).toBeNull();
    // Where either isn't known there is nothing to compare.
    expect([words({ ...its, from: null }, 'acceptEdits').words, words(its).words]).toEqual(Array(2).fill('Mode not changed: Claude Code didn’t answer'));
  });

  test('a plan went on in another mode than the one it was approved into', () => {
    const its = { act: 'mode', why: 'other', to: 'auto' } as const;
    expect(words(its, 'default')).toEqual({ words: 'The mode is Ask first, not Auto: Claude Code went on in that one', act: null });
    expect(words(its, 'plan').words).toBe('The mode is Plan, not Auto: Claude Code went on in that one');
    // It got there a little later; or nobody tells of it any more.
    expect([words(its, 'auto'), words(its)]).toEqual([null, null]);
  });

  test('every reason there is has its words, and those for the terminal lead there', () => {
    for (const why of NOT_SENT) for (const act of ['send', 'stop', 'back', 'mode'] as const) expect(words({ act, why }).words).not.toMatch(/undefined|: $/);
    expect(NOT_SENT.filter((why) => words({ act: 'send', why }).act === 'terminal')).toEqual(['request', 'menu', 'silent', 'draft', 'unlisted', 'typed', 'unsure']);
  });
});

describe('what the empty field says', () => {
  const session = (o: Partial<SessionInfo> = {}) => ({ sessionId: 's', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, ...o }) as SessionInfo;
  const on: LiveState = { ...NOT_LIVE, bridge: 'on' };
  const says = (s: Partial<SessionInfo>, o: { live?: LiveState; asleep?: Partial<NonNullable<TerminalInfo['asleep']>>; asked?: boolean } = {}) =>
    placeholder({ session: session(s), ...(o.asleep ? { asleep: { since: 1, ...o.asleep } } : {}) }, o.live ?? on, { asked: o.asked });

  test('what can be written, and when it goes', () => {
    expect([says({}), says({ state: 'running' }), says({ state: 'running' }, { live: NOT_LIVE }), says({ state: 'waiting', waitingFor: 'permission' }), says({}, { asleep: {} }), says({}, { asleep: { failed: true } }), says({}, { asleep: { waking: true } })]).toEqual([
      'Ask for a change, / for commands, @ for files',
      'Write now, it goes in at the next step',
      'Write now, it goes when Claude is done',
      'Write now, it goes after your answer',
      'Write to wake it up',
      'Write to wake it up',
      'Write now, it goes as soon as Claude is there'
    ]);
    expect(says({ state: 'running', compacting: true } as Partial<SessionInfo>)).toBe('Write now, it goes when Claude is done');
    // Something is asked: its card is there before the session's hooks tell, and after they told of something else.
    expect(says({ state: 'running' }, { asked: true })).toBe('Write now, it goes after your answer');
  });

  test('of a session that is over, or is being started again', () => {
    const over = { sessionId: 's', title: 'Fix', cwd: '/p' }, left = { session: null, over };
    expect([placeholder(left, NOT_LIVE), placeholder(left, NOT_LIVE, { comes: true }), placeholder({ session: session({ state: 'idle' }) }, on, { comes: true })])
      .toEqual(['Write to resume it', ...Array(2).fill('Write now, it goes as soon as Claude is there')]);
  });
});
