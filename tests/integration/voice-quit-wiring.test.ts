import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// Quitting with voice mode on: the conversation holds the speech helper's lease, so it must end before the helper is
// told to quit (a quit under a lease does nothing, and nothing would ask again); and the sentences it had ElevenLabs
// speak are deleted from the account's history before the app exits.
const src = readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf8');

test('voice stops in the same will-quit handler that quits the speech helper, before it', () => {
  const handler = /app\.on\('will-quit', \(\) => \{([^}]*speechHelper\?\.quit\(\);[^}]*)\}\);/.exec(src)?.[1] ?? '';
  expect(handler).toMatch(/voice\.stop\('quit'\);[\s\S]*speechHelper\?\.quit\(\);/);
  // No other will-quit handler stops voice later, when the helper's quit has already been skipped.
  expect(src.match(/voice\.stop\('quit'\)/g)).toHaveLength(1);
});

test('the app waits for voice\'s deletions before it exits, whether or not a conversation is on', () => {
  expect(src).toMatch(/quitWaits\.add\(\(\) => voice\.quit\(\)\);/);
});

test('voice lets the speech helper go unless dictation\'s Apple engine wants it', () => {
  expect(src).toMatch(/keepHelper: \(\) => dictation\.wantsHelper\(\)/);
});
