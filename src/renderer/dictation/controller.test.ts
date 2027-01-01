import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DictationStatus, LiveDictationEvent } from '@shared/dictation';
import type { TerminalInfo } from '@shared/protocol';
import { DEFAULT_SETTINGS } from '@shared/settings';

// The live dictation (Apple's recognizer) in the renderer: the words that firm up go to the session where the dictation
// started, as short bracketed pastes, and nothing else is ever typed but one Enter at the end.

const h = vi.hoisted(() => ({ sent: [] as { id: string; data: string }[], sounds: [] as string[] }));
vi.mock('./sounds', () => ({ startSound: () => { h.sounds.push('start'); }, stopSound: () => { h.sounds.push('stop'); } }));
vi.mock('./recorder.worklet.ts?worker&url', () => ({ default: 'worklet.js' }));
// A second of a voice.
vi.mock('./recorder', () => ({ Recorder: class { async start() {} async stop() { return Int16Array.from({ length: 16_000 }, (_, i) => (i % 40 < 20 ? 9000 : -9000)); } } }));
vi.mock('../terminal/drafts', async (orig) => ({
  ...(await orig<typeof import('../terminal/drafts')>()),
  sendInput: (id: string, data: string) => { h.sent.push({ id, data }); }
}));
vi.mock('../terminal/focus', async (orig) => ({ ...(await orig<typeof import('../terminal/focus')>()), isBracketed: () => true }));

type Controller = typeof import('./controller');
type Store = typeof import('../store');
let ctl: Controller;
let useApp: Store['useApp'];

type StartAnswer = { ok: true } | { ok: false; reason: 'not-ready' | 'busy' | 'voice' };
let starts: { args: unknown[]; answer: (r: StartAnswer) => void }[];
let cancels: { answer: () => void }[];
let stops: number;
let copied: string[];
let keys: Record<string, (e: unknown) => void>;

const term = (id: string, claude: boolean): TerminalInfo => ({
  id, projectRoot: '/p', cwd: '/p', title: id, name: null, color: '#fff', foreground: claude ? 'claude' : 'zsh', createdAt: 0,
  session: claude ? { sessionId: id, state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0 } : null
});
const APPLE: DictationStatus = {
  mic: 'granted', model: { state: 'missing' }, engine: 'off', polish: 'available', engineKind: 'apple',
  apple: { available: true, locale: 'it-IT', model: 'installed' }
};

const g = globalThis as { window?: unknown };
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const ev = (e: LiveDictationEvent) => ctl.onLiveDictation(e);
const pill = () => useApp.getState().dictation;
const key = (k: string) => keys.keydown!({ key: k, code: k, isComposing: false, keyCode: 0, repeat: false, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, preventDefault() {}, stopPropagation() {} });

/** Starts a live dictation with the microphone button and answers its start. */
async function begin(answer: StartAnswer = { ok: true }) {
  ctl.toggleDictation();
  await flush();
  starts.at(-1)!.answer(answer);
  await flush();
}

beforeEach(async () => {
  h.sent.length = 0; h.sounds.length = 0;
  starts = []; cancels = []; stops = 0; copied = []; keys = {};
  g.window = {
    atelier: {
      dictation: {
        liveStart: (...args: unknown[]) => new Promise<StartAnswer>((answer) => { starts.push({ args, answer }); }),
        liveStop: async () => { stops++; },
        liveCancel: () => new Promise<void>((answer) => { cancels.push({ answer }); }),
        transcribe: () => { throw new Error('whisper is not used with the live engine'); }
      },
      clipboard: { write: async (text: string) => { copied.push(text); return true; } },
      terminals: { markSeen: async () => {} }
    },
    addEventListener: (type: string, fn: (e: unknown) => void) => { keys[type] = fn; },
    removeEventListener: () => {}
  };
  vi.resetModules();
  ctl = await import('./controller');
  ({ useApp } = await import('../store'));
  // Not before they are loaded: some of them would take this for a page.
  vi.stubGlobal('document', { activeElement: null, hasFocus: () => true });
  useApp.setState({
    terminals: [term('a', true), term('b', true), term('sh', false)], selectedId: 'a', toast: null, settingsOpen: null,
    dictationStatus: APPLE, dictation: { phase: 'idle', startedAt: 0 },
    settings: { ...DEFAULT_SETTINGS, dictationEnabled: true, dictationAutoSend: true, dictationSounds: false }
  });
});
afterEach(() => { delete g.window; vi.unstubAllGlobals(); });

/** Every payload is a bracketed paste with no ESC, DEL, backspace or arrow inside, or the single Enter at the end. */
function onlyPastesAndOneEnter(payloads: string[]) {
  const pastes = payloads.filter((p) => p !== '\r');
  for (const p of pastes) {
    expect(p).toMatch(/^\x1b\[200~[^\x1b]*\x1b\[201~$/);
    expect(p.slice(6, -6)).not.toMatch(/[\x7f\b\x1b]/);
  }
  expect(payloads.filter((p) => p === '\r').length).toBeLessThanOrEqual(1);
  if (payloads.includes('\r')) expect(payloads.at(-1)).toBe('\r');
}

test('firm pieces, a stop and an Esc: only bracketed pastes reach the prompt, and one Enter, at the very end', async () => {
  await begin();
  expect(starts[0]!.args[1]).toBe('a');
  expect(pill()).toMatchObject({ phase: 'listening', live: true });
  ev({ kind: 'level', level: 0.6 });
  expect(ctl.micLevel()).toBe(0.6);
  ev({ kind: 'pending', text: 'Apri una' });
  expect(pill().pending).toBe('Apri una');
  ev({ kind: 'firm', text: 'Apri una pull request.' });
  // The phrase that just firmed stays in the pill, held until the next one's words replace it: "Listening" never comes back.
  expect(pill().pending).toBe('Apri una pull request.');
  ev({ kind: 'pending', text: 'poi controlla' });
  ev({ kind: 'firm', text: 'Poi controlla i test' });
  ev({ kind: 'firm', text: ', per favore.' });
  ctl.toggleDictation();
  expect(stops).toBe(1);
  expect(pill().phase).toBe('transcribing');
  ev({ kind: 'firm', text: 'Grazie.' });
  expect(h.sent.map((s) => s.data).filter((d) => d === '\r')).toEqual([]);
  ev({ kind: 'ended', cancelled: false });
  expect(pill().phase).toBe('inserted');
  const first = h.sent.map((s) => s.data);
  expect(first.map((d) => d.replace(/\x1b\[20[01]~/g, '')).join('')).toBe('Apri una pull request. Poi controlla i test, per favore. Grazie.\r');
  expect(h.sent.every((s) => s.id === 'a')).toBe(true);

  // Esc: what went in stays, nothing is erased, and what the recognizer says afterwards is dropped.
  await begin();
  ev({ kind: 'firm', text: 'Uno.' });
  ctl.cancelDictation();
  expect(cancels).toHaveLength(1);
  expect(pill().phase).toBe('idle');
  ev({ kind: 'firm', text: 'Due.' });
  ev({ kind: 'pending', text: 'tre' });
  ev({ kind: 'ended', cancelled: true });
  expect(pill().phase).toBe('idle');
  const second = h.sent.map((s) => s.data).slice(first.length);
  expect(second).toEqual(['\x1b[200~Uno.\x1b[201~']);
  onlyPastesAndOneEnter(first);
  onlyPastesAndOneEnter(second);
});

test('a long firm piece goes as several short pastes, none over 700 characters', async () => {
  await begin();
  const long = Array.from({ length: 300 }, (_, i) => `parola${i}`).join(' ');
  ev({ kind: 'firm', text: long });
  ev({ kind: 'ended', cancelled: false });
  const pastes = h.sent.map((s) => s.data).filter((d) => d !== '\r');
  expect(pastes.length).toBeGreaterThan(1);
  for (const p of pastes) expect(p.length - 12).toBeLessThanOrEqual(700);
  onlyPastesAndOneEnter(h.sent.map((s) => s.data));
});

test('the target is fixed when the dictation starts: switching session sends the rest there all the same', async () => {
  await begin();
  ev({ kind: 'firm', text: 'Prima.' });
  useApp.setState({ selectedId: 'b' });
  ctl.noteSelection('b');
  expect(ctl.dictatingTo()).toBe('a');
  ev({ kind: 'firm', text: 'Seconda.' });
  ev({ kind: 'ended', cancelled: false });
  expect(h.sent.map((s) => s.id)).toEqual(['a', 'a', 'a']);
  // The person moved on to another session: it stays in front.
  expect(useApp.getState().selectedId).toBe('b');
  expect(ctl.dictatingTo()).toBe('b');
});

test('a plain terminal in front: the words go to the last Claude session, shown once they are in', async () => {
  useApp.setState({ selectedId: 'sh' });
  ctl.noteSelection('b');
  await begin();
  expect(starts[0]!.args[1]).toBe('b');
  ev({ kind: 'firm', text: 'Ciao.' });
  ev({ kind: 'ended', cancelled: false });
  expect(h.sent.map((s) => s.id)).toEqual(['b', 'b']);
  expect(useApp.getState().selectedId).toBe('b');
});

test('no Claude session: the words are kept and copied at the end, nothing is typed', async () => {
  useApp.setState({ terminals: [term('sh', false)], selectedId: 'sh' });
  await begin();
  expect(starts[0]!.args[1]).toBeUndefined();
  ev({ kind: 'firm', text: 'Ciao.' });
  ev({ kind: 'firm', text: 'Come va?' });
  ev({ kind: 'ended', cancelled: false });
  await flush();
  expect(h.sent).toEqual([]);
  expect(copied).toEqual(['Ciao. Come va?']);
  expect(useApp.getState().toast?.text).toBe('No Claude session: copied to clipboard');
  expect(pill().phase).toBe('inserted');
});

test('nothing said: no Enter, the no-speech notice', async () => {
  await begin();
  ev({ kind: 'firm', text: '   ' });
  ctl.toggleDictation();
  ev({ kind: 'ended', cancelled: false });
  expect(h.sent).toEqual([]);
  expect(pill()).toMatchObject({ phase: 'error', message: 'No speech detected' });
});

test('the session shows its chat: the words go in the field there, and are sent from it', async () => {
  const { drafts } = await import('../chat/draft'), sent: unknown[] = [];
  Object.assign((g.window as { atelier: object }).atelier, { chat: { offered: true, send: async (id: string, m: unknown) => { sent.push([id, m]); return { ok: true, waits: null }; } } });
  useApp.setState({ settings: { ...useApp.getState().settings, chatView: true, dictationAutoSend: false }, chatFaces: ['a'] });
  await begin();
  ev({ kind: 'firm', text: 'Open a pull request.' });
  ev({ kind: 'firm', text: 'Then look at the tests' });
  ev({ kind: 'ended', cancelled: false });
  await vi.waitFor(() => expect(drafts.get('a').text).toBe('Open a pull request. Then look at the tests'));
  expect([h.sent, sent]).toEqual([[], []]);
  useApp.setState({ settings: { ...useApp.getState().settings, dictationAutoSend: true } });
  await begin();
  ev({ kind: 'firm', text: ', please.' });
  ev({ kind: 'ended', cancelled: false });
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  expect([h.sent, sent, drafts.get('a').text]).toEqual([[], [['a', { text: 'Open a pull request. Then look at the tests, please.', as: 'words', images: [] }]], '']);
});

test('a session that is over shows its chat: what is said there goes in its field, not to another session', async () => {
  const { drafts } = await import('../chat/draft'), over = { sessionId: 'sh', title: 'Checkout totals', cwd: '/p' };
  Object.assign((g.window as { atelier: object }).atelier, { chat: { offered: true, send: vi.fn() } });
  useApp.setState({
    settings: { ...useApp.getState().settings, chatView: true, dictationAutoSend: false }, chatFaces: ['sh'],
    terminals: [term('a', true), term('b', true), { ...term('sh', false), over }], selectedId: 'sh'
  });
  ctl.noteSelection('a');
  expect([ctl.currentDictationTarget(), ctl.dictatingTo()]).toEqual(['sh', 'sh']);
  await begin();
  ev({ kind: 'firm', text: 'Round it at the end' });
  ev({ kind: 'ended', cancelled: false });
  await vi.waitFor(() => expect(drafts.get('sh').text).toBe('Round it at the end'));
  expect([h.sent, useApp.getState().selectedId]).toEqual([[], 'sh']);
  // So does what is heard whole, and written then.
  const heard = vi.fn(async (..._: unknown[]) => ({ text: ' and test it' }));
  (g.window as { atelier: { dictation: object } }).atelier.dictation = { transcribe: heard };
  useApp.setState({ dictationStatus: { ...APPLE, engineKind: 'whisper', engine: 'ready', model: { state: 'ready' } } as DictationStatus });
  ctl.toggleDictation();
  await flush();
  ctl.toggleDictation();
  await vi.waitFor(() => expect(drafts.get('sh').text).toBe('Round it at the end and test it'));
  expect([heard.mock.calls[0]!.at(-1), h.sent, useApp.getState().selectedId]).toEqual(['sh', [], 'sh']);
  // Its terminal in front is a shell like any other.
  useApp.getState().setFace('sh', 'terminal');
  expect(ctl.currentDictationTarget()).toBe('a');
});

test('the chat goes while the words are coming: they go on where the person looks, and half of them are never sent', async () => {
  const { drafts } = await import('../chat/draft'), send = vi.fn();
  Object.assign((g.window as { atelier: object }).atelier, { chat: { offered: true, send } });
  useApp.setState({ settings: { ...useApp.getState().settings, chatView: true }, chatFaces: ['a'] });
  await begin();
  ev({ kind: 'firm', text: 'Open a pull request.' });
  await vi.waitFor(() => expect(drafts.get('a').text).toBe('Open a pull request.'));
  useApp.getState().setFace('a', 'terminal');
  ev({ kind: 'firm', text: 'Then look at the tests' });
  ev({ kind: 'ended', cancelled: false });
  await flush();
  expect([h.sent.map((s) => s.data), send.mock.calls, drafts.get('a').text]).toEqual([['\x1b[200~ Then look at the tests\x1b[201~'], [], 'Open a pull request.']);
  // Nor when it comes back in front before they are over.
  h.sent.length = 0;
  await begin();
  ev({ kind: 'firm', text: 'And then' });
  useApp.getState().setFace('a', 'chat');
  ev({ kind: 'firm', text: 'the rest' });
  ev({ kind: 'ended', cancelled: false });
  await flush();
  expect([h.sent.map((s) => s.data), send.mock.calls]).toEqual([['\x1b[200~And then\x1b[201~'], []]);
  useApp.getState().setFace('a', 'terminal');
  // The whole of the next one is in the terminal: that one is sent there.
  h.sent.length = 0;
  await begin();
  ev({ kind: 'firm', text: 'Go on' });
  ev({ kind: 'ended', cancelled: false });
  expect(h.sent.map((s) => s.data)).toEqual(['\x1b[200~Go on\x1b[201~', '\r']);
});

test('said while the words of an answer are being written there, it is theirs: nothing is sent by itself, nor what of it went elsewhere', async () => {
  const { beside } = await import('../chat/adding'), { drafts } = await import('../chat/draft'), send = vi.fn(), put: string[] = [];
  Object.assign((g.window as { atelier: object }).atelier, { chat: { offered: true, send: async (...m: unknown[]) => { send(...m); return { ok: true, waits: null }; } } });
  useApp.setState({ settings: { ...useApp.getState().settings, chatView: true }, chatFaces: ['a', 'b'] });
  /** The keyboard is there, or in the field. */
  let there = true;
  const field = (chat: string) => ({ closest: (is: string) => (is === '.chat-reply' ? (there ? {} : null) : is === '[data-chat]' ? { dataset: { chat } } : null) }), doc = { activeElement: field('a'), hasFocus: () => true };
  vi.stubGlobal('document', doc);
  const gone = beside('a', { here: () => there && doc.activeElement === mine, insert: (text) => { put.push(text); } }), mine = doc.activeElement;
  await begin();
  ev({ kind: 'firm', text: 'Not that one' });
  ev({ kind: 'ended', cancelled: false });
  await flush();
  expect([put, drafts.get('a').text, send.mock.calls]).toEqual([['Not that one'], '', []]);
  // The keyboard goes back to the field halfway, or comes from there.
  for (const first of [true, false]) {
    there = first;
    await begin();
    ev({ kind: 'firm', text: 'Take the test' });
    await flush();
    there = !first;
    ev({ kind: 'firm', text: 'database' });
    ev({ kind: 'ended', cancelled: false });
    await flush();
  }
  expect([put, drafts.get('a').text, send.mock.calls]).toEqual([['Not that one', 'Take the test', ' database'], ' databaseTake the test', []]);
  // What was said there and called off holds nothing of the next one back.
  there = true;
  await begin();
  ev({ kind: 'firm', text: 'No' });
  await flush();
  ctl.toggleDictation();
  ev({ kind: 'ended', cancelled: true });
  there = false;
  drafts.set('a', { text: '' });
  await begin();
  ev({ kind: 'firm', text: 'Go on' });
  ev({ kind: 'ended', cancelled: false });
  await vi.waitFor(() => expect(send.mock.calls).toEqual([['a', { text: 'Go on', as: 'words', images: [] }]]));
  // Another session's answer has nothing to do with it.
  there = true;
  doc.activeElement = field('b');
  await begin();
  ev({ kind: 'firm', text: 'And on' });
  ev({ kind: 'ended', cancelled: false });
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(h.sent).toEqual([]);
  gone();
});

test('auto-send off: what went in stays without an Enter', async () => {
  useApp.setState({ settings: { ...useApp.getState().settings, dictationAutoSend: false } });
  await begin();
  ev({ kind: 'firm', text: 'Ciao.' });
  ev({ kind: 'ended', cancelled: false });
  expect(h.sent.map((s) => s.data)).toEqual(['\x1b[200~Ciao.\x1b[201~']);
});

test('an error mid-dictation: what went in stays, the pill says why with no Retry, no Enter; the next one starts', async () => {
  await begin();
  ev({ kind: 'firm', text: 'Prima.' });
  ev({ kind: 'error', code: 'mic-lost' });
  expect(pill()).toMatchObject({ phase: 'error', message: 'The microphone went away' });
  expect(pill().canRetry).toBeFalsy();
  ev({ kind: 'ended', cancelled: false });
  expect(pill()).toMatchObject({ phase: 'error', message: 'The microphone went away' });
  expect(h.sent.map((s) => s.data)).toEqual(['\x1b[200~Prima.\x1b[201~']);
  await begin();
  expect(starts).toHaveLength(2);
  expect(pill().phase).toBe('listening');
});

test('each error code has its message', async () => {
  for (const [code, message] of [['mic-denied', "Can't access the microphone"], ['internal', 'Transcription failed'], ['busy', 'Transcription failed']] as const) {
    await begin();
    ev({ kind: 'error', code });
    ev({ kind: 'ended', cancelled: false });
    expect(pill()).toMatchObject({ phase: 'error', message });
    ctl.closeDictation();
  }
});

test('not ready opens Settings › Dictation; busy says another window has it; neither is ever stopped', async () => {
  await begin({ ok: false, reason: 'not-ready' });
  expect(useApp.getState().settingsOpen).toBe('dictation');
  expect(pill().phase).toBe('idle');
  useApp.setState({ settingsOpen: null });
  await begin({ ok: false, reason: 'busy' });
  expect(useApp.getState().toast?.text).toBe('Dictation is already on in another window.');
  expect(pill().phase).toBe('idle');
  expect(stops).toBe(0);
  expect(cancels).toHaveLength(0);
  // Back to idle: the next press starts again.
  await begin();
  expect(starts).toHaveLength(3);
  expect(pill().phase).toBe('listening');
});

test('voice mode live: a toast says to mute it or stop talking, and Settings stays closed', async () => {
  await begin({ ok: false, reason: 'voice' });
  expect(useApp.getState().toast?.text).toBe('Voice mode is listening: mute it or stop talking to dictate.');
  expect(useApp.getState().settingsOpen).toBe(null);
  expect(pill().phase).toBe('idle');
});

test('a start that fails after a stop: the pill says so and the next press starts again', async () => {
  const w = g.window as { atelier: { dictation: { liveStart: () => Promise<StartAnswer> } } };
  const start = w.atelier.dictation.liveStart;
  w.atelier.dictation.liveStart = () => Promise.reject(new Error('main is gone'));
  ctl.toggleDictation();
  ctl.toggleDictation();
  await flush();
  expect(pill()).toMatchObject({ phase: 'error', message: 'Transcription failed' });
  w.atelier.dictation.liveStart = start;
  await begin();
  expect(starts).toHaveLength(1);
  expect(pill().phase).toBe('listening');
});

test('a dictation not ready in Settings never asks main', async () => {
  useApp.setState({ dictationStatus: { ...APPLE, apple: { ...APPLE.apple, model: 'missing' } } });
  ctl.toggleDictation();
  await flush();
  expect(starts).toHaveLength(0);
  expect(useApp.getState().settingsOpen).toBe('dictation');
});

test('stopped while the language loads: its end can come before the start is answered, and stays the end', async () => {
  ctl.toggleDictation();
  await flush();
  ctl.toggleDictation();
  expect(stops).toBe(1);
  expect(pill().phase).toBe('transcribing');
  ev({ kind: 'firm', text: 'Ciao.' });
  ev({ kind: 'ended', cancelled: false });
  expect(pill().phase).toBe('inserted');
  starts[0]!.answer({ ok: true });
  await flush();
  expect(pill().phase).toBe('inserted');
  expect(h.sent.map((s) => s.data)).toEqual(['\x1b[200~Ciao.\x1b[201~', '\r']);
  // Its `ok` started nothing: a new press is a new dictation.
  await begin();
  expect(starts).toHaveLength(2);
  expect(pill().phase).toBe('listening');
});

test('Esc while the language loads: nothing shows, and the late answer starts nothing', async () => {
  ctl.toggleDictation();
  await flush();
  ctl.cancelDictation();
  expect(cancels).toHaveLength(1);
  ev({ kind: 'ended', cancelled: true });
  starts[0]!.answer({ ok: true });
  await flush();
  expect(pill().phase).toBe('idle');
  ev({ kind: 'firm', text: 'Ciao.' });
  expect(h.sent).toEqual([]);
});

test('a new dictation right after Esc: the old one\'s end, still on its way, does not end the new one', async () => {
  await begin();
  ctl.cancelDictation();
  ctl.toggleDictation();
  await flush();
  expect(starts).toHaveLength(2);
  // Main answers in order: the old dictation's end, then the cancel, then the new start.
  ev({ kind: 'ended', cancelled: true });
  cancels[0]!.answer();
  await flush();
  starts[1]!.answer({ ok: true });
  await flush();
  expect(pill().phase).toBe('listening');
  ev({ kind: 'firm', text: 'Ciao.' });
  expect(h.sent.map((s) => s.data)).toEqual(['\x1b[200~Ciao.\x1b[201~']);
});

test('Esc while the last words settle: cancelled, no Enter, its late words dropped', async () => {
  const off = ctl.installDictationKeys();
  try {
    await begin();
    ev({ kind: 'firm', text: 'Prima.' });
    ctl.toggleDictation();
    expect(pill().phase).toBe('transcribing');
    key('Escape');
    expect(cancels).toHaveLength(1);
    expect(pill().phase).toBe('idle');
    ev({ kind: 'firm', text: 'Seconda.' });
    ev({ kind: 'ended', cancelled: true });
    expect(h.sent.map((s) => s.data)).toEqual(['\x1b[200~Prima.\x1b[201~']);
    expect(pill().phase).toBe('idle');
  } finally {
    off();
  }
});

test('Enter while listening stops the live dictation instead of reaching Claude', async () => {
  const off = ctl.installDictationKeys();
  try {
    await begin();
    key('Enter');
    expect(stops).toBe(1);
    expect(pill().phase).toBe('transcribing');
    expect(h.sent).toEqual([]);
  } finally {
    off();
  }
});

test('pending words: the tail of a long line, held by firm words until the next phrase, shown only while listening', async () => {
  await begin();
  const long = Array.from({ length: 40 }, (_, i) => `parola${i}`).join(' ');
  ev({ kind: 'pending', text: long });
  expect(pill().pending!.startsWith('…')).toBe(true);
  expect(pill().pending!.endsWith('parola39')).toBe(true);
  ctl.toggleDictation();
  ev({ kind: 'pending', text: 'ancora' });
  expect(pill().pending).toBeUndefined();
});

test('the target session closes mid-dictation: nothing more is sent to it, the whole text goes to the clipboard, no Enter, no select', async () => {
  await begin();
  ev({ kind: 'firm', text: 'Prima parte.' });
  useApp.setState({ terminals: useApp.getState().terminals.filter((x) => x.id !== 'a'), selectedId: 'b' });
  const selected: string[] = [];
  const select = useApp.getState().select;
  useApp.setState({ select: (id: string) => { selected.push(id); select(id); } });
  ev({ kind: 'firm', text: 'Seconda parte.' });
  ev({ kind: 'firm', text: 'Terza.' });
  ctl.toggleDictation();
  ev({ kind: 'ended', cancelled: false });
  expect(h.sent.map((s) => s.data)).toEqual(['\x1b[200~Prima parte.\x1b[201~']);
  expect(copied).toEqual(['Prima parte. Seconda parte. Terza.']);
  expect(useApp.getState().toast).not.toBeNull();
  expect(selected).toEqual([]);
});

const sounding = () => useApp.setState({ settings: { ...useApp.getState().settings, dictationSounds: true } });

test('sounds: one at the start once listening, one at the stop, one when main ends it; none for an Esc, a refusal or a stop before listening', async () => {
  sounding();
  // Start, then a stop of the person's: both.
  await begin();
  expect(h.sounds).toEqual(['start']);
  ctl.toggleDictation();
  expect(h.sounds).toEqual(['start', 'stop']);
  ev({ kind: 'ended', cancelled: false });
  expect(h.sounds).toEqual(['start', 'stop']);

  // Ended by main (an error, the length limit) with no stop from here: the stop sound once, at the end.
  h.sounds.length = 0;
  await begin();
  ev({ kind: 'error', code: 'mic-lost' });
  ev({ kind: 'ended', cancelled: false });
  expect(h.sounds).toEqual(['start', 'stop']);
  h.sounds.length = 0;
  await begin();
  ev({ kind: 'ended', cancelled: false });
  expect(h.sounds).toEqual(['start', 'stop']);

  // Esc: the start only, the cancel is silent.
  h.sounds.length = 0;
  await begin();
  ctl.cancelDictation();
  ev({ kind: 'ended', cancelled: true });
  expect(h.sounds).toEqual(['start']);

  // A start refused, and a stop while the language still loads: no listening, no sounds.
  h.sounds.length = 0;
  await begin({ ok: false, reason: 'busy' });
  expect(h.sounds).toEqual([]);
  ctl.toggleDictation();
  await flush();
  ctl.toggleDictation();
  expect(stops).toBeGreaterThan(0);
  starts.at(-1)!.answer({ ok: true });
  await flush();
  ev({ kind: 'ended', cancelled: false });
  expect(h.sounds).toEqual([]);
});

test('the pill says Preparing while the language loads, and nothing is left of it when the start is refused or ends', async () => {
  ctl.toggleDictation();
  await flush();
  expect(pill()).toMatchObject({ phase: 'preparing', live: true });
  starts.at(-1)!.answer({ ok: true });
  await flush();
  expect(pill().phase).toBe('listening');
  ctl.cancelDictation();
  ev({ kind: 'ended', cancelled: true });
  expect(pill().phase).toBe('idle');

  // Refused (busy, or a step to take): the pill goes away again.
  ctl.toggleDictation();
  await flush();
  expect(pill().phase).toBe('preparing');
  starts.at(-1)!.answer({ ok: false, reason: 'not-ready' });
  await flush();
  expect(pill().phase).toBe('idle');
  expect(useApp.getState().settingsOpen).toBe('dictation');

  // Esc while preparing: gone at once.
  ctl.toggleDictation();
  await flush();
  ctl.cancelDictation();
  expect(pill().phase).toBe('idle');
});
