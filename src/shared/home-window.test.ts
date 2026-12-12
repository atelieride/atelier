import { expect, test } from 'vitest';
import { homeWindowFor } from './home-window';

// Remove › Move to …: the window a folder's things go to.

const w = (root: string, extras: string[] = []) => ({ root, extras });

test('the open window whose own folder holds it, the deepest; another window\'s extra folders never count', () => {
  const personal = w('/u/personal');
  const deeper = w('/u/personal/clients');
  const holder = w('/u/web', ['/u/personal/clients/acme']);
  expect(homeWindowFor('/u/personal/clients/acme', [personal, deeper, holder])).toBe(deeper);
  expect(homeWindowFor('/u/personal/n8n', [deeper, personal, holder])).toBe(personal);
  expect(homeWindowFor('/u/personal', [personal])).toBe(personal);
  expect(homeWindowFor('/u/personal/', [w('/u/personal/')])?.root).toBe('/u/personal/');
});

test('none holds it (its extras aside, a sibling with a longer name): null', () => {
  expect(homeWindowFor('/u/personal-old/n8n', [w('/u/personal'), w('/u/web', ['/u/personal-old/n8n'])])).toBeNull();
  expect(homeWindowFor('/u/n8n', [])).toBeNull();
});
