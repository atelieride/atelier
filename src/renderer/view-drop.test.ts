import { describe, expect, it } from 'vitest';
import type { SidebarViews, ViewId } from '@shared/sidebar-views';
import { dropIndex, sameViewSpot } from './view-drop';

describe('view drop', () => {
  const l: SidebarViews = { sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['changes', 'mentioned'] };

  it('gives the index moveInLayout takes, counting hidden views', () => {
    expect(dropIndex(l, 'scm', { dock: 'sidebar', before: 'files' })).toBe(1);
    expect(dropIndex(l, 'scm', { dock: 'second', before: null })).toBe(2);
    expect(dropIndex(l, 'files', { dock: 'second', before: 'changes' })).toBe(0);
    expect(dropIndex(l, 'scm', { dock: 'sidebar', before: null })).toBe(4);
  });

  it('knows a view own place', () => {
    const drawn = (dock: 'sidebar' | 'second'): ViewId[] => l[dock].filter((v) => v !== 'services');
    expect(sameViewSpot(l, 'files', { dock: 'sidebar', before: 'search' }, drawn)).toBe(true);
    expect(sameViewSpot(l, 'files', { dock: 'sidebar', before: 'files' }, drawn)).toBe(true);
    expect(sameViewSpot(l, 'files', { dock: 'sidebar', before: 'sessions' }, drawn)).toBe(false);
    expect(sameViewSpot(l, 'files', { dock: 'second', before: 'changes' }, drawn)).toBe(false);
    // search -> before scm: only a hidden Services sits between them
    expect(sameViewSpot(l, 'search', { dock: 'sidebar', before: 'scm' }, drawn)).toBe(true);
    // last drawn view lands at the end
    expect(sameViewSpot(l, 'scm', { dock: 'sidebar', before: null }, drawn)).toBe(true);
    expect(sameViewSpot(l, 'files', { dock: 'sidebar', before: null }, drawn)).toBe(false);
  });
});
