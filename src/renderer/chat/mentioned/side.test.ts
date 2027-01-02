import { afterEach, beforeEach, expect, test } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '@shared/settings';
import { drawnIn, secondFrontOf, secondVisible, viewShown } from '../../side-views';
import { useApp } from '../../store';
import { mentionedOn } from '../slice';

// Mentioned among the side views: there while the chat and its own switch are on.

const g = globalThis as unknown as { window?: unknown; localStorage?: unknown };
let offered = true;
beforeEach(() => {
  offered = true;
  g.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  g.window = { addEventListener: () => {}, atelier: { chat: { get offered() { return offered; } } } };
});
afterEach(() => { delete g.window; delete g.localStorage; });
const st = () => useApp.getState();
const has = (more: Partial<Settings>) => useApp.setState({ popout: null, space: 'sessions', showChanges: true, secondFront: null, settings: { ...DEFAULT_SETTINGS, ...more } });

test('it is there only while the chat is on, its switch is on, and the page has a chat', () => {
  const now = () => [mentionedOn(st()), drawnIn(st(), 'second')];
  has({ chatView: true });
  expect(now()).toEqual([true, ['changes', 'mentioned']]);
  has({ chatView: false });
  expect(now()).toEqual([false, ['changes']]);
  has({ chatView: true, chatMentioned: false });
  expect(now()).toEqual([false, ['changes']]);
  has({ chatView: true });
  offered = false;
  expect(now()).toEqual([false, ['changes']]);
});

test('hidden while it is in front, the next one is; alone in the Second sidebar, that goes too; both come back with it', () => {
  has({ chatView: true });
  useApp.setState({ secondFront: 'mentioned' });
  expect([secondFrontOf(st()), viewShown(st(), 'mentioned')]).toEqual(['mentioned', true]);
  useApp.setState({ settings: { ...st().settings, chatMentioned: false } });
  expect([secondFrontOf(st()), viewShown(st(), 'mentioned')]).toEqual(['changes', false]);
  useApp.setState({ settings: { ...st().settings, sidebarViews: { sidebar: ['sessions', 'files', 'search', 'services', 'scm', 'changes'], second: ['mentioned'] } } });
  expect(secondVisible(st())).toBe(false);
  useApp.setState({ settings: { ...st().settings, chatMentioned: true } });
  expect([secondVisible(st()), secondFrontOf(st())]).toEqual([true, 'mentioned']);
});
