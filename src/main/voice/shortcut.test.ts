import { expect, test, vi } from 'vitest';
import { voiceShortcut } from './shortcut';

test('the real shortcut registers and releases through Electron', () => {
  const real = { register: vi.fn(() => true), unregister: vi.fn() };
  const s = voiceShortcut({ fake: false, real, log: () => {} });
  const press = () => {};
  expect(s.register('Control+Alt+M', press)).toBe(true);
  expect(real.register).toHaveBeenCalledWith('Control+Alt+M', press);
  s.unregister('Control+Alt+M');
  expect(real.unregister).toHaveBeenCalledWith('Control+Alt+M');
  real.register.mockReturnValueOnce(false);
  expect(s.register('F6', press)).toBe(false);
});

test('the recording fake never touches the system and says what it was asked, so a test can read it', () => {
  const real = { register: vi.fn(() => true), unregister: vi.fn() };
  const logs: string[] = [];
  const s = voiceShortcut({ fake: true, real, log: (m) => logs.push(m) });
  expect(s.register('Control+Alt+M', () => {})).toBe(true);
  s.unregister('Control+Alt+M');
  expect(real.register).not.toHaveBeenCalled();
  expect(real.unregister).not.toHaveBeenCalled();
  expect(logs).toEqual(['voice shortcut registered: Control+Alt+M', 'voice shortcut released: Control+Alt+M']);
});
