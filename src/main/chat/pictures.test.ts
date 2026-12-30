import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toNative } from '@shared/paths';
import { expectMode, useMachinePlatform } from '../../../tests/support/platform';
import { MAX_IMAGE_BYTES } from '../clipboard-image';
import { toOut } from '../cpath';
import { Pictures } from './pictures';

useMachinePlatform();

const homes: string[] = [];
const home = () => { const h = mkdtempSync(join(tmpdir(), 'chat-pictures-')); homes.push(h); return h; };
afterEach(() => { homes.length = 0; });
const bytes = (...start: (number | string)[]) => Buffer.concat([...start.map((s) => (typeof s === 'string' ? Buffer.from(s, 'latin1') : Buffer.from([s]))), Buffer.from('more of it')]);
const PNG = bytes(0x89, 'PNG\r\n', 0x1a, '\n'), JPEG = bytes(0xff, 0xd8, 0xff), GIF = bytes('GIF89a'), WEBP = bytes('RIFF', 1, 2, 3, 4, 'WEBPVP8 ');

describe('a picture that is no file', () => {
  it('is one from then on, of its own kind and only the person’s, with a path as pages write it', async () => {
    const h = home(), pictures = new Pictures(h);
    for (const [kind, all] of [['png', PNG], ['jpg', JPEG], ['gif', GIF], ['webp', WEBP]] as const) {
      const kept = await pictures.keep(all), path = kept && 'path' in kept ? kept.path : '';
      expect([kind, path.endsWith(`.${kind}`), path.includes('\\')]).toEqual([kind, true, false]);
      expect(readFileSync(path)).toEqual(all);
      expect(toNative(path)).toContain(join(h, 'chat', 'images'));
      expectMode(path, 0o600);
    }
    expectMode(join(h, 'chat', 'images'), 0o700);
  });

  it('anything else isn’t kept, nor one that is too large', async () => {
    const h = home(), pictures = new Pictures(h);
    for (const [name, all] of [['nothing', Buffer.alloc(0)], ['a page', bytes('<html>')], ['a sound', bytes('RIFF', 1, 2, 3, 4, 'WAVEfmt ')], ['half a head', PNG.subarray(0, 5)]] as const) expect([name, await pictures.keep(all)]).toEqual([name, null]);
    expect(await pictures.keep(Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]))).toEqual({ tooLarge: true });
    expect(readdirSync(h)).toEqual([]);
  });

  it('stays for a week, a message may wait that long: those older go as another is kept, or when asked', async () => {
    const h = home(), dir = join(h, 'chat', 'images'), DAY = 86_400, at = (days: number) => Date.now() / 1000 - days * DAY;
    const old = 'clipboard-2026-12-01-090000-OLD.webp', other = 'notes.txt', there = () => readdirSync(dir).filter((f) => !f.endsWith('.gif')).sort();
    const past = () => { for (const f of [old, other]) { writeFileSync(join(dir, f), 'x'); utimesSync(join(dir, f), at(8), at(8)); } };
    await new Pictures(h).keep(PNG);
    const [first] = readdirSync(dir), left = [first, other].sort();
    utimesSync(join(dir, first!), at(6), at(6));
    past();
    await new Pictures(h).keep(GIF);
    await vi.waitFor(() => expect(there()).toEqual(left));
    past();
    await new Pictures(h).sweep();
    expect(there()).toEqual(left);
  });

  it('but for those of a message that waits still, however long that is; and none where nobody knows which those are', async () => {
    const h = home(), dir = join(h, 'chat', 'images'), used = ['A', 'B', 'C'].map((x) => join(dir, `clipboard-2026-12-01-090000-${x}.png`));
    let waiting: ReadonlySet<string> | null = new Set([toOut(used[1]!), '/tmp/other.png']);
    const pictures = new Pictures(h, () => waiting);
    mkdirSync(dir, { recursive: true });
    for (const p of used) { writeFileSync(p, 'x'); utimesSync(p, 1, 1); }
    await pictures.sweep();
    expect(readdirSync(dir)).toEqual([basename(used[1]!)]);
    waiting = null;
    await pictures.sweep();
    expect(readdirSync(dir)).toEqual([basename(used[1]!)]);
    waiting = new Set();
    await pictures.sweep();
    expect(readdirSync(dir)).toEqual([]);
  });

  it('with none there, nothing is made for it', async () => {
    const h = home();
    await new Pictures(h).sweep();
    expect(readdirSync(h)).toEqual([]);
  });

  it('everything else goes on meanwhile, however large it is and however many are there', async () => {
    const h = home(), dir = join(h, 'chat', 'images'), pictures = new Pictures(h), large = Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES - PNG.length)]);
    /** What anything else that runs sees there while `work` is under way. */
    const meanwhile = async (work: () => Promise<unknown>) => {
      const sizes: number[] = [];
      let over = false;
      const look = () => { sizes.push(existsSync(dir) ? readdirSync(dir).reduce((all, f) => all + statSync(join(dir, f)).size, 0) : 0); if (!over) setImmediate(look); };
      setImmediate(look);
      await work();
      over = true;
      return sizes;
    };
    expect(new Set(await meanwhile(() => pictures.keep(large))).size).toBeGreaterThan(20);
    rmSync(dir, { recursive: true });
    mkdirSync(dir);
    for (let i = 0; i < 200; i++) writeFileSync(join(dir, `clipboard-2026-12-01-090000-${i}.png`), 'x');
    expect((await meanwhile(() => pictures.sweep())).length).toBeGreaterThan(200);
  });

  it('what is asked while they are being looked through is done too', async () => {
    const h = home(), pictures = new Pictures(h), dir = join(h, 'chat', 'images'), old = join(dir, 'clipboard-2026-12-01-090000-OLD.png');
    await pictures.keep(PNG);
    for (let ticks = 0; ticks < 6; ticks++) {
      void pictures.sweep();
      for (let i = 0; i < ticks; i++) await new Promise((r) => setImmediate(r));
      writeFileSync(old, 'x');
      utimesSync(old, 1, 1);
      await pictures.sweep();
      expect([ticks, readdirSync(dir)]).toEqual([ticks, [expect.stringMatching(/-[0-9A-F]{8}\.png$/)]]);
    }
  });
});
