import { join } from 'node:path';
import { systemVersionAtLeast } from '@shared/update-feed';

const NAME = 'atelier-speech';

/** Apple's on-device recognizer needs macOS 26 or later. */
export function speechSupported(platform: NodeJS.Platform, systemVersion: string): boolean {
  return platform === 'darwin' && systemVersionAtLeast(systemVersion, '26.0');
}

/** The helper's binary: a test override, the packaged app's own, or the build folder in development. Null: none. */
export function findSpeechHelper(o: { testBin?: string; resourcesPath: string; devBinDir: string; exists: (p: string) => boolean }): string | null {
  if (o.testBin && o.exists(o.testBin)) return o.testBin;
  for (const p of [join(o.resourcesPath, 'bin', NAME), join(o.devBinDir, NAME)]) if (o.exists(p)) return p;
  return null;
}

/**
 * The helper live dictation uses and whether this Mac has the recognizer. A test's fake helper wins and always counts
 * as supported. A test that turns speech off (`off`) gets none: dictation stays on whisper and the real helper, which
 * would ask macOS about the installed languages, never starts. Otherwise the real lookup.
 */
export function speechSetup(o: {
  testBin?: string; off: boolean; platform: NodeJS.Platform; systemVersion: string;
  resourcesPath: string; devBinDir: string; exists: (p: string) => boolean;
}): { bin: string | null; supported: boolean } {
  if (!o.testBin && o.off) return { bin: null, supported: false };
  return { bin: findSpeechHelper(o), supported: !!o.testBin || speechSupported(o.platform, o.systemVersion) };
}
