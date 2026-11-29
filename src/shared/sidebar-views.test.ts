import { describe, expect, test } from 'vitest';
import {
  DEFAULT_SIDEBAR_VIEWS,
  drawnViews,
  isSidebarViews,
  moveInLayout,
  normalizeSidebarViews,
  sameViews,
  shiftInLayout,
  VIEW_IDS,
  dockOf,
  alwaysDrawn,
  isViewId,
  type SidebarViews,
} from './sidebar-views';

describe('sidebar views', () => {
  test('default is today', () => {
    expect(DEFAULT_SIDEBAR_VIEWS).toEqual({ sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['changes'] });
    expect(VIEW_IDS).toEqual(['sessions', 'files', 'search', 'services', 'scm', 'changes']);
  });

  test('view ids and the always-drawn rule', () => {
    expect(isViewId('scm')).toBe(true);
    expect(isViewId('nope')).toBe(false);
    expect(isViewId(3)).toBe(false);
    expect(VIEW_IDS.filter((v) => !alwaysDrawn(v))).toEqual(['services']);
  });

  test('normalize keeps a valid arrangement', () => {
    const l = { sidebar: ['sessions', 'files'], second: ['changes', 'scm', 'search', 'services'] };
    expect(normalizeSidebarViews(l)).toEqual(l);
  });

  describe('normalize repairs', () => {
    test.each([[null], ['x'], [{}], [{ sidebar: 3 }], [[]], [{ sidebar: [], second: 'a' }]])('%j gives the default', (raw) => {
      expect(normalizeSidebarViews(raw)).toEqual(DEFAULT_SIDEBAR_VIEWS);
    });

    test('unknown ids and duplicates are dropped, first kept', () => {
      const got = normalizeSidebarViews({ sidebar: ['sessions', 'nope', 'sessions'], second: ['changes'] });
      expect(got.sidebar.filter((v) => v === 'sessions')).toHaveLength(1);
      expect(isSidebarViews(got)).toBe(true);
    });

    test('a missing id goes in its default dock, before the first later id there', () => {
      expect(normalizeSidebarViews({ sidebar: ['sessions', 'scm'], second: ['changes'] }).sidebar).toEqual(['sessions', 'files', 'search', 'services', 'scm']);
    });

    test('a missing changes goes to the end of second', () => {
      const got = normalizeSidebarViews({ sidebar: ['sessions', 'files', 'search', 'services'], second: ['scm'] });
      expect(got).toEqual({ sidebar: ['sessions', 'files', 'search', 'services'], second: ['scm', 'changes'] });
    });

    test('an id in both docks stays in the sidebar', () => {
      const got = normalizeSidebarViews({ sidebar: ['sessions', 'files', 'search', 'services', 'scm'], second: ['files', 'changes'] });
      expect(got).toEqual(DEFAULT_SIDEBAR_VIEWS);
    });
  });

  test('normalize keeps an always-drawn view in the Sidebar', () => {
    const a = normalizeSidebarViews({ sidebar: ['services'], second: ['sessions', 'files', 'search', 'scm', 'changes'] });
    expect(a.sidebar).toEqual(['sessions', 'services']);
    expect(a.second).not.toContain('sessions');
    const b = normalizeSidebarViews({ sidebar: [], second: [...VIEW_IDS] });
    expect(b.sidebar[0]).toBe('sessions');
    expect(isSidebarViews(b)).toBe(true);
  });

  test('isSidebarViews', () => {
    expect(isSidebarViews(DEFAULT_SIDEBAR_VIEWS)).toBe(true);
    expect(isSidebarViews({ sidebar: ['sessions', 'files'], second: ['changes', 'scm', 'search', 'services'] })).toBe(true);
    expect(isSidebarViews({ sidebar: ['sessions', 'sessions', 'files', 'search', 'services', 'scm'], second: ['changes'] })).toBe(false);
    expect(isSidebarViews({ sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes'] })).toBe(false);
    expect(isSidebarViews({ ...DEFAULT_SIDEBAR_VIEWS, extra: 1 })).toBe(false);
    expect(isSidebarViews({ sidebar: ['services'], second: ['sessions', 'files', 'search', 'scm', 'changes'] })).toBe(false);
    for (const v of [null, undefined, 3, 'x', [], {}, { sidebar: 1, second: 2 }]) expect(isSidebarViews(v)).toBe(false);
  });

  test('dockOf and drawnViews', () => {
    expect(dockOf(DEFAULT_SIDEBAR_VIEWS, 'changes')).toBe('second');
    expect(dockOf(DEFAULT_SIDEBAR_VIEWS, 'files')).toBe('sidebar');
    expect(drawnViews(DEFAULT_SIDEBAR_VIEWS, 'sidebar', { services: false })).toEqual(['sessions', 'files', 'search', 'scm']);
    expect(drawnViews(DEFAULT_SIDEBAR_VIEWS, 'sidebar', { services: true })).toEqual(DEFAULT_SIDEBAR_VIEWS.sidebar);
  });

  describe('moveInLayout', () => {
    test('moves to another dock at an index, or appends', () => {
      const at = moveInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', 'second', 1);
      expect(at).toEqual({ ok: true, layout: { sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'scm'] } });
      const end = moveInLayout(DEFAULT_SIDEBAR_VIEWS, 'files', 'second');
      expect(end.ok && end.layout.second).toEqual(['changes', 'files']);
    });

    test('reorders inside its own dock with an index', () => {
      const r = moveInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', 'sidebar', 0);
      expect(r.ok && r.layout.sidebar).toEqual(['scm', 'sessions', 'files', 'search', 'services']);
    });

    test('refuses to take the last always-drawn view out of the Sidebar', () => {
      const l = { sidebar: ['sessions', 'services'], second: ['files', 'search', 'scm', 'changes'] } as const;
      expect(moveInLayout({ sidebar: [...l.sidebar], second: [...l.second] }, 'sessions', 'second')).toEqual({ ok: false, reason: 'last-view' });
      const only = { sidebar: ['sessions'], second: ['files', 'search', 'services', 'scm', 'changes'] } as const;
      expect(moveInLayout({ sidebar: [...only.sidebar], second: [...only.second] }, 'sessions', 'second')).toEqual({ ok: false, reason: 'last-view' });
    });

    test('clamps an index out of range', () => {
      const hi = moveInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', 'second', 99);
      expect(hi.ok && hi.layout.second).toEqual(['changes', 'scm']);
      const lo = moveInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', 'second', -5);
      expect(lo.ok && lo.layout.second).toEqual(['scm', 'changes']);
    });

    test('allowed with Services left behind beside an always-drawn view', () => {
      const r = moveInLayout({ sidebar: ['sessions', 'services', 'files'], second: ['search', 'scm', 'changes'] }, 'files', 'second');
      expect(r).toEqual({ ok: true, layout: { sidebar: ['sessions', 'services'], second: ['search', 'scm', 'changes', 'files'] } });
    });

    test('does not mutate its input', () => {
      const copy = structuredClone(DEFAULT_SIDEBAR_VIEWS);
      moveInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', 'second');
      expect(DEFAULT_SIDEBAR_VIEWS).toEqual(copy);
    });
  });

  test('shiftInLayout', () => {
    expect(shiftInLayout(DEFAULT_SIDEBAR_VIEWS, 'files', -1).sidebar).toEqual(['files', 'sessions', 'search', 'services', 'scm']);
    expect(shiftInLayout(DEFAULT_SIDEBAR_VIEWS, 'sessions', -1)).toBe(DEFAULT_SIDEBAR_VIEWS);
    expect(shiftInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', 1)).toBe(DEFAULT_SIDEBAR_VIEWS);
  });

  test('shiftInLayout in the Second sidebar: left and right among its views, nothing past its ends', () => {
    const l = { sidebar: ['sessions', 'files', 'search'], second: ['changes', 'services', 'scm'] } as SidebarViews;
    expect(shiftInLayout(l, 'scm', -1).second).toEqual(['changes', 'scm', 'services']);
    expect(shiftInLayout(l, 'changes', 1).second).toEqual(['services', 'changes', 'scm']);
    expect(shiftInLayout(l, 'changes', -1)).toBe(l);
    expect(shiftInLayout(l, 'scm', 1)).toBe(l);
    // Services not drawn: stepped over there too.
    expect(shiftInLayout(l, 'scm', -1, { services: false }).second).toEqual(['scm', 'changes', 'services']);
  });

  test('shiftInLayout with a view the arrangement lacks: the same arrangement', () => {
    const l = { sidebar: ['sessions', 'files'], second: ['changes'] } as SidebarViews;
    expect(shiftInLayout(l, 'scm', -1)).toBe(l);
    expect(shiftInLayout(l, 'scm', 1)).toBe(l);
  });

  test('shiftInLayout steps over a Services that is not drawn', () => {
    const off = { services: false };
    expect(shiftInLayout(DEFAULT_SIDEBAR_VIEWS, 'search', 1, off).sidebar).toEqual(['sessions', 'files', 'services', 'scm', 'search']);
    expect(shiftInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', -1, off).sidebar).toEqual(['sessions', 'files', 'scm', 'search', 'services']);
    expect(shiftInLayout(DEFAULT_SIDEBAR_VIEWS, 'scm', 1, off)).toBe(DEFAULT_SIDEBAR_VIEWS);
    expect(shiftInLayout(DEFAULT_SIDEBAR_VIEWS, 'sessions', -1, off)).toBe(DEFAULT_SIDEBAR_VIEWS);
  });

  test('sameViews', () => {
    expect(sameViews(DEFAULT_SIDEBAR_VIEWS, structuredClone(DEFAULT_SIDEBAR_VIEWS))).toBe(true);
    expect(sameViews(DEFAULT_SIDEBAR_VIEWS, { sidebar: ['files'], second: [] })).toBe(false);
  });
});
