import { describe, expect, test } from 'vitest';
import { choiceKey, cwdLabel, folderChoices, relativeCwd, truncateLeft } from './folders';

describe('relativeCwd', () => {
  test('a subfolder of the root, with a trailing slash', () => {
    expect(relativeCwd('/p/api', '/p', '/p')).toBe('api/');
    expect(relativeCwd('/p/apps/web/', '/p', '/p')).toBe('apps/web/');
  });
  test('the root itself and folders outside it have no label', () => {
    expect(relativeCwd('/p', '/p', '/p')).toBeNull();
    expect(relativeCwd('/p/', '/p', '/p')).toBeNull();
    expect(relativeCwd('/other', '/p', '/p')).toBeNull();
    expect(relativeCwd('/p-twin/api', '/p', '/p')).toBeNull();
    expect(relativeCwd(null, '/p', '/p')).toBeNull();
    expect(relativeCwd('/p/api', null, null)).toBeNull();
  });
  test('Claude reports the real path: relative to the real root too', () => {
    expect(relativeCwd('/private/var/p/api', '/var/p', '/private/var/p')).toBe('api/');
    expect(relativeCwd('/private/var/p', '/var/p', '/private/var/p')).toBeNull();
  });
});

describe('truncateLeft', () => {
  test('short labels stay whole', () => {
    expect(truncateLeft('api/', 18)).toBe('api/');
    expect(truncateLeft('apps/web/', 9)).toBe('apps/web/');
  });
  test('long labels keep their end, cut at a folder boundary when possible', () => {
    expect(truncateLeft('packages/frontend/apps/web/', 18)).toBe('…/apps/web/');
    expect(truncateLeft('a/very-long-folder-name-here/', 18)).toBe('…folder-name-here/');
    expect(truncateLeft('a/very-long-folder-name-here/', 18)).toHaveLength(18);
  });
});

describe('folderChoices', () => {
  // The folder index's folders (main lists the ones between too); an empty one is a folder like any other.
  const folders = ['docs', 'docs/guide', 'api', 'api/src', 'api/.github', 'web', 'web/app', 'web/node_modules', 'web/node_modules/x', 'web/.git']
    .map((rel) => ({ rel }));
  const repos = [{ root: '/r/web', branch: 'main' }, { root: '/r/api', branch: null }, { root: '/elsewhere', branch: 'x' }];

  test('root first, then repos, then the other folders; ignored ones are left out', () => {
    const out = folderChoices({ folders, repos, root: '/u/r', realRoot: '/r', name: 'r' });
    expect(out.map((c) => c.label)).toEqual(['r', 'api/', 'web/', 'api/.github/', 'api/src/', 'docs/', 'docs/guide/', 'web/app/']);
    expect(out[0]).toEqual({ path: '/u/r', rel: '', label: 'r', hint: './', repo: false });
    // Paths use the window's spelling of the root (a link stays a link).
    expect(out.find((c) => c.rel === 'web')).toEqual({ path: '/u/r/web', rel: 'web', label: 'web/', hint: 'main', repo: true });
    expect(out.find((c) => c.rel === 'api')?.hint).toBe('repo');
    expect(out.find((c) => c.rel === 'docs')?.hint).toBe('');
  });
  test('a project that is a repo: only the root, marked as a repo', () => {
    const out = folderChoices({ folders: [], repos: [{ root: '/r', branch: 'dev' }], root: '/r', realRoot: '/r', name: 'r' });
    expect(out).toEqual([{ path: '/r', rel: '', label: 'r', hint: './', repo: true }]);
  });
  test('a folder alone brings the folders above it', () => {
    const out = folderChoices({ folders: [{ rel: 'a/b/c' }], repos: [], root: '/r', realRoot: '/r', name: 'r' });
    expect(out.map((c) => c.rel)).toEqual(['', 'a', 'a/b', 'a/b/c']);
  });
});

describe('folderChoices with extra folders', () => {
  const n8n = { path: '/w/n8n', realPath: '/real/n8n', name: 'n8n', color: 3 };
  const api = { path: '/w/api', realPath: '/w/api', name: 'api', color: 5 };
  // The folder index: the window's folders as before, an extra folder's with its root (as the window keeps it).
  const folders = [{ rel: 'docs' }, { rel: 'workflows', root: '/w/n8n' }, { rel: 'workflows/sub', root: '/w/n8n' }, { rel: 'src', root: '/w/api' }, { rel: 'x', root: '/w/gone' }];
  const repos = [{ root: '/real/n8n', branch: 'main' }, { root: '/elsewhere/web', branch: null }];

  test('grouped by folder: the window\'s first, then each extra folder in the window\'s order, its own root first', () => {
    const out = folderChoices({ folders, repos, root: '/r', realRoot: '/r', name: 'r', extras: [n8n, api] });
    expect(out.map((c) => [c.root ?? null, c.rel, c.label])).toEqual([
      [null, '', 'r'], [null, 'docs', 'docs/'],
      ['/w/n8n', '', 'n8n'], ['/w/n8n', 'workflows', 'workflows/'], ['/w/n8n', 'workflows/sub', 'workflows/sub/'],
      ['/w/api', '', 'api'], ['/w/api', 'src', 'src/']
    ]);
    // An extra folder's own root names its path and its root, never the window's bare '' (a session would start there).
    expect(out[2]).toEqual({ path: '/w/n8n', rel: '', label: 'n8n', hint: './', repo: true, root: '/w/n8n', group: 'n8n' });
    expect(out[3]).toEqual({ path: '/w/n8n/workflows', rel: 'workflows', label: 'workflows/', hint: '', repo: false, root: '/w/n8n', group: 'n8n' });
    // The window's own choices are as they were.
    expect(out[0]).toEqual({ path: '/r', rel: '', label: 'r', hint: './', repo: false });
  });

  test('without the extra folders (automations stay on the window\'s folder): the window\'s own only', () => {
    const out = folderChoices({ folders, repos, root: '/r', realRoot: '/r', name: 'r' });
    expect(out.map((c) => c.rel)).toEqual(['', 'docs']);
    expect(out.every((c) => c.root === undefined)).toBe(true);
  });

  test('a missing extra folder offers nothing', () => {
    const out = folderChoices({ folders, repos, root: '/r', realRoot: '/r', name: 'r', extras: [{ ...n8n, missing: true }, api] });
    expect(out.map((c) => c.root ?? null)).toEqual([null, null, '/w/api', '/w/api']);
  });

  test('choiceKey: the window\'s folders as before ("./", "api/"), an extra folder\'s under its name', () => {
    const out = folderChoices({ folders, repos, root: '/r', realRoot: '/r', name: 'r', extras: [n8n] });
    expect(out.map(choiceKey)).toEqual(['./', 'docs/', 'n8n/', 'n8n/workflows/', 'n8n/workflows/sub/']);
  });
});

test('cwdLabel: a subfolder of the project as relativeCwd says; an extra folder by its name, then the path inside it', () => {
  const project = { root: '/p', realRoot: '/private/p' };
  const n8n = { path: '/w/n8n', realPath: '/w/n8n', name: 'n8n', color: 3 };
  expect(cwdLabel('/p/api', project, [n8n])).toBe('api/');
  expect(cwdLabel('/private/p/api', project, [n8n])).toBe('api/');
  expect(cwdLabel('/p', project, [n8n])).toBeNull();
  expect(cwdLabel('/w/n8n', project, [n8n])).toBe('n8n');
  expect(cwdLabel('/w/n8n/sub', project, [n8n])).toBe('n8n/sub');
  expect(cwdLabel('/elsewhere', project, [n8n])).toBeNull();
  expect(cwdLabel(null, project, [n8n])).toBeNull();
});
