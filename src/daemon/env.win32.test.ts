import { afterEach, beforeEach, expect, test } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { buildTerminalEnv, inherited } from './env';

// A terminal's environment on Windows: variable names in any case (`Path`), `;` lists. The spelling the system gave
// stays (a second `PATH` beside `Path` would leave the child guessing).

beforeEach(() => { initPlatform('win32'); });
afterEach(() => { resetPlatformForTests(); });

test('Path keeps its spelling and loses other terminals’ shims, split on ;', () => {
  const env = buildTerminalEnv({ Path: 'C:\\Users\\x\\AppData\\Local\\Temp\\cmux-cli-shims\\A;C:\\Windows\\system32;;C:\\Tools' }, {});
  expect(env.Path).toBe('C:\\Windows\\system32;C:\\Tools');
  expect(env.PATH).toBeUndefined();
});

test('dropped variables are dropped in any case', () => {
  expect(inherited('Electron_Run_As_Node')).toBe(false);
  expect(inherited('nodefaultcurrentdirectoryinexepath')).toBe(false);
  expect(inherited('ClaudeCode')).toBe(false);
  expect(inherited('UserProfile')).toBe(true);
  const env = buildTerminalEnv({ Git_Editor: 'true', ComSpec: 'C:\\Windows\\system32\\cmd.exe' }, {});
  expect(env.Git_Editor).toBeUndefined();
  expect(env.ComSpec).toBe('C:\\Windows\\system32\\cmd.exe');
});

// Claude Code guesses from its terminal how many lines a wheel event is worth, 3 on Windows Terminal: Atelier sends an
// event for each line.
test('Claude Code takes a wheel event for one line, unless the user chose a speed', () => {
  expect(buildTerminalEnv({}, {}).CLAUDE_CODE_SCROLL_SPEED).toBe('1');
  expect(buildTerminalEnv({ CLAUDE_CODE_SCROLL_SPEED: '4' }, {}).CLAUDE_CODE_SCROLL_SPEED).toBe('4');
  const own = buildTerminalEnv({ Claude_Code_Scroll_Speed: '4' }, {});
  expect(own.Claude_Code_Scroll_Speed).toBe('4');
  expect(own.CLAUDE_CODE_SCROLL_SPEED).toBeUndefined();
});

test('Atelier started from Windows Terminal: its variables stay there, or programs take Atelier for it', () => {
  expect(inherited('WT_SESSION')).toBe(false);
  expect(inherited('WT_PROFILE_ID')).toBe(false);
});
