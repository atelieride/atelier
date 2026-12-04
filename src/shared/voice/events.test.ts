import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { ConversationParser } from '../conversation/parse';
import type { Entry } from '../conversation/types';
import type { SessionInfo } from '../session';
import { entryEvents, permissionLine, requestLead, stateEvents } from './events';

const LINES = readFileSync('tests/fixtures/claude-2.1.332/transcript.jsonl', 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
const ROOT = LINES.find((l) => typeof l.cwd === 'string')!.cwd as string;
const fixtureEntries = (): readonly Entry[] => {
  const p = new ConversationParser({ projectRoot: ROOT, home: '/home/uuuuuuuu' });
  for (const l of LINES) p.push(l);
  return p.entries;
};
const o = { cwd: ROOT };
const e = <T extends Entry['k']>(k: T, rest: Record<string, unknown>) => ({ n: 1, at: 1000, k, ...rest }) as unknown as Entry;
const info = (state: SessionInfo['state'], more: Partial<SessionInfo> = {}): SessionInfo =>
  ({ sessionId: 's', state, title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, ...more });

describe('entryEvents', () => {
  test('a real transcript becomes single short lines with no JSON and no absolute path', () => {
    const events = entryEvents(fixtureEntries(), o);
    expect(events.length).toBeGreaterThan(5);
    for (const ev of events) {
      expect(ev.line).not.toMatch(/\n/);
      expect(ev.line).not.toMatch(/[{}]/);
      expect(ev.line).not.toMatch(/(^|\s)(\/|~\/|[A-Za-z]:\\)\S*\//);
    }
    expect(events.some((ev) => ev.kind === 'tool')).toBe(true);
  });

  test("a turn's tool calls become short lines, paths as basenames", () => {
    const evs = entryEvents([
      e('tool', { tool: 'Read', target: '/work/hello/src/renew.ts', status: 'ok' }),
      e('tool', { tool: 'Bash', target: 'npm test -- --run src/x.test.ts', status: 'error' }),
      e('tool', { tool: 'Grep', target: 'a'.repeat(100), status: 'ok' }),
      e('tool', { tool: 'Edit', target: 'src/a/b.ts', status: 'running' })
    ], o);
    expect(evs.map((x) => x.line)).toEqual(['Read renew.ts ok', 'Bash npm test error', `Grep ${'a'.repeat(40)} ok`]);
    expect(evs.every((x) => x.kind === 'tool' && !x.urgent)).toBe(true);
  });

  test('an apostrophe inside a word is no quote: the words around a path in it stay as they are', () => {
    const [ev] = entryEvents([e('reply', { text: "Ho guardato dell'app/web e l'altro modulo" })], o);
    expect(ev!.line).toContain("e l'altro modulo");
    expect(ev!.line).not.toContain('dellweb');
    // A quoted path with a space in it still goes whole, as its basename.
    const [q] = entryEvents([e('reply', { text: "Opened 'my docs/notes file.md' and 'x'" })], o);
    expect(q!.line).toBe("Opened notes file.md and 'x'");
  });

  test('a reply is its first 1500 characters, whitespace collapsed: the voice sums up the whole answer, not its start', () => {
    const [ev] = entryEvents([e('reply', { text: `Hello\n\n  there ${'x'.repeat(2000)}` })], o);
    expect(ev!.kind).toBe('reply');
    expect(ev!.urgent).toBe(false);
    expect(ev!.line.length).toBe(1500);
    expect(ev!.line.startsWith('Hello there xxx')).toBe(true);
  });

  test('a question is urgent and carries its text', () => {
    const [ev] = entryEvents([e('question', { status: 'running', questions: [{ question: 'Which fruit?', options: [{ label: 'Apple' }, { label: 'Pear' }] }] })], o);
    expect(ev).toMatchObject({ kind: 'question', urgent: true });
    expect(ev!.line).toContain('Which fruit?');
  });

  test('agents, todos, compaction and interruption', () => {
    const evs = entryEvents([
      e('agent', { description: 'Check the build', status: 'ok' }),
      e('todos', { items: [{ text: 'a', status: 'completed' }, { text: 'Write tests', status: 'in_progress' }, { text: 'c', status: 'pending' }] }),
      e('compact', {}),
      e('reply', { text: 'Stopped', interrupted: true })
    ], o);
    expect(evs.map((x) => x.kind)).toEqual(['agent', 'todos', 'compact', 'reply', 'interrupt']);
    expect(evs[0]!.line).toBe('Agent Check the build ok');
    expect(evs[1]!.line).toBe('Todos 1 of 3 done, now: Write tests');
    expect(evs[2]!.line).toBe('Compacted');
    expect(evs[4]).toMatchObject({ line: 'Interrupted', urgent: true });
  });

  test('a message delivered mid-turn reads as the person\'s message, not Claude\'s', () => {
    const p = new ConversationParser({ projectRoot: ROOT, home: '/home/uuuuuuuu' });
    p.push({ type: 'attachment', timestamp: '2026-11-25T10:00:00.000Z', attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'also fix the tests' } });
    const evs = entryEvents(p.entries, o);
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({ kind: 'prompt', urgent: false, line: 'You said: also fix the tests' });
  });

  test('a prompt entry is routine context, never urgent', () => {
    const [ev] = entryEvents([e('prompt', { text: 'fix the build' })], o);
    expect(ev).toMatchObject({ kind: 'prompt', urgent: false });
    expect(ev!.line.startsWith('You said:')).toBe(true);
  });

  test('Bash lines drop leading assignments and redact secrets', () => {
    const line = (target: string) => entryEvents([e('tool', { tool: 'Bash', target, status: 'ok' })], o)[0]!.line;
    expect(line('export TOKEN=sk-abc123 && ls')).toBe('Bash export … ok');
    expect(line('TOKEN=x npm test')).toBe('Bash npm test ok');
    expect(line('curl -H Authorization:Bearer abcdefghijklmnopqrstuvwxyz0123 https://x.test')).not.toMatch(/abcdefghij/);
    expect(line('curl -H "Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123" x')).not.toMatch(/abcdefghij/);
    expect(line('echo ghp_secretvalue')).toBe('Bash echo … ok');
  });

  test('paths with spaces never leak a folder or word', () => {
    const [a] = entryEvents([e('tool', { tool: 'Read', target: '/Users/x/My Documents/secret plan.txt', status: 'ok' })], o);
    expect(a!.line).toBe('Read secret plan.txt ok');
    const [b] = entryEvents([e('reply', { text: 'I opened "/Users/x/My Documents/plan.txt" now' })], o);
    expect(b!.line).toBe('I opened plan.txt now');
    expect(b!.line).not.toMatch(/Documents|My/);
  });

  test('an answered question and a finished tool are not said twice, a still open question is', () => {
    const q = (status: string) => e('question', { status, questions: [{ question: 'Which?', options: [] }] });
    expect(entryEvents([q('running')], o)).toHaveLength(1);
    expect(entryEvents([q('ok')], o)).toEqual([]);
    expect(entryEvents([e('tool', { tool: 'Read', target: 'a.ts', status: 'running' })], o)).toEqual([]);
  });
});

describe('stateEvents', () => {
  test('a turn starting is urgent', () => {
    expect(stateEvents(info('idle'), info('running'), 5)).toEqual([{ at: 5, urgent: true, kind: 'turn-start', line: 'Turn started' }]);
    for (const from of ['done', 'error'] as const) expect(stateEvents(info(from), info('running'), 5)).toMatchObject([{ kind: 'turn-start' }]);
    expect(stateEvents(null, info('running'), 5)).toMatchObject([{ kind: 'turn-start' }]);
  });
  test('running again after a request was answered is the same turn going on, not a new one', () => {
    const waiting = info('waiting', { waitingFor: 'permission', activity: 'waiting: Bash npm test' });
    expect(stateEvents(waiting, info('running'), 5)).toEqual([]);
  });
  test('Stop gives turn-end, StopFailure gives error, both urgent', () => {
    const end = stateEvents(info('running'), info('done'), 7);
    expect(end).toMatchObject([{ kind: 'turn-end', urgent: true, at: 7 }]);
    const err = stateEvents(info('running'), info('error', { errorReason: 'rate_limit' }), 8);
    expect(err).toMatchObject([{ kind: 'error', urgent: true }]);
    expect(err[0]!.line).toContain('rate_limit');
  });
  test('nothing when the state did not change, and never a permission', () => {
    expect(stateEvents(info('running'), info('running'), 1)).toEqual([]);
    expect(stateEvents(null, null, 1)).toEqual([]);
    const w = stateEvents(info('running'), info('waiting', { waitingFor: 'permission', activity: 'waiting: Bash npm test' }), 1);
    expect(w.some((x) => x.kind === 'permission')).toBe(false);
  });
});

describe('permissionLine', () => {
  test('joins the tool, target, input and screen text on one line', () => {
    const line = permissionLine({ tool: 'Bash', target: 'npm test', input: `npm test\n${'y'.repeat(500)}`, screen: ['Do you want to proceed?', '  1. Yes', '  2. No'] });
    expect(line).not.toMatch(/\n/);
    expect(line.startsWith('Bash npm test — ')).toBe(true);
    expect(line).toContain('Do you want to proceed? 1. Yes 2. No');
    expect(line.length).toBeLessThan(300 + 300 + 80);
  });
  test('copes with no target, input or screen', () => {
    expect(permissionLine({ tool: 'Edit', target: null, input: null, screen: [] })).toBe('Edit');
  });
  test('token-like runs in the input and on the screen become "…"', () => {
    const line = permissionLine({ tool: 'Bash', target: null, input: 'curl -H "Authorization: Bearer ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8" api', screen: ['OPENAI_API_KEY=sk-ant01abcdefghijklmnopqrstuv npm run x'] });
    expect(line).not.toContain('ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8');
    expect(line).not.toContain('sk-ant01abcdefghijklmnopqrstuv');
    expect(line).toContain('curl -H');
  });
});

describe('requestLead', () => {
  test('says a request as the tool lines say a tool: a command\'s first words, secrets as "…", a path as its basename', () => {
    expect(requestLead('Bash', 'npm test', '/work/app')).toBe('Bash, npm test:');
    expect(requestLead('Bash', 'OPENAI_API_KEY=sk-ant01abcdefghijklmnopqrstuv npm run x', '/work/app')).toBe('Bash, npm run x:');
    expect(requestLead('Bash', 'curl -H "Authorization: Bearer ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"', '/work/app')).toBe('Bash, curl -H "Authorization: Bearer …:');
    expect(requestLead('Bash', 'echo ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8', '/work/app')).toBe('Bash, echo …:');
    expect(requestLead('Edit', 'notes.md', '/work/app')).toBe('Edit, notes.md:');
    expect(requestLead('Bash', null, '/work/app')).toBe('Bash:');
  });
  test('a command is said far enough to tell two requests apart, a few words at most', () => {
    expect(requestLead('Bash', 'npm run build', '/work/app')).toBe('Bash, npm run build:');
    expect(requestLead('Bash', 'npm run lint', '/work/app')).toBe('Bash, npm run lint:');
    expect(requestLead('Bash', 'rm -rf /work/app/dist', '/work/app')).toBe('Bash, rm -rf dist:');
    expect(requestLead('Bash', 'git push --force origin main --tags --verbose extra', '/work/app')).toBe('Bash, git push --force origin main --tags:');
  });
  test('an MCP tool is said by its server and its name, as words: never "underscore"', () => {
    expect(requestLead('mcp__acme_admin__add_extra_credits', null, '/work/app')).toBe('acme admin, add extra credits:');
    expect(requestLead('mcp__claude-ai-billing__refund', null, '/work/app')).toBe('claude ai billing, refund:');
    expect(requestLead('mcp__github__create_issue', 'deploy ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8', '/work/app')).toBe('github, create issue deploy …:');
  });
});
