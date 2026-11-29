import { describe, expect, it } from 'vitest';
import type { SidebarViews } from '@shared/sidebar-views';
import { dropTargetAt, refusedDrop, type DropZones, type Rect } from './view-drop-zones';

const rect = (left: number, top: number, right: number, bottom: number): Rect => ({ left, top, right, bottom });

const zones = (over: Partial<DropZones> = {}): DropZones => ({
  bar: {
    rect: rect(0, 0, 40, 600),
    items: [
      { view: 'sessions', rect: rect(0, 0, 40, 40) },
      { view: 'files', rect: rect(0, 40, 40, 80) },
      { view: 'search', rect: rect(0, 80, 40, 120) },
    ],
  },
  sidebar: rect(40, 0, 300, 600),
  tabs: {
    rect: rect(600, 0, 840, 30),
    items: [
      { view: 'changes', rect: rect(600, 0, 680, 30) },
      { view: 'scm', rect: rect(680, 0, 760, 30) },
      { view: 'files', rect: rect(760, 0, 840, 30) },
    ],
  },
  second: rect(600, 0, 900, 600),
  ...over,
});

describe('view drop zones', () => {
  it('targets the activity bar icon whose middle the pointer has not passed', () => {
    expect(dropTargetAt({ x: 20, y: 30 }, zones())).toEqual({ dock: 'sidebar', before: 'files' });
    expect(dropTargetAt({ x: 20, y: 15 }, zones())).toEqual({ dock: 'sidebar', before: 'sessions' });
  });

  it('ends the Sidebar views below the last icon of the bar', () => {
    expect(dropTargetAt({ x: 20, y: 300 }, zones())).toEqual({ dock: 'sidebar', before: null });
  });

  it('ends the Sidebar views anywhere in its body', () => {
    expect(dropTargetAt({ x: 100, y: 100 }, zones())).toEqual({ dock: 'sidebar', before: null });
  });

  it('targets the tab by its horizontal middle', () => {
    expect(dropTargetAt({ x: 700, y: 10 }, zones())).toEqual({ dock: 'second', before: 'scm' });
    expect(dropTargetAt({ x: 740, y: 10 }, zones())).toEqual({ dock: 'second', before: 'files' });
    expect(dropTargetAt({ x: 830, y: 10 }, zones())).toEqual({ dock: 'second', before: null });
  });

  it('ends the second views inside its body but outside the tab row', () => {
    expect(dropTargetAt({ x: 700, y: 300 }, zones())).toEqual({ dock: 'second', before: null });
  });

  it('finds nothing in the work area', () => {
    expect(dropTargetAt({ x: 400, y: 300 }, zones())).toBeNull();
  });

  it('copes with missing zones', () => {
    expect(dropTargetAt({ x: 20, y: 20 }, { bar: null, sidebar: null, tabs: null, second: null })).toBeNull();
  });

  it('refuses taking the last always-drawn view out of the Sidebar', () => {
    const m: SidebarViews = { sidebar: ['sessions', 'services'], second: ['files', 'search', 'scm', 'changes'] };
    expect(refusedDrop(m, 'sessions', { dock: 'second', before: null })).toBe(true);
    expect(refusedDrop(m, 'sessions', { dock: 'sidebar', before: 'services' })).toBe(false);
  });
});
