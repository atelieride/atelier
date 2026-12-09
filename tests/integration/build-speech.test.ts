import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';
// @ts-expect-error: untyped .mjs script
import { SPEECH_BINARY, SPEECH_DIR, needsSpeechBuild, sdkSupportsSpeech, speechSources, swiftcArgs } from '../../scripts/build-speech.mjs';

const root = join(__dirname, '..', '..');

// Swift 6 language mode, optimised, built for Apple silicon on macOS 26: SpeechAnalyzer exists only from there, so the
// helper's minimum system is 26 whatever the app's own minimum is (main never starts it below 26).
test('swiftc is called with Swift 6, -O, as a library with @main, for arm64 macOS 26', () => {
  expect(swiftcArgs(['a.swift', 'b.swift'], '/out/atelier-speech')).toEqual([
    'swiftc', '-O', '-parse-as-library', '-swift-version', '6', '-target', 'arm64-apple-macos26.0',
    'a.swift', 'b.swift', '-o', '/out/atelier-speech'
  ]);
});

test('the helper needs a macOS 26 SDK or later', () => {
  expect(sdkSupportsSpeech('26.0')).toBe(true);
  expect(sdkSupportsSpeech('26.1')).toBe(true);
  expect(sdkSupportsSpeech('27.2')).toBe(true);
  expect(sdkSupportsSpeech('15.5')).toBe(false);
  expect(sdkSupportsSpeech('')).toBe(false);
  expect(sdkSupportsSpeech('garbage')).toBe(false);
});

test('rebuilds only if the binary is missing or older than any source', () => {
  const d = mkdtempSync(join(tmpdir(), 'atl-bs-'));
  const a = join(d, 'a.swift'); const b = join(d, 'b.swift'); const bin = join(d, 'bin');
  writeFileSync(a, 'x'); writeFileSync(b, 'y');
  expect(needsSpeechBuild(bin, [a, b])).toBe(true);
  writeFileSync(bin, 'z');
  utimesSync(a, 1000, 1000); utimesSync(b, 1000, 1000); utimesSync(bin, 2000, 2000);
  expect(needsSpeechBuild(bin, [a, b])).toBe(false);
  utimesSync(b, 3000, 3000);
  expect(needsSpeechBuild(bin, [a, b])).toBe(true);
});

test('also rebuilds when the build script is newer than the binary, or a source was deleted or added', () => {
  const d = mkdtempSync(join(tmpdir(), 'atl-bs-'));
  const a = join(d, 'a.swift'); const b = join(d, 'b.swift'); const bin = join(d, 'bin'); const script = join(d, 'build.mjs');
  for (const f of [a, b, script]) writeFileSync(f, 'x');
  writeFileSync(bin, 'z');
  const old = (f: string) => utimesSync(f, 1000, 1000);
  for (const f of [a, b, script]) old(f);
  utimesSync(bin, 2000, 2000);
  // The folder's own time is what a deletion or an addition moves: it counts as much as a file.
  utimesSync(d, 1000, 1000);
  expect(needsSpeechBuild(bin, [a, b], [script, d])).toBe(false);
  utimesSync(script, 3000, 3000);
  expect(needsSpeechBuild(bin, [a, b], [script, d])).toBe(true);
  old(script);
  expect(needsSpeechBuild(bin, [a, b], [script, d])).toBe(false);
  rmSync(b);
  expect(needsSpeechBuild(bin, [a], [script, d])).toBe(true);
  // Without the extras the old rule holds.
  expect(needsSpeechBuild(bin, [a])).toBe(false);
});

test('the build checks its own script and the sources folder, not only the sources', () => {
  const src = readFileSync(join(root, 'scripts', 'build-speech.mjs'), 'utf8');
  expect(src).toMatch(/needsSpeechBuild\(SPEECH_BINARY, speechSources\(\), \[[^\]]*SPEECH_DIR[^\]]*\]\)/);
  expect(src).toContain('fileURLToPath(import.meta.url)');
});

test('the helper is built from the Swift sources in native/atelier-speech into vendor/bin', () => {
  expect(relative(root, SPEECH_DIR)).toBe(join('native', 'atelier-speech'));
  expect(relative(root, SPEECH_BINARY)).toBe(join('vendor', 'bin', 'atelier-speech'));
  const names = speechSources().map((p: string) => relative(SPEECH_DIR, p));
  expect(names).toEqual(['Assets.swift', 'Capture.swift', 'Devices.swift', 'Endpoint.swift', 'EndpointVectors.swift', 'Playback.swift', 'Recognizer.swift', 'SelfTest.swift', 'UtteranceBook.swift', 'Wire.swift', 'main.swift']);
  for (const p of speechSources()) expect(existsSync(p)).toBe(true);
});
