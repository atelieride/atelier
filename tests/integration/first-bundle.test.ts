import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

// Every window loads its first bundle before it draws anything, so what comes with a click stays out of it: of the chat,
// that may be off, it holds what says that there is one, and the way there. Its view, its words and its styles come when
// they are first wanted; and so do the git sheets.

const ROOT = resolve(__dirname, '../..');
/** An import that is there from the start, and what it takes of it: a type is nothing, and one in parentheses comes later. */
const IMPORT = /^(?:import|export)\s+(?!type\b)(?:([^'";]*?)\s*from\s*)?['"]([^'"]+)['"]/gm;
const isValue = (names: string | undefined): boolean => !names || !/^\{[^}]*\}$/.test(names) || names.slice(1, -1).split(',').some((n) => n.trim() !== '' && !n.trim().startsWith('type '));

function found(from: string, spec: string): string | null {
  const base = spec.startsWith('@shared/') ? resolve(ROOT, 'src/shared', spec.slice('@shared/'.length)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null;
  return base && ([base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((f) => /\.(?:tsx?|css|json)$/.test(f) && existsSync(f)) ?? null);
}

/** What `entry` takes with it, itself included. */
function reached(entry: string): string[] {
  const seen = new Set<string>(), left = [resolve(ROOT, entry)];
  for (let f = left.pop(); f; f = left.pop()) {
    if (seen.has(f)) continue;
    seen.add(f);
    if (/\.tsx?$/.test(f)) for (const [, names, spec] of readFileSync(f, 'utf8').matchAll(IMPORT)) { const next = isValue(names) ? found(f, spec!) : null; if (next) left.push(next); }
  }
  return [...seen].map((f) => relative(ROOT, f).replaceAll('\\', '/'));
}

const all = reached('src/renderer/main.tsx');
const first = (which: RegExp): string[] => all.filter((f) => which.test(f)).sort();

test('it is the app\'s: what everyone sees first is in it', () => {
  expect(all).toEqual(expect.arrayContaining(['src/renderer/App.tsx', 'src/renderer/store.ts', 'src/renderer/layout.css', 'src/shared/settings.ts']));
});

test('of the chat it holds what says that there is one and where it goes', () => {
  expect(first(/\bchat\b/)).toEqual(['src/renderer/chat/faces.ts', 'src/renderer/chat/mount.tsx', 'src/renderer/chat/slice.ts']);
});

test('of the git sheets, their place, and the one whose words the commit bar says too', () => {
  expect(first(/^src\/renderer\/git\/\w*Sheets?\.tsx$/)).toEqual(['src/renderer/git/CommitAllSheet.tsx', 'src/renderer/git/GitSheets.tsx']);
});
