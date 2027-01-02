import { expect, test } from 'vitest';
import { commandPlaces, parseQuery, splitTerminals, sameRow, stepActive } from './palette-query';

// Workspaces: "#" only while the project uses them; off, a query starting with # searches as today.
test('# lists the workspaces while they are on, and searches everything otherwise', () => {
  expect(parseQuery('#', { workspaces: true })).toEqual({ mode: 'workspaces', text: '' });
  expect(parseQuery('#bil', { workspaces: true })).toEqual({ mode: 'workspaces', text: 'bil' });
  expect(parseQuery('  # db ', { workspaces: true })).toEqual({ mode: 'workspaces', text: 'db' });
  expect(parseQuery('#123 fix')).toEqual({ mode: 'all', text: '#123 fix' });
  expect(parseQuery('#notes', { workspaces: false })).toEqual({ mode: 'all', text: '#notes' });
});

test.each([
  ['', { mode: 'all', text: '' }],
  ['app', { mode: 'all', text: 'app' }],
  ['>new', { mode: 'commands', text: 'new' }],
  ['  > new ', { mode: 'commands', text: 'new' }],
  ['@ref', { mode: 'sessions', text: 'ref' }],
  [':42', { mode: 'line', text: '42', line: 42 }],
  [':abc', { mode: 'line', text: 'abc' }],
  [':0', { mode: 'line', text: '0' }],
  ['resume:', { mode: 'resume', text: '' }],
  ['resume:auth', { mode: 'resume', text: 'auth' }],
  ['move-view:', { mode: 'move-view', text: '' }],
  ['move-view: files', { mode: 'move-view', text: 'files' }],
  ['scheduled:', { mode: 'scheduled', text: '' }],
  ['scheduled: tests', { mode: 'scheduled', text: 'tests' }],
  // Tasks: only tasks.
  ['task:', { mode: 'tasks', text: '' }],
  ['task: login', { mode: 'tasks', text: 'login' }],
  ['  task:ENG-101', { mode: 'tasks', text: 'ENG-101' }],
  ['tasks', { mode: 'all', text: 'tasks' }],
  // One connector's tasks: case-sensitive, like task:.
  ['clickup:', { mode: 'tasks', source: 'clickup', text: '' }],
  ['clickup: login', { mode: 'tasks', source: 'clickup', text: 'login' }],
  ['notion:', { mode: 'tasks', source: 'notion', text: '' }],
  [' notion: rate ', { mode: 'tasks', source: 'notion', text: 'rate' }],
  ['notion:ENG-1', { mode: 'tasks', source: 'notion', text: 'ENG-1' }],
  ['Notion:', { mode: 'all', text: 'Notion:' }],
  ['notion', { mode: 'all', text: 'notion' }],
  ['clickup', { mode: 'all', text: 'clickup' }]
])('%j', (q, expected) => {
  expect(parseQuery(q)).toEqual(expected);
});

test.each([
  [0, 1, 3, 1],
  [2, 1, 3, 0],
  [0, -1, 3, 2],
  [1, -1, 3, 0],
  [0, 1, 1, 0],
  [0, -1, 1, 0],
  [0, 1, 0, 0],
  [0, -1, 0, 0],
  // A stale index (the list shrank) counts as the last item.
  [7, 1, 3, 0],
  [7, -1, 3, 1]
])('stepActive(%i, %i, %i) = %i: arrows wrap around the ends', (active, delta, length, expected) => {
  expect(stepActive(active, delta as 1 | -1, length)).toBe(expected);
});

test('Claude sessions (starting ones too) are listed under Sessions, plain terminals under Terminals', () => {
  const session = { id: 'a', session: { sessionId: 's' } };
  const starting = { id: 'b', session: null };
  const plain = { id: 'c', session: null };
  expect(splitTerminals([session, starting, plain], { b: 1 })).toEqual({ sessions: [session, starting], plain: [plain] });
});

test('rows that come later: the one moved to is followed, the first one is not', () => {
  expect(sameRow(['new', 'a', 'b'], 1, 'b')).toBe(2);
  expect(sameRow(['new', 'a', 'b'], 0, 'a')).toBe(0);
  // Gone, or nothing there before: the place stays.
  expect([sameRow(['x', 'y'], 1, 'b'), sameRow(['x', 'y'], 1, undefined)]).toEqual([1, 1]);
});

// Searching everything: the commands whose words begin as typed come before sessions, tasks and files.
test('commands with a word that begins as typed lead the results, the closest first', () => {
  const places = (text: string, labels: string[]) => commandPlaces(labels, text, (l) => l);
  const all = ['Restart atelierd: check apps', 'Show recap in the bottom bar', 'Recap: What the Sessions Did', 'New Claude session', 'Open folder…'];
  // "Restart … check apps" has the letters of "recap" in order, and nothing to do with it: last.
  expect(places('recap', all)).toEqual({ first: ['Recap: What the Sessions Did', 'Show recap in the bottom bar'], last: ['Restart atelierd: check apps'] });
  expect(places('split', ['Unsplit all', 'Split right'])).toEqual({ first: ['Split right'], last: ['Unsplit all'] });
  expect(places('REC', all).first).toEqual(['Recap: What the Sessions Did', 'Show recap in the bottom bar']);
  // Every word typed begins one of the command's, in any order.
  expect(places('session new', all).first).toEqual(['New Claude session']);
  expect(places('new zebra', all).first).toEqual([]);
});

test('letters found here and there in a command leave it last: a file typed by name keeps the first row', () => {
  const all = ['Open folder…', 'Show or hide the second sidebar'];
  expect(commandPlaces(all, 'odr', (l) => l)).toEqual({ first: [], last: ['Open folder…', 'Show or hide the second sidebar'] });
  expect(commandPlaces(all, 'palette.tsx', (l) => l)).toEqual({ first: [], last: [] });
});

test('at most six commands while searching everything', () => {
  const many = Array.from({ length: 9 }, (_, i) => `Theme ${i}`);
  expect(commandPlaces(many, 'theme', (l) => l)).toEqual({ first: many.slice(0, 6), last: [] });
  expect(commandPlaces(['Split right', ...many.map((x) => `Uns${x.slice(1)}plit`)], 'split', (l) => l).last.length).toBeLessThanOrEqual(5);
  expect(commandPlaces(many, 'tme', (l) => l).last).toHaveLength(6);
});
