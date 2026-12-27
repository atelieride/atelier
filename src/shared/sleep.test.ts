import { expect, test } from 'vitest';
import type { SessionInfo } from './session';
import { asleepSession, canSleepUnasked, keptWhileWaking, sleepRefusal, splitEnter, typedText, unsentDraft, wakingInput, type SleepFacts } from './sleep';

const SID = '11111111-2222-4333-8444-555555555555';
const session = (o: Partial<SessionInfo> = {}): SessionInfo => ({ sessionId: SID, state: 'idle', title: null, activity: null, contextPct: 40, unread: false, updatedAt: 1, lastMessageAt: 1000, ...o });
const facts = (o: Partial<SleepFacts> = {}): SleepFacts => ({ draft: false, scheduled: false, ...o });

test('a session with nothing going on can sleep: idle, finished, or stopped by an error', () => {
  expect(sleepRefusal(session(), facts())).toBe(null);
  expect(sleepRefusal(session({ state: 'done', unread: true }), facts())).toBe(null);
  expect(sleepRefusal(session({ state: 'error', errorReason: 'overloaded' }), facts())).toBe(null);
  // The idle notice: the turn is over, nothing is asked.
  expect(sleepRefusal(session({ state: 'waiting', waitingFor: 'input' }), facts())).toBe(null);
});

test('whatever would be lost keeps it awake, and is said', () => {
  expect(sleepRefusal(null, facts())).toBe('not-claude');
  expect(sleepRefusal(session({ state: 'running' }), facts())).toBe('working');
  expect(sleepRefusal(session({ compacting: true }), facts())).toBe('working');
  expect(sleepRefusal(session({ state: 'waiting', waitingFor: 'permission' }), facts())).toBe('waiting');
  expect(sleepRefusal(session({ state: 'waiting', waitingFor: 'question' }), facts())).toBe('waiting');
  expect(sleepRefusal(session({ state: 'error', errorReason: 'rate_limit', limitPause: { since: 1, resetsAt: 2 } }), facts())).toBe('limit');
  expect(sleepRefusal(session({ subagents: 1 }), facts())).toBe('background');
  expect(sleepRefusal(session({ background: { items: [{ id: 'a', kind: 'shell', label: 'npm run dev', since: 1 } as never], crons: [] } }), facts())).toBe('background');
  expect(sleepRefusal(session({ background: { items: [], crons: [{ id: 'c' } as never] } }), facts())).toBe('loop');
  expect(sleepRefusal(session({ remote: 'session_1' }), facts())).toBe('remote');
  expect(sleepRefusal(session(), facts({ scheduled: true }))).toBe('scheduled');
  expect(sleepRefusal(session(), facts({ draft: true }))).toBe('draft');
});

test('no message yet, or an id Claude can’t resume: nothing to come back to', () => {
  expect(sleepRefusal(session({ lastMessageAt: null }), facts())).toBe('empty');
  expect(sleepRefusal(session({ lastMessageAt: undefined }), facts())).toBe('empty');
  expect(sleepRefusal(session({ sessionId: 'not-a-uuid' }), facts())).toBe('empty');
});

test('by itself, only after the time chosen with nobody there: since its last message, a look at it or something typed', () => {
  const H = 3_600_000;
  const s = session({ lastMessageAt: 0 });
  expect(canSleepUnasked(s, { lastSeenAt: 0, shown: false, now: 24 * H - 1 }, 24)).toBe(false);
  expect(canSleepUnasked(s, { lastSeenAt: 0, shown: false, now: 24 * H }, 24)).toBe(true);
  expect(canSleepUnasked(s, { lastSeenAt: 2 * H, shown: false, now: 24 * H }, 24)).toBe(false);
  // On screen it stays awake, however long.
  expect(canSleepUnasked(s, { lastSeenAt: 0, shown: true, now: 99 * H }, 24)).toBe(false);
  // Off.
  expect(canSleepUnasked(s, { lastSeenAt: 0, shown: false, now: 99 * H }, 0)).toBe(false);
});

test('a session found by a new atelierd is asleep where it was; one cut at work says so', () => {
  const at = { sessionId: SID, title: 'Fix the login', lastMessageAt: 500, state: 'done' as const };
  expect(asleepSession(at, 900)).toMatchObject({ session: { sessionId: SID, state: 'done', title: 'Fix the login', unread: false, lastMessageAt: 500 }, cut: false });
  expect(asleepSession({ ...at, state: 'running' }, 900)).toMatchObject({ session: { state: 'idle' }, cut: true });
  expect(asleepSession({ ...at, state: 'waiting' }, 900)).toMatchObject({ session: { state: 'idle' }, cut: true });
  expect(asleepSession({ ...at, state: null, lastMessageAt: undefined }, 900)).toMatchObject({ session: { state: 'idle', lastMessageAt: null }, cut: false });
});

test('what is typed at a sleeping session: text wakes it and goes in, a lone Enter only wakes it, nothing else does', () => {
  // A paste arrives in pieces, its brackets on their own.
  for (const text of ['a', '/compact', 'fix it\r', '\x1b[200~two\nlines\x1b[201~', '\x1b[200~', 'è']) expect(wakingInput(text), JSON.stringify(text)).toBe('text');
  for (const enter of ['\r', '\n', '\x1b\r']) expect(wakingInput(enter), JSON.stringify(enter)).toBe('wake');
  // Ctrl+C, Esc, Backspace, arrows, a mouse click, a focus report, a cursor position answer.
  for (const other of ['', '\x03', '\x1b', '\x7f', '\x1b[A', '\x1b[<0;10;5M', '\x1b[I', '\x1b[12;4R']) expect(wakingInput(other), JSON.stringify(other)).toBe('none');
});

test('while it wakes, typing is kept whole: a paste with both its brackets, an Enter only after something typed', () => {
  for (const kept of ['a', '\x1b[200~', 'two\rlines', '\x1b[201~', '\x7f', '\x1b\r']) expect(keptWhileWaking(kept, true), JSON.stringify(kept)).toBe(true);
  expect(keptWhileWaking('\r', true)).toBe(true);
  expect(keptWhileWaking('\r', false)).toBe(false);
  for (const other of ['\x1b[A', '\x1b[<0;10;5M', '\x1b[I', '\x1b[12;4R']) expect(keptWhileWaking(other, true), JSON.stringify(other)).toBe(false);
});

test('what was typed as the text it left: pastes without their brackets, corrections made, keys that type nothing gone', () => {
  expect(typedText(['g', 'o', 'p', '\x7f', ' on'])).toBe('go on');
  expect(typedText(['\x1b[200~', 'one\rtwo', '\x1b[201~', '\x1b\r', 'three'])).toBe('one\ntwo\nthree');
  expect(typedText(['old', '\x15', 'new\x1b[A', '\x03'])).toBe('new');
  expect(typedText([])).toBe('');
});

test('what stays for the next wake waits for its Enter: the last goes, one in between starts a line', () => {
  expect(unsentDraft(['go on', '\r'])).toEqual(['go on']);
  expect(unsentDraft(['one', '\r', 'two', '\r', '\r'])).toEqual(['one', '\x1b\r', 'two']);
  expect(unsentDraft(['\r'])).toEqual([]);
});

test('an Enter sent with its text is told apart from it; inside a paste it is a line of it', () => {
  expect(splitEnter([], 'go on\r')).toEqual(['go on', '\r']);
  expect(splitEnter([], '\r')).toEqual(['\r']);
  expect(splitEnter([], 'a\x1b\r')).toEqual(['a\x1b\r']);
  expect(splitEnter(['\x1b[200~', 'one'], 'two\r')).toEqual(['two\r']);
  expect(splitEnter(['\x1b[200~', 'one', '\x1b[201~'], '!\r')).toEqual(['!', '\r']);
  expect(splitEnter([], '\x1b[200~one\x1b[201~\r')).toEqual(['\x1b[200~one\x1b[201~', '\r']);
});
