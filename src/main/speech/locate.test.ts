import { join } from 'node:path';
import { expect, test } from 'vitest';
import { findSpeechHelper, speechSupported } from './locate';

test('Apple\'s recognizer is for macOS 26 and later only', () => {
  expect(speechSupported('darwin', '26.0')).toBe(true);
  expect(speechSupported('darwin', '27.1')).toBe(true);
  expect(speechSupported('darwin', '15.6')).toBe(false);
  expect(speechSupported('win32', '26.0')).toBe(false);
});

test('the helper is found in the test override, then the app resources, then the dev build folder', () => {
  const res = join('r', 'bin', 'atelier-speech');
  const dev = join('d', 'atelier-speech');
  const base = { resourcesPath: 'r', devBinDir: 'd' };
  expect(findSpeechHelper({ ...base, testBin: '/t/fake', exists: () => true })).toBe('/t/fake');
  expect(findSpeechHelper({ ...base, testBin: '/t/fake', exists: (p) => p !== '/t/fake' })).toBe(res);
  expect(findSpeechHelper({ ...base, exists: (p) => p === dev })).toBe(dev);
  expect(findSpeechHelper({ ...base, exists: () => false })).toBeNull();
});
