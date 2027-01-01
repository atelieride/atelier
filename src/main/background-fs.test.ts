import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { realHubFs } from './background-fs';

test('a file is told from another by its number as it is: on Windows it has more digits than a number here can hold', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atl-hub-fs-')), file = join(dir, 'a.output');
  try {
    writeFileSync(file, 'abc');
    expect(await realHubFs.stat(file)).toEqual({ size: 3, ino: statSync(file, { bigint: true }).ino });
    expect([await realHubFs.stat(dir), await realHubFs.stat(join(dir, 'b.output'))]).toEqual([null, null]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
