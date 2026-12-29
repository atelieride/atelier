import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { expect, test } from 'vitest';

// The ports hub, the background work scan and the Redis clients share one `ps -A` read.
test('every reader of the process table in main goes through the shared reader', () => {
  for (const f of ['src/main/index.ts', 'src/main/redis/main-deps.ts']) {
    const src = readFileSync(join(__dirname, '../..', f), 'utf8');
    expect(src, f).toContain('sharedProcessTree()');
    expect(src, f).not.toMatch(/readProcessTree\(\)/);
  }
});

// What it read two seconds ago is too old for who is about to type in a terminal: a Claude starts in less.
test('only the chat reads it anew, before it types a command again', () => {
  const main = join(__dirname, '../../src/main'), files = (readdirSync(main, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const readers = files.map((f) => f.split(sep).join('/')).filter((f) => f !== 'procs/exec.ts' && readFileSync(join(main, f), 'utf8').includes('readProcessTree('));
  expect(readers.sort()).toEqual(['chat/below.ts', 'procs/shared-tree.ts']);
});
