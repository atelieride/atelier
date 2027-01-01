import type { Attribution } from '@shared/attribution';
import type { RepoStatus } from '@shared/git';
import { expect, test } from 'vitest';
import { reviewFor } from './changes';

const repo = (root: string, ...rels: string[]): RepoStatus => ({
  root, name: root.split('/').at(-1)!, branch: 'main', changes: rels.map((rel) => ({ path: `${root}/${rel}`, rel, kind: 'M', added: 1, removed: 0 }))
}) as unknown as RepoStatus;
const by = (terminalId: string, ...paths: string[]) => paths.map((path) => ({ path, terminalId, title: terminalId, color: 'violet', sessionId: 's', at: 1 }) as unknown as Attribution);
const window_ = { project: { root: '/var/shop', realRoot: '/private/var/shop' } as never, folders: [] };
const shop = '/private/var/shop';

test('what a turn changed is reviewed with the rest of what its session changed', () => {
  const s = { ...window_, repos: [repo(shop, 'src/a.ts', 'src/b.ts', 'src/c.ts')], attributions: by('t1', `${shop}/src/b.ts`, `${shop}/src/c.ts`) };
  expect(reviewFor([`${shop}/src/b.ts`], 't1', s)).toEqual({ scope: 't1', at: `${shop}/src/b.ts` });
  // Beginning with the first one there, whatever was changed first.
  expect(reviewFor([`${shop}/src/c.ts`, `${shop}/src/b.ts`], 't1', s)).toEqual({ scope: 't1', at: `${shop}/src/b.ts` });
  // A path the way the person opened the project is that same file.
  expect(reviewFor(['/var/shop/src/c.ts'], 't1', s)).toEqual({ scope: 't1', at: `${shop}/src/c.ts` });
});

test('or with everything, where that has more of it: a session is told by its terminal, and may go on in another one', () => {
  const s = { ...window_, repos: [repo(shop, 'src/a.ts', 'src/b.ts')], attributions: by('t1', `${shop}/src/b.ts`) };
  expect(reviewFor([`${shop}/src/a.ts`, `${shop}/src/b.ts`], 't1', s)).toEqual({ scope: 'all', at: `${shop}/src/a.ts` });
  expect(reviewFor([`${shop}/src/b.ts`], 't2', s)).toEqual({ scope: 'all', at: `${shop}/src/b.ts` });
});

test('what was committed since, or was never followed, isn’t there; of the others it goes to the one that is', () => {
  const s = { ...window_, repos: [repo(shop, 'src/b.ts')], attributions: by('t1', `${shop}/src/b.ts`, `${shop}/src/gone.ts`) };
  expect(reviewFor([`${shop}/src/gone.ts`], 't1', s)).toBeNull();
  expect(reviewFor(['/somewhere/else.ts'], 't1', s)).toBeNull();
  expect(reviewFor([], 't1', s)).toBeNull();
  expect(reviewFor([`${shop}/src/gone.ts`, `${shop}/src/b.ts`], 't1', s)).toEqual({ scope: 't1', at: `${shop}/src/b.ts` });
  expect(reviewFor([`${shop}/src/b.ts`], 't1', { ...s, repos: [] })).toBeNull();
});

test('one that was given another name since is found by the one it had', () => {
  const its = repo(shop, 'src/a.ts', 'src/total.ts'), old = `${shop}/src/sum.ts`;
  Object.assign(its.changes[1]!, { kind: 'R', origRel: 'src/sum.ts' });
  const s = { ...window_, repos: [its], attributions: by('t1', old) };
  expect(reviewFor([old], 't1', s)).toEqual({ scope: 'all', at: `${shop}/src/total.ts` });
  // Another file has that name now: it is that one.
  its.changes.push({ ...its.changes[0]!, path: old, rel: 'src/sum.ts' });
  expect(reviewFor([old], 't1', s)).toEqual({ scope: 't1', at: old });
});

test('a worktree’s files are among them', () => {
  const tree = '/private/var/shop-fix', s = { ...window_, repos: [repo(shop, 'src/a.ts'), repo(tree, 'src/a.ts')], attributions: [] };
  expect(reviewFor([`${tree}/src/a.ts`], 't1', s)).toEqual({ scope: 'all', at: `${tree}/src/a.ts` });
});
