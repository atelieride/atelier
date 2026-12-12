import { describe, expect, test } from 'vitest';
import { folderChip } from './folder-chip';

const n8n = { path: '/w/n8n', realPath: '/w/n8n', name: 'n8n', color: 3 };
const tools = { path: '/var/tools', realPath: '/private/var/tools', name: 'tools', color: 5 };

describe('folderChip', () => {
  test('a path in an extra folder wears that folder: its name, color and path', () => {
    expect(folderChip([n8n, tools], '/w/n8n/docs/auth.md')).toEqual({ name: 'n8n', parent: null, color: 3, path: '/w/n8n' });
    expect(folderChip([n8n, tools], '/w/n8n')).toEqual({ name: 'n8n', parent: null, color: 3, path: '/w/n8n' });
    // By its real path too (git and the statuses name it so).
    expect(folderChip([n8n, tools], '/private/var/tools/a')).toEqual({ name: 'tools', parent: null, color: 5, path: '/var/tools' });
  });

  test('the window\'s own folder and places outside carry none', () => {
    expect(folderChip([n8n], '/p/src/a.ts')).toBeNull();
    expect(folderChip([], '/w/n8n/a')).toBeNull();
    expect(folderChip([n8n], null)).toBeNull();
    expect(folderChip([n8n], '/w/n8n-old/a')).toBeNull();
  });

  test('two extra folders of one name tell themselves apart by the folder holding each', () => {
    const a = { path: '/w/client-a/api', realPath: '/w/client-a/api', name: 'api', color: 2 };
    const b = { path: '/w/client-b/api', realPath: '/w/client-b/api', name: 'api', color: 4 };
    expect(folderChip([a, b], '/w/client-a/api/x')).toEqual({ name: 'api', parent: 'client-a', color: 2, path: '/w/client-a/api' });
    expect(folderChip([a, b], '/w/client-b/api')).toEqual({ name: 'api', parent: 'client-b', color: 4, path: '/w/client-b/api' });
  });

  test('a recolored folder\'s chip takes the new color', () => {
    expect(folderChip([{ ...n8n, color: 9 }], '/w/n8n/a')?.color).toBe(9);
  });
});
