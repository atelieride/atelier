import { afterEach, expect, test, vi } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { useApp } from '../store';
import { openFileAt } from './files';

const g = globalThis as { window?: unknown };
afterEach(() => { delete g.window; resetPlatformForTests(); });

test('Windows: a file out of the project is asked for as Atelier writes its path, once the project doesn’t have it', async () => {
  initPlatform('win32');
  const files = { resolve: vi.fn(async () => null), claudeTemp: { open: vi.fn(async () => null) }, outside: { open: vi.fn(async () => ({ path: 'C:/notes/a.txt', rel: 'C:/notes/a.txt' })) } };
  g.window = { atelier: { files } };
  const openFile = vi.fn(), was = useApp.getState();
  useApp.setState({ openFile, readPast: vi.fn() } as never);
  try { await openFileAt('C:\\notes\\a.txt', 'C:/shop', 3); } finally { useApp.setState({ openFile: was.openFile, readPast: was.readPast }); }
  expect(files.resolve).toHaveBeenCalledWith('C:\\notes\\a.txt', 'C:/shop');
  expect([files.claudeTemp.open.mock.calls, files.outside.open.mock.calls]).toEqual([[['C:/notes/a.txt']], [['C:/notes/a.txt']]]);
  expect(openFile).toHaveBeenCalledWith('C:/notes/a.txt', 'C:/notes/a.txt', 3, undefined, { preview: true });
});
