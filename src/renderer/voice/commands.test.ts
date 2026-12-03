import { expect, test, vi } from 'vitest';
import type { VoiceView } from '@shared/api';

vi.mock('./actions', () => ({ stopVoice: vi.fn(), talkSelected: vi.fn(), toggleMute: vi.fn() }));

import { voiceItems } from './commands';

const live = (terminalId: string) => ({ phase: 'listening', terminalId, title: 'api', muted: false }) as unknown as VoiceView;
const term = (id: string) => ({ id, title: id === 't1' ? 'api' : 'web', session: {} });

test('talking to the selected session is offered while no conversation is live there', () => {
  expect(voiceItems(term('t1'), null, '⌘⌥V').map((i) => i.key)).toEqual(['voice-talk']);
  expect(voiceItems(term('t2'), live('t1'), '⌘⌥V').map((i) => i.key)).toEqual(['voice-talk', 'voice-stop', 'voice-mute']);
});

test('live on the selected session, the palette offers Stop and Mute, never a Talk that would stop it', () => {
  expect(voiceItems(term('t1'), live('t1'), '⌘⌥V').map((i) => i.key)).toEqual(['voice-stop', 'voice-mute']);
});
