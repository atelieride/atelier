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
