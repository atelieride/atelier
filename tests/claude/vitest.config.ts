import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// `npm run check:claude`: Atelier's side of a session beside the Claude Code installed on this Mac, with a home made up
// for it and its model on this computer (model.ts). Not part of `npm test`: it says what a new version changes.
const root = resolve(__dirname, '../..');
export default defineConfig({
  root,
  resolve: { alias: { '@shared': resolve(root, 'src/shared') } },
  test: { environment: 'node', include: ['tests/claude/**/*.test.ts'], testTimeout: 90_000, hookTimeout: 90_000, pool: 'forks', fileParallelism: false, globalSetup: ['tests/support/global-temp-root.ts'] }
});
