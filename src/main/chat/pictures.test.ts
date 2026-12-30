import { mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { toNative } from '@shared/paths';
import { expectMode, useMachinePlatform } from '../../../tests/support/platform';
import { MAX_IMAGE_BYTES } from '../clipboard-image';
import { keepPicture } from './pictures';

useMachinePlatform();

const homes: string[] = [];
const home = () => { const h = mkdtempSync(join(tmpdir(), 'chat-pictures-')); homes.push(h); return h; };
afterEach(() => { homes.length = 0; });
const bytes = (...start: (number | string)[]) => Buffer.concat([...start.map((s) => (typeof s === 'string' ? Buffer.from(s, 'latin1') : Buffer.from([s]))), Buffer.from('more of it')]);
const PNG = bytes(0x89, 'PNG\r\n', 0x1a, '\n'), JPEG = bytes(0xff, 0xd8, 0xff), GIF = bytes('GIF89a'), WEBP = bytes('RIFF', 1, 2, 3, 4, 'WEBPVP8 ');

describe('a picture that is no file', () => {
  it('is one from then on, of its own kind and only the person’s, with a path as pages write it', () => {
    const h = home();
    for (const [kind, all] of [['png', PNG], ['jpg', JPEG], ['gif', GIF], ['webp', WEBP]] as const) {
      const kept = keepPicture(h, all), path = kept && 'path' in kept ? kept.path : '';
      expect([kind, path.endsWith(`.${kind}`), path.includes('\\')]).toEqual([kind, true, false]);
      expect(readFileSync(path)).toEqual(all);
      expect(toNative(path)).toContain(join(h, 'chat', 'images'));
      expectMode(path, 0o600);
    }
    expectMode(join(h, 'chat', 'images'), 0o700);
  });

  it('anything else isn’t kept, nor one that is too large', () => {
    const h = home();
    for (const [name, all] of [['nothing', Buffer.alloc(0)], ['a page', bytes('<html>')], ['a sound', bytes('RIFF', 1, 2, 3, 4, 'WAVEfmt ')], ['half a head', PNG.subarray(0, 5)]] as const) expect([name, keepPicture(h, all)]).toEqual([name, null]);
    expect(keepPicture(h, Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]))).toEqual({ tooLarge: true });
    expect(readdirSync(h)).toEqual([]);
  });

  it('stays for a week: a message may wait that long', () => {
    const h = home(), dir = join(h, 'chat', 'images'), DAY = 86_400;
    keepPicture(h, PNG);
    const [first] = readdirSync(dir), old = 'clipboard-2026-12-01-090000-OLD.webp', other = 'notes.txt';
    for (const f of [old, other]) writeFileSync(join(dir, f), 'x');
    const at = (days: number) => Date.now() / 1000 - days * DAY;
    utimesSync(join(dir, first!), at(6), at(6));
    for (const f of [old, other]) utimesSync(join(dir, f), at(8), at(8));
    keepPicture(h, GIF);
    expect(readdirSync(dir).filter((f) => !f.endsWith('.gif')).sort()).toEqual([first, other].sort());
  });
});
