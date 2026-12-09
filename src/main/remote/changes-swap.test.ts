// A changed file swapped for another between the moment a phone's diff looks at it and the moment it opens it: the
// look is made to swap it, so the open's own checks are what keeps the other file unread.
import { mkdtempSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, vi } from 'vitest';
import { posixTest, useMachinePlatform } from '../../../tests/support/platform';
import { openChangeFile, readChangeFile } from './changes';

const swap = vi.hoisted(() => ({ after: null as null | (() => void) }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  const lstat = (async (...args: Parameters<typeof real.lstat>) => {
    const looked = await real.lstat(...args);
    const after = swap.after;
    swap.after = null;
    after?.();
    return looked;
  }) as typeof real.lstat;
  return { ...real, default: { ...real, lstat }, lstat };
});

useMachinePlatform();

const folder = () => realpathSync(mkdtempSync(join(tmpdir(), 'atl-changes-swap-')));

// POSIX: on Windows a rename over a file another handle holds (an antivirus scan of the file just written) fails.
posixTest('a file swapped for another right after it was looked at is not read: what the open holds must be the file looked at', async () => {
  const root = folder();
  writeFileSync(join(root, 'notes.txt'), 'looked at\n');
  writeFileSync(join(root, 'other.txt'), 'SWAPPED IN\n');
  swap.after = () => renameSync(join(root, 'other.txt'), join(root, 'notes.txt'));
  expect(await readChangeFile(root, 'notes.txt')).toEqual({ text: null, binary: true });
  // Looked at again, the file there now reads.
  expect(await readChangeFile(root, 'notes.txt')).toEqual({ text: 'SWAPPED IN\n' });
});

// POSIX: Windows has no O_NOFOLLOW (openNoFollow checks the handle against the name there).
posixTest('a changed file is never opened through a link, even one swapped in after the look', async () => {
  const root = folder();
  const outside = folder();
  writeFileSync(join(outside, 'secret.txt'), 'TOP SECRET\n');
  symlinkSync(join(outside, 'secret.txt'), join(root, 'link.txt'));
  await expect(openChangeFile(join(root, 'link.txt'))).rejects.toMatchObject({ code: expect.stringMatching(/^(ELOOP|EMLINK)$/) });
  writeFileSync(join(root, 'notes.txt'), 'looked at\n');
  swap.after = () => renameSync(join(root, 'link.txt'), join(root, 'notes.txt'));
  expect(await readChangeFile(root, 'notes.txt')).toEqual({ text: null, binary: true });
});
