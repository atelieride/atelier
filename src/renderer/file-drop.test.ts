import { expect, test } from 'vitest';
import { dropWhere, finderDrag } from './file-drop';

test('only a drag of Finder files counts; drags that start in Atelier (tree rows) never do', () => {
  expect(finderDrag(['Files'])).toBe(true);
  expect(finderDrag(['Files', 'text/uri-list'])).toBe(true);
  expect(finderDrag(['Files', 'text/x-atelier-path'])).toBe(false);
  expect(finderDrag(['text/plain'])).toBe(false);
  expect(finderDrag([])).toBe(false);
});

test('a drop on the Files view says so (a folder there is offered to the window); anywhere else it doesn\'t', () => {
  const at = (inFiles: boolean) => ({ closest: (sel: string) => (sel === '[data-view="files"]' && inFiles ? {} : null) });
  expect(dropWhere(at(true))).toEqual({ onFiles: true });
  expect(dropWhere(at(false))).toBeUndefined();
  expect(dropWhere(null)).toBeUndefined();
  expect(dropWhere({})).toBeUndefined();
});
