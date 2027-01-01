import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { TerminalInfo } from '@shared/protocol';
import type { SessionInfo } from '@shared/session';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { drafts } from '../chat/draft';
import { useApp } from '../store';
import { addToPrompt } from './add-to-prompt';
import { setBracketedProbe } from './focus';

// What Atelier adds to a prompt, byte for byte, and which side of the session is in front when it lands.

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
const session = { sessionId: 's1', state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } as SessionInfo;
const term = (id: string, s: SessionInfo | null = session): TerminalInfo => ({ id, projectRoot: '/p', cwd: '/p', title: 'Fix', name: null, color: '#fff', foreground: 'claude', createdAt: 0, session: s });
/** Each write, with the side that was in front of the user when it went. */
let writes: { id: string; data: string; chat: boolean }[];
const typed = () => writes.map((w) => w.data);

beforeEach(() => {
  writes = [];
  const kept = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } };
  const input = (id: string, data: string) => { writes.push({ id, data, chat: useApp.getState().chatFaces.includes(id) }); };
  g.window = { atelier: { chat: { offered: true }, terminals: { input } } };
  setBracketedProbe(() => true);
  useApp.setState({ chatFaces: [], settings: { ...DEFAULT_SETTINGS, chatView: true }, terminals: [term('t1'), term('sh', null)] });
});
afterEach(() => { setBracketedProbe(() => false); delete g.window; delete g.localStorage; vi.restoreAllMocks(); });

test('dictated words go where the keyboard is: with its terminal up over the chat, in there; all else waits in the field', async () => {
  useApp.setState({ chatFaces: ['t1'], chatPeeks: ['t1'] });
  expect(addToPrompt('t1', 'Round it once', 'dictated')).toBe(false);
  expect(typed().join('')).toContain('Round it once');
  writes = [];
  expect(addToPrompt('t1', '@src/a.ts ', 'line')).toBe(true);
  await vi.waitFor(() => expect(drafts.get('t1').text).toBe('@src/a.ts '));
  useApp.setState({ chatPeeks: ['sh'] });
  expect(addToPrompt('t1', 'And again', 'dictated')).toBe(true);
  await vi.waitFor(() => expect(drafts.get('t1').text).toContain('And again'));
  expect(typed()).toEqual([]);
  drafts.set('t1', { text: '' });
});

test('but never to the shell that a session has left there: they wait in the field for the one that comes', async () => {
  useApp.setState({ chatFaces: ['t1'], chatPeeks: ['t1'], terminals: [{ ...term('t1', null), over: { sessionId: 's1', title: 'Fix', cwd: '/p' } }] });
  expect(addToPrompt('t1', 'Round it once', 'dictated')).toBe(true);
  await vi.waitFor(() => expect(drafts.get('t1').text).toContain('Round it once'));
  expect(typed()).toEqual([]);
  drafts.set('t1', { text: '' });
});

test('one line: a paste with nothing in it that could press Enter or end it', () => {
  addToPrompt('t1', '@src/a.ts#L3-4 ', 'line');
  addToPrompt('t1', 'GET /\x1b[31mhealth\x1b[0m 500\nnext\x1b[201~', 'line');
  expect(typed()).toEqual(['\x1b[200~@src/a.ts#L3-4 \x1b[201~', '\x1b[200~GET /health 500next\x1b[201~']);
});

test('several lines: one paste, its line breaks as the terminal sends them', () => {
  addToPrompt('t1', 'Fix this:\r\n\tone\ntwo 🙂\x07', 'text');
  expect(typed()).toEqual(['\x1b[200~', 'Fix this:\r\tone\rtwo 🙂', '\x1b[201~']);
});

test('a long text goes in pieces, still one paste, and never cuts an emoji in two', () => {
  const size = 256 * 1024;
  const text = 'a'.repeat(size - 1) + '🙂' + 'b'.repeat(size);
  addToPrompt('t1', text, 'text');
  expect(typed()[0]).toBe('\x1b[200~');
  expect(typed().at(-1)).toBe('\x1b[201~');
  expect(typed().slice(1, -1).join('')).toBe(text);
  expect(typed().slice(1, -1).map((p) => p.length)).toEqual([size - 1, size, 2]);
  writes = [];
  addToPrompt('t1', text, 'review');
  expect(typed().join('')).toBe(`\x1b[200~${text}\x1b[201~`);
  expect(Math.max(...typed().map((p) => p.length))).toBeLessThanOrEqual(size);
});

test('review comments: one paste, with no tab and nothing after its last word', () => {
  addToPrompt('t1', 'Review comments:\n@a.ts#L3 rename\tthis\n  twice\n\n', 'review');
  expect(typed()).toEqual(['\x1b[200~Review comments:\r@a.ts#L3 renamethis\r  twice\x1b[201~']);
});

test('dictated words: short pastes Claude shows in full', () => {
  const words = `${'one two three '.repeat(60)}end`;
  addToPrompt('t1', words, 'dictated');
  expect(typed().length).toBeGreaterThan(1);
  for (const p of typed()) expect(p).toMatch(/^\x1b\[200~[^\x1b]{1,700}\x1b\[201~$/);
  expect(typed().join('').replace(/\x1b\[20[01]~/g, '')).toBe(words);
});

test('a program that takes no pastes gets the bare text', () => {
  setBracketedProbe(() => false);
  addToPrompt('sh', 'npm test', 'text');
  addToPrompt('sh', 'npm test', 'line');
  addToPrompt('sh', 'npm test', 'dictated');
  expect(typed()).toEqual(['npm test', 'npm test', 'npm test']);
});

test('a session showing its chat has it in the field there, in the order it came, and nothing of it is typed', async () => {
  useApp.getState().setFace('t1', 'chat');
  useApp.getState().setFace('sh', 'chat');
  expect(['Fix ', 'the ', 'total'].map((text) => addToPrompt('t1', text, 'text'))).toEqual([true, true, true]);
  expect(writes).toEqual([]);
  await vi.waitFor(() => expect(drafts.get('t1').text).toBe('Fix the total'));
  expect([writes, useApp.getState().chatFaces]).toEqual([[], ['t1', 'sh']]);
  // A plain terminal has no chat in front: its choice is for a session to come.
  expect(addToPrompt('sh', 'ls', 'line')).toBe(false);
  expect([typed(), useApp.getState().chatFaces, drafts.get('sh').text]).toEqual([['\x1b[200~ls\x1b[201~'], ['t1', 'sh'], '']);
  // The setting is off: the terminals are all there is.
  writes = [];
  useApp.setState({ settings: { ...DEFAULT_SETTINGS, chatView: false } });
  addToPrompt('t1', 'now', 'line');
  expect(typed()).toEqual(['\x1b[200~now\x1b[201~']);
});

test('no Enter, ever: what is added waits for the user', () => {
  for (const as of ['line', 'text', 'review', 'dictated'] as const) addToPrompt('t1', 'one\ntwo\n', as);
  // Outside a paste there is nothing: every line break is inside one.
  expect(typed().join('').replace(/\x1b\[200~[^\x1b]*\x1b\[201~/g, '')).toBe('');
});
