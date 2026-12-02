// Builds atelier-speech (native/atelier-speech/*.swift), the helper that runs Apple's on-device speech recognizer, into
// vendor/bin, where the app and the packer find it. Part of `npm run build`: one swiftc call, skipped while the binary
// is newer than every source, and skipped with one line off macOS or without a macOS 26 SDK (SpeechAnalyzer starts
// there; the app then keeps whisper dictation).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SPEECH_DIR = join(ROOT, 'native', 'atelier-speech');
export const SPEECH_BINARY = join(ROOT, 'vendor', 'bin', 'atelier-speech');

/** The helper's Swift sources, in a stable order. */
export function speechSources() {
  return readdirSync(SPEECH_DIR).filter((n) => n.endsWith('.swift')).sort().map((n) => join(SPEECH_DIR, n));
}

/**
 * swiftc's argv (run through xcrun). The target is macOS 26 whatever the app's own minimum: the speech APIs start
 * there, and main never starts the helper on an older system.
 */
export function swiftcArgs(sources, out) {
  return ['swiftc', '-O', '-parse-as-library', '-swift-version', '6', '-target', 'arm64-apple-macos26.0', ...sources, '-o', out];
}

/** An SDK version string (`xcrun --show-sdk-version`) that has SpeechAnalyzer: 26 or later. */
export function sdkSupportsSpeech(sdkVersion) {
  const major = Number.parseInt(String(sdkVersion).split('.')[0] ?? '', 10);
  return Number.isFinite(major) && major >= 26;
}

/**
 * The binary is missing or older than one of the sources or of `also`: other paths whose change means a rebuild (this
 * script, and the sources' folder, whose time moves when a source is deleted, added or renamed).
 */
export function needsSpeechBuild(bin, sources, also = []) {
  if (!existsSync(bin)) return true;
  const built = statSync(bin).mtimeMs;
  return [...sources, ...also].some((s) => statSync(s).mtimeMs > built);
}

/** The environment without a deployment target: the explicit -target decides, not a value left in the shell. */
function swiftEnv() {
  const env = { ...process.env };
  delete env.MACOSX_DEPLOYMENT_TARGET;
  return env;
}

/** Compiles the helper to `out` (atomically: a concurrent reader never sees half a binary). */
export function compileSpeech(out) {
  mkdirSync(dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  try {
    execFileSync('/usr/bin/xcrun', swiftcArgs(speechSources(), tmp), { stdio: 'inherit', env: swiftEnv() });
    renameSync(tmp, out);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function sdkVersion() {
  try {
    return execFileSync('/usr/bin/xcrun', ['--show-sdk-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

function main() {
  if (process.platform !== 'darwin') {
    console.log('atelier-speech: skipped (macOS only)');
    return;
  }
  const sdk = sdkVersion();
  if (!sdkSupportsSpeech(sdk)) {
    console.log(`atelier-speech: skipped (needs the macOS 26 SDK or later, found ${sdk || 'none'}; dictation keeps whisper)`);
    return;
  }
  if (!needsSpeechBuild(SPEECH_BINARY, speechSources(), [fileURLToPath(import.meta.url), SPEECH_DIR])) return;
  compileSpeech(SPEECH_BINARY);
  console.log(`atelier-speech ready: ${SPEECH_BINARY}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
