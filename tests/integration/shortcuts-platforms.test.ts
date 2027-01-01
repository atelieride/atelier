import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { buildShortcuts } from '../../src/renderer/shortcuts';
import { withVoiceMute } from '../../src/renderer/voice/keyboard-row';

// Settings › Keyboard: rows backed by a menu accelerator are generated from it. On macOS the
// list must stay exactly what it was: tests/fixtures/shortcuts-darwin.json is the list as it was before generating.

test('macOS: the list is byte for byte the one the app had', () => {
  const before = JSON.parse(readFileSync('tests/fixtures/shortcuts-darwin.json', 'utf8')) as unknown;
  expect(buildShortcuts('darwin')).toEqual(before);
});

test('Windows: the Windows keymap, never a Mac glyph; rows Windows has no use for are gone', () => {
  const win = buildShortcuts('win32').flatMap((g) => g.items);
  const find = (label: string) => win.find((i) => i.label === label)?.keys;
  expect(find('New Claude session')).toBe('Ctrl+Shift+N');
  expect(find('Resume a session')).toBe('Shift+Alt+N');
  expect(find('Find in file')).toBe('Ctrl+F');
  // Find in the terminal: the terminal-first rule, Ctrl+F stays ^F for the program.
  expect(find('Find in the terminal (Enter older match, Shift+Enter newer)')).toBe('Ctrl+Shift+F');
  expect(find('Previous or next command (Atelier-profile terminals, command blocks on)')).toBe('Ctrl+↑ Ctrl+↓');
  expect(find('To your message before or after (from the field, while it is empty)')).toBe('Alt+↑ Alt+↓');
  expect(find('Go to tab (⌘9: last)') ?? find('Go to tab (Ctrl+9: last)')).toBe('Ctrl+1…9');
  // macOS-only: ⌘←/⌘→ to the line's ends (Home and End on Windows), the Services view (hidden there).
  expect(win.some((i) => /Start or end of the line/.test(i.label))).toBe(false);
  expect(win.some((i) => /Services/.test(i.label))).toBe(false);
  // Ask: Ctrl+Shift+I, as in the menu.
  expect(find('Ask about the focused session (read-only)')).toBe('Ctrl+Shift+I');
  // Databases: Ctrl+Shift+B as on macOS, like Docker's and Redis's; the palette's ⌘⏎ is
  // Ctrl+Enter.
  expect(find('Databases (read-only PostgreSQL: tables, structure, activity)')).toBe('Ctrl+Shift+B');
  expect(find('On a table in the palette: open it as a kept tab (Enter: a preview)')).toBe('Ctrl+Enter');
  // Find in Files: Shift+Alt+F as in the menu (Ctrl+Shift+F is the terminal's find); its F4 keys spelled out.
  expect(find('Find in files')).toBe('Shift+Alt+F');
  expect(find('Next / previous search result')).toBe('F4 · Shift+F4');
  // The sidebar: Ctrl+B is the terminal's, Ctrl+Shift+B Databases'.
  expect(find('Sidebar (also: click the view in front in the activity bar)')).toBe('Shift+Alt+B');
  for (const i of win) expect(`${i.keys} ${i.label}`, i.label).not.toMatch(/[⌘⌥⇧⌃⏎↵↩]/);
  // Windows' own places, as in the menu.
  expect(find('Reveal in File Explorer (a terminal: the folder it is in now)')).toBe('Shift+Alt+R');
  for (const i of win) expect(i.label).not.toMatch(/\b(Finder|Trash|Dock|macOS)\b/);
});

test('Settings › Keyboard shows the voice mute shortcut chosen in Settings › Voice, and says so when it is off', () => {
  const muteRow = (groups: ReturnType<typeof buildShortcuts>) => groups.flatMap((g) => g.items).find((i) => /^Mute or unmute the microphone while talking/.test(i.label));
  const mac = buildShortcuts('darwin');
  expect(muteRow(withVoiceMute(mac, 'f6'))?.keys).toBe('F6');
  expect(muteRow(withVoiceMute(mac, 'ctrl-alt-shift-m'))?.keys).toBe('⌃⌥⇧M');
  const off = muteRow(withVoiceMute(mac, 'off'));
  expect(off?.keys).toBe('Off');
  expect(off?.label).toMatch(/no shortcut/i);
  // The list itself is left as it was.
  expect(muteRow(mac)?.keys).toBe('⌃⌥M');
  // Windows has no voice mode: nothing to change.
  expect(withVoiceMute(buildShortcuts('win32'), 'f6')).toEqual(buildShortcuts('win32'));
});
