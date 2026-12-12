import { afterEach, describe, expect, test } from 'vitest';
import { initPlatform, resetPlatformForTests } from './platform';
import { MAX_EXTRA_FOLDERS, normalizeFolders } from './folders';

afterEach(() => resetPlatformForTests());

describe('normalizeFolders', () => {
  test('keeps each window’s extra folders with their colors, in order', () => {
    const raw = { '/p': [{ path: '/x', color: 3 }, { path: '/y', color: 12 }] };
    expect(normalizeFolders(raw)).toEqual(raw);
  });

  test('anything but a map of lists is nothing', () => {
    for (const raw of [null, undefined, 1, 'x', [], [{ path: '/x', color: 1 }]]) expect(normalizeFolders(raw)).toEqual({});
  });

  test('a bad entry goes alone: the window’s other folders and the other windows stay', () => {
    const raw = {
      '/p': [
        { path: '/ok', color: 1 },
        { path: 'relative', color: 2 },
        { path: '/zero', color: 0 },
        { path: '/thirteen', color: 13 },
        { path: '/half', color: 1.5 },
        { path: 42, color: 1 },
        null,
        'x',
        { path: '/also', color: 4 }
      ],
      relative: [{ path: '/q', color: 1 }],
      '/notlist': { path: '/q', color: 1 },
      '/other': [{ path: '/z', color: 5 }]
    };
    expect(normalizeFolders(raw)).toEqual({ '/p': [{ path: '/ok', color: 1 }, { path: '/also', color: 4 }], '/other': [{ path: '/z', color: 5 }] });
  });

  test('a folder listed twice, one inside another, the primary itself, inside it or holding it: only the first stays', () => {
    const raw = {
      '/w/p': [
        { path: '/x', color: 1 },
        { path: '/x/', color: 2 },
        { path: '/x', color: 3 },
        { path: '/x/sub', color: 4 },
        { path: '/w/p', color: 5 },
        { path: '/w/p/src', color: 6 },
        { path: '/w', color: 7 },
        { path: '/', color: 8 },
        { path: '/y', color: 9 }
      ]
    };
    expect(normalizeFolders(raw)).toEqual({ '/w/p': [{ path: '/x', color: 1 }, { path: '/y', color: 9 }] });
  });

  test('a later folder holding an earlier one is dropped too: the first one kept decides', () => {
    expect(normalizeFolders({ '/p': [{ path: '/a/b', color: 1 }, { path: '/a', color: 2 }] })).toEqual({ '/p': [{ path: '/a/b', color: 1 }] });
  });

  test(`at most ${MAX_EXTRA_FOLDERS} extra folders per window`, () => {
    const list = Array.from({ length: MAX_EXTRA_FOLDERS + 3 }, (_, i) => ({ path: `/f${i}`, color: 1 }));
    const out = normalizeFolders({ '/p': list })['/p']!;
    expect(out).toHaveLength(MAX_EXTRA_FOLDERS);
    expect(out.at(-1)!.path).toBe(`/f${MAX_EXTRA_FOLDERS - 1}`);
  });

  test('a window left with no valid folder is left out', () => {
    expect(normalizeFolders({ '/p': [], '/q': [{ path: 'x', color: 1 }] })).toEqual({});
  });

  test('Windows: drive letters and either separator, compared in any case, kept in the canonical spelling', () => {
    initPlatform('win32');
    const raw = {
      'c:\\Work\\p': [
        { path: 'D:\\Data\\n8n', color: 2 },
        { path: 'd:/data/N8N', color: 3 },
        { path: 'C:/work/P/src', color: 4 },
        { path: '/posix', color: 5 },
        { path: 'E:\\Other', color: 6 }
      ]
    };
    expect(normalizeFolders(raw)).toEqual({ 'C:/Work/p': [{ path: 'D:/Data/n8n', color: 2 }, { path: 'E:/Other', color: 6 }] });
  });
});
