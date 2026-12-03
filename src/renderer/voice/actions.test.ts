import { beforeEach, expect, test, vi } from 'vitest';

const app = vi.hoisted(() => ({ state: { voice: null as { phase: string; terminalId: string } | null, showToast: vi.fn(), settings: { voiceEnabled: true }, voiceAble: true, selectedId: 't1' } }));
vi.mock('../store', () => ({ useApp: { getState: () => app.state } }));
vi.mock('../terminal/focus', () => ({ focusTerminal: vi.fn() }));

import { toggleVoiceFor } from './actions';

type Answer = { ok: true } | { ok: false; reason: string };
let answers: ((a: Answer) => void)[] = [];
const start = vi.fn(() => new Promise<Answer>((r) => { answers.push(r); }));
const stop = vi.fn(() => Promise.resolve());

beforeEach(() => {
  answers = [];
  start.mockClear();
  stop.mockClear();
  app.state.voice = null;
  (globalThis as unknown as { window: unknown }).window = { atelier: { voice: { start, stop, offered: true } } };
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
