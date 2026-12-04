import { beforeEach, expect, test, vi } from 'vitest';

const app = vi.hoisted(() => ({ state: { voice: null as { phase: string; terminalId: string } | null, showToast: vi.fn(), setSettingsOpen: vi.fn(), settings: { voiceEnabled: true }, voiceAble: true, selectedId: 't1' } }));
vi.mock('../store', () => ({ useApp: { getState: () => app.state } }));
vi.mock('../terminal/focus', () => ({ focusTerminal: vi.fn() }));

import { MUTE_KEYS, removeVoiceKey, toggleVoiceFor } from './actions';
import { tvoice } from '../i18n/voice';

type Answer = { ok: true } | { ok: false; reason: string };
let answers: ((a: Answer) => void)[] = [];
const start = vi.fn(() => new Promise<Answer>((r) => { answers.push(r); }));
const stop = vi.fn(() => Promise.resolve());
const removeKey = vi.fn(() => Promise.resolve());

beforeEach(() => {
  answers = [];
  start.mockClear();
  stop.mockClear();
  removeKey.mockReset();
  app.state.voice = null;
  app.state.showToast.mockClear();
  app.state.setSettingsOpen.mockClear();
  (globalThis as unknown as { window: unknown }).window = { atelier: { voice: { start, stop, removeKey, offered: true } } };
});

test('a second toggle while a start is still on its way is ignored: one start, never a stop', async () => {
  const first = toggleVoiceFor('t1');
  void toggleVoiceFor('t1');
  await Promise.resolve();
  expect(start).toHaveBeenCalledTimes(1);
  for (const a of answers) a({ ok: true });
  await first;
  expect(stop).not.toHaveBeenCalled();
  // Once it has answered, the button works again.
  app.state.voice = { phase: 'listening', terminalId: 't1' };
  await toggleVoiceFor('t1');
  expect(stop).toHaveBeenCalledTimes(1);
});

test('a start that fails or throws frees the button too', async () => {
  const first = toggleVoiceFor('t1');
  answers[0]!({ ok: false, reason: 'failed' });
  await first;
  start.mockImplementationOnce(() => Promise.reject(new Error('gone')));
  await toggleVoiceFor('t2');
  const third = toggleVoiceFor('t1');
  expect(start).toHaveBeenCalledTimes(3);
  answers[1]!({ ok: true });
  await third;
});

test('a first use that needs a step in Settings opens Settings › Voice, where the missing step is', async () => {
  const first = toggleVoiceFor('t1');
  answers[0]!({ ok: false, reason: 'setup' });
  await first;
  expect(app.state.setSettingsOpen).toHaveBeenCalledWith('voice');
  expect(app.state.showToast).not.toHaveBeenCalled();
});

test('a key that cannot be removed says so; one removed says nothing', async () => {
  removeKey.mockResolvedValueOnce(undefined);
  expect(await removeVoiceKey()).toBe(true);
  expect(app.state.showToast).not.toHaveBeenCalled();
  removeKey.mockRejectedValueOnce(new Error('keychain'));
  expect(await removeVoiceKey()).toBe(false);
  expect(app.state.showToast).toHaveBeenCalledWith(tvoice.set.keyRemoveFailed);
});

test('with the mute shortcut off, the tips name only the view\'s own M key', () => {
  expect(MUTE_KEYS.off).toBeNull();
  expect(tvoice.muteTip(MUTE_KEYS.off)).not.toMatch(/anywhere/);
  expect(tvoice.unmuteTip(MUTE_KEYS.off)).not.toMatch(/anywhere/);
  expect(tvoice.muteTip(MUTE_KEYS['ctrl-alt-m'])).toMatch(/⌃⌥M anywhere/);
});

test('on a session whose voice is on a phone, the toggle takes the voice to this Mac instead of stopping it', async () => {
  app.state.voice = { phase: 'listening', terminalId: 't1', device: { name: 'FR' } } as typeof app.state.voice;
  const taking = toggleVoiceFor('t1');
  await Promise.resolve();
  expect(start).toHaveBeenCalledWith('t1');
  expect(stop).not.toHaveBeenCalled();
  for (const a of answers) a({ ok: true });
  await taking;
});
