import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { DEFAULT_SIDEBAR_VIEWS } from '@shared/sidebar-views';
import { useApp } from './store';
import { sideViewMenu } from './side-view-menu';

// The menu on a view's icon (Sidebar) or tab (Second sidebar): where it can go, and when it can't.

const g = globalThis as { window?: unknown; localStorage?: unknown };
let had: unknown;
let hadStorage: unknown;
beforeAll(() => {
  had = g.window;
  hadStorage = g.localStorage;
  g.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  g.window = { addEventListener: () => {}, atelier: {} };
});
afterAll(() => { g.window = had; g.localStorage = hadStorage; });

const arrange = (sidebarViews: { sidebar: never[] | string[]; second: string[] }) =>
  useApp.setState({ settings: { ...useApp.getState().settings, sidebarViews: sidebarViews as never, showServices: false } });
const item = (items: ReturnType<typeof sideViewMenu>, id: string) => items.find((i) => i !== 'sep' && i.id === id) as Exclude<(typeof items)[number], 'sep'>;

describe('sideViewMenu', () => {
  test('in the Sidebar: move across, up, down, then reset, each with its icon', () => {
    arrange(DEFAULT_SIDEBAR_VIEWS);
    const items = sideViewMenu('scm', 'sidebar');
    expect(items.map((i) => (i === 'sep' ? 'sep' : i.label))).toEqual(['Move to Second Sidebar', 'Move Up', 'Move Down', 'sep', 'Reset Sidebar Layout']);
    expect(items.map((i) => (i === 'sep' ? 'sep' : i.id))).toEqual(['move-other', 'move-up', 'move-down', 'sep', 'reset']);
    expect(items.map((i) => (i === 'sep' ? 'sep' : i.icon))).toEqual(['secondSidebar', 'chevronUp', 'chevronDown', 'sep', 'restart']);
  });

  test('Reset: nothing to put back at the default; offered once the arrangement differs', () => {
    arrange(DEFAULT_SIDEBAR_VIEWS);
    expect(item(sideViewMenu('scm', 'sidebar'), 'reset').disabled).toBe(true);
    arrange({ sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'scm'] });
    expect(item(sideViewMenu('scm', 'second'), 'reset').disabled).toBe(false);
  });

  test('Move Up is disabled for the first view, Move Down for the last', () => {
    arrange(DEFAULT_SIDEBAR_VIEWS);
    expect(item(sideViewMenu('sessions', 'sidebar'), 'move-up').disabled).toBe(true);
    expect(item(sideViewMenu('sessions', 'sidebar'), 'move-down').disabled).toBeFalsy();
    expect(item(sideViewMenu('scm', 'sidebar'), 'move-down').disabled).toBe(true);
  });

  test('with Services not drawn, the ends are the drawn views', () => {
    arrange(DEFAULT_SIDEBAR_VIEWS);
    expect(item(sideViewMenu('scm', 'sidebar'), 'move-down').disabled).toBe(true);
    expect(item(sideViewMenu('scm', 'sidebar'), 'move-up').disabled).toBeFalsy();
    expect(item(sideViewMenu('search', 'sidebar'), 'move-down').disabled).toBeFalsy();
  });

  test('the last view the Sidebar always draws cannot leave it', () => {
    arrange({ sidebar: ['sessions', 'services'], second: ['files', 'search', 'scm', 'changes'] });
    const move = item(sideViewMenu('sessions', 'sidebar'), 'move-other');
    expect(move.disabled).toBe(true);
    expect(move.tip).toBe('The sidebar needs at least one view besides Services');
    expect(item(sideViewMenu('services', 'sidebar'), 'move-other').disabled).toBeFalsy();
  });

  test('in the Second sidebar: Sidebar, Left and Right', () => {
    arrange({ sidebar: ['sessions', 'files', 'search', 'services'], second: ['changes', 'scm'] });
    const items = sideViewMenu('scm', 'second');
    expect(items.map((i) => (i === 'sep' ? 'sep' : i.label))).toEqual(['Move to Sidebar', 'Move Left', 'Move Right', 'sep', 'Reset Sidebar Layout']);
    expect(items.map((i) => (i === 'sep' ? 'sep' : i.icon))).toEqual(['sidebar', 'chevronLeft', 'chevron', 'sep', 'restart']);
    expect(item(sideViewMenu('changes', 'second'), 'move-up').disabled).toBe(true);
  });
});
