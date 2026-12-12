import { describe, expect, test } from 'vitest';
import type { FolderInfo } from '@shared/folders';
import type { TerminalInfo } from '@shared/protocol';
import { inUse, useOf, type FolderUseState } from './folder-use';
import type { Workspace } from './workspaces';

const n8n: FolderInfo = { path: '/w/n8n', realPath: '/real/n8n', name: 'n8n', color: 3 };
const web: FolderInfo = { path: '/w/web', realPath: '/w/web', name: 'web', color: 5 };

const term = (id: string, cwd: string, sessionCwd?: string): TerminalInfo => ({
  id, projectRoot: '/p', cwd, title: id, name: null, color: '#fff', foreground: sessionCwd ? 'claude' : 'zsh', createdAt: 0,
  session: sessionCwd ? { sessionId: id, state: 'idle', title: null, activity: null, contextPct: null, unread: false, updatedAt: 0, cwd: sessionCwd } : null
} as TerminalInfo);
const place = (id: string, folder: string | null, parent?: string): Workspace => ({ id, name: id.toUpperCase(), color: 1, folder, order: [], active: null, layout: null, ...(parent ? { parent } : {}) });

function state(over: Partial<FolderUseState> = {}): FolderUseState {
  return {
    folders: [n8n, web],
    terminals: [
      term('s1', '/p', '/real/n8n/flows'), // a session started in the window's folder, working in n8n now
      term('s2', '/w/n8n', '/p/src'), // started in n8n, working in the window's folder now
      term('t1', '/w/n8n/flows'),
      term('t2', '/p'),
      term('t3', '/w/web'),
      term('t4', '/w/n8n') // closing: no longer counts
    ],
    closing: { t4: true },
    ws: { list: [place('a', null), place('b', '/w/n8n/flows'), place('c', null, 'b'), place('d', '/real/n8n'), place('e', '/p/x'), place('f', '/w/web')] },
    openFiles: [{ path: '/real/n8n/a.md' }, { path: '/p/b.md' }, { path: '/w/n8n/flows/c.json' }, { path: '/w/web/d.md' }],
    dirty: { '/real/n8n/a.md': true, '/p/b.md': true },
    ...over
  };
}

describe('useOf: what uses an extra folder of the window', () => {
  test('sessions and terminals working in it now, workspaces starting there with their activities, its open files and the unsaved ones', () => {
    expect(useOf(state(), n8n)).toEqual({
      sessions: ['s1'], terminals: ['t1'], places: ['b', 'c', 'd'], tabs: ['/real/n8n/a.md', '/w/n8n/flows/c.json'], unsaved: ['/real/n8n/a.md']
    });
  });

  test('the window\'s own folder and the other extra folders\' things never count', () => {
    expect(useOf(state(), web)).toEqual({ sessions: [], terminals: ['t3'], places: ['f'], tabs: ['/w/web/d.md'], unsaved: [] });
  });

  test('nothing there: not in use; workspaces kept while they are off still count', () => {
    const idle = state({ terminals: [term('t2', '/p')], openFiles: [{ path: '/p/b.md' }], ws: null });
    expect(inUse(useOf(idle, n8n))).toBe(false);
    // The workspaces as kept, whether they are on or off.
    const off = state({ terminals: [], openFiles: [], ws: { list: [place('a', null), place('b', '/w/n8n')] } });
    expect(useOf(off, n8n).places).toEqual(['b']);
    expect(inUse(useOf(off, n8n))).toBe(true);
  });
});
