import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { SEARCH_LIMITS, type SearchEvent, type SearchFile, type SearchLine, type SearchRequest } from '@shared/search';

const dirty = vi.hoisted(() => ({ docs: new Map<string, string>() }));
const app = vi.hoisted(() => ({ openSearchResult: vi.fn(), folders: [] as { path: string; realPath: string; name: string; color: number }[] }));
vi.mock('../store', () => ({ useApp: { getState: () => ({ ...app, project: { root: '/p', realRoot: '/p' } }) } }));
vi.mock('../editor/savers', () => ({
  dirtyPaths: () => [...dirty.docs.keys()],
  handoffOf: (p: string) => (dirty.docs.has(p) ? { state: { doc: dirty.docs.get(p) } } : undefined)
}));

import { forgetSearchHistory, useSearch } from './store';
import { buildRows, fileKey, folderKey, matchKey } from './model';
import { hasSearchResults, selectionSeed, stepSearchResult } from './open';

const g = globalThis as { window?: unknown; localStorage?: unknown };
let had: unknown;
let hadStorage: unknown;
let started: SearchRequest[];
let stopped: number[];
let emit: (e: SearchEvent) => void;
let startImpl: (r: SearchRequest) => Promise<void>;

beforeAll(() => {
  had = g.window;
  hadStorage = g.localStorage;
  const saved = new Map<string, string>();
  g.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) };
  g.window = {
    atelier: {
      search: {
        start: (r: SearchRequest) => { started.push(r); return startImpl(r); },
        stop: (id: number) => { stopped.push(id); return Promise.resolve(); },
        onEvent: (cb: (e: SearchEvent) => void) => { emit = cb; return () => {}; }
      }
    }
  };
});
afterAll(() => { g.window = had; g.localStorage = hadStorage; });

const st = () => useSearch.getState();
const ln = (line: number): SearchLine => ({ line, text: 'token', start: 0, ranges: [[0, 5]], cutStart: false, cutEnd: false });
const file = (rel: string, n = 1): SearchFile => ({ path: `/p/${rel}`, rel, size: 5, lines: Array.from({ length: n }, (_, i) => ln(i + 1)) });
const cur = () => st().searchId;
const done = (extra: Partial<Extract<SearchEvent, { kind: 'done' }>> = {}): SearchEvent => ({ kind: 'done', searchId: cur(), searched: 1, total: 1, skipped: [], limitHit: false, fileCap: null, stopped: false, ...extra });
const batch = (files: SearchFile[], id = cur()): SearchEvent => ({ kind: 'batch', searchId: id, files, searched: files.length, total: 10 });

beforeEach(() => {
  vi.useFakeTimers();
  started = [];
  stopped = [];
  dirty.docs.clear();
  startImpl = () => Promise.resolve();
  g.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  useSearch.getState().clear();
  useSearch.getState().setQuery('');
  started = [];
  stopped = [];
  useSearch.setState({ include: '', exclude: '', includeIgnored: false, within: null, spec: { query: '', matchCase: false, wholeWord: false, regex: false } });
});
afterEach(() => { vi.useRealTimers(); });

test('typing runs the search 250 ms after the last key, Enter at once', () => {
  st().setQuery('t');
  st().setQuery('to');
  vi.advanceTimersByTime(249);
  expect(started).toHaveLength(0);
  vi.advanceTimersByTime(1);
  expect(started).toHaveLength(1);
  expect(started[0]).toMatchObject({ query: 'to', include: '', exclude: '', includeIgnored: false });
  expect(st().phase).toBe('running');
  st().setQuery('tok');
  st().run();
  expect(started).toHaveLength(2);
  vi.advanceTimersByTime(500);
  expect(started).toHaveLength(2);
});

test('an empty query clears the results and starts nothing', () => {
  st().setQuery('a');
  st().run();
  emit(batch([file('a.ts')]));
  st().setQuery('');
  vi.advanceTimersByTime(500);
  expect(started).toHaveLength(1);
  expect(st().files).toEqual([]);
  expect(st().phase).toBe('idle');
  expect(stopped).toEqual([started[0]!.searchId]);
});

test('a query that cannot match (an invalid regular expression, a line break) starts nothing and stops the search before it', () => {
  st().setQuery('token');
  st().run();
  emit(batch([file('a.ts')]));
  st().setSpec({ regex: true });
  expect(started).toHaveLength(2);
  st().setQuery('readSession(token');
  vi.advanceTimersByTime(500);
  st().run();
  expect(started).toHaveLength(2);
  expect(stopped).toContain(started[1]!.searchId);
  expect(st()).toMatchObject({ searchId: 0, phase: 'idle', files: [] });
  expect(st().spec.query).toBe('readSession(token');
  st().setSpec({ regex: false });
  expect(started).toHaveLength(3);
  st().setQuery('a\\nb');
  vi.advanceTimersByTime(500);
  expect(started).toHaveLength(3);
  expect(st().phase).toBe('idle');
});

test('a batch that collapses nothing keeps the collapsed set, and one with progress alone keeps the files too', () => {
  st().setQuery('token');
  st().run();
  const collapsed = st().collapsed;
  emit(batch([file('a.ts', 3)]));
  expect(st().collapsed).toBe(collapsed);
  const files = st().files;
  emit(batch([]));
  expect(st().files).toBe(files);
  expect(st().collapsed).toBe(collapsed);
  // Past the threshold a new file arrives collapsed: a new set then.
  emit(batch([file('b.ts', 1000), file('c.ts', 1)]));
  expect(st().collapsed).not.toBe(collapsed);
  expect(st().collapsed.has(fileKey('/p/c.ts'))).toBe(true);
});

test('the id is recorded before start, so an error that beats the promise counts', () => {
  startImpl = (r) => { emit({ kind: 'error', searchId: r.searchId, message: 'boom', rel: 'x.ts' }); return Promise.resolve(); };
  st().setQuery('a');
  st().run();
  expect(st().phase).toBe('error');
  expect(st().error).toEqual({ message: 'boom', rel: 'x.ts' });
});

test('a start that rejects ends the search in error', async () => {
  startImpl = () => Promise.reject(new Error('nope'));
  st().setQuery('a');
  st().run();
  await vi.advanceTimersByTimeAsync(0);
  expect(st().phase).toBe('error');
  expect(st().error?.message).toBe('nope');
});

test('ids differ between runs and are not small counters', () => {
  st().setQuery('a'); st().run();
  st().run();
  expect(started[1]!.searchId).toBe(started[0]!.searchId + 1);
  expect(Number.isSafeInteger(started[0]!.searchId)).toBe(true);
});

test('events for an older id, or one this page never started, are ignored', () => {
  st().setQuery('a'); st().run();
  const first = cur();
  st().run();
  emit(batch([file('old.ts')], first));
  emit(done({ searchId: first }));
  emit({ kind: 'stale', searchId: first });
  emit(batch([file('foreign.ts')], 12345));
  emit({ kind: 'error', searchId: 12345, message: 'x', rel: null });
  expect(st().files).toEqual([]);
  expect(st().phase).toBe('running');
  expect(st().stale).toBe(false);
  expect(st().error).toBeNull();
});

test('batches append in order and progress-only batches change progress alone', () => {
  st().setQuery('a'); st().run();
  emit(batch([file('a.ts'), file('b.ts')]));
  expect(st().files.map((f) => f.rel)).toEqual(['a.ts', 'b.ts']);
  emit({ kind: 'batch', searchId: cur(), files: [], searched: 7, total: 10 });
  expect(st().progress).toEqual({ searched: 7, total: 10 });
  expect(st().files).toHaveLength(2);
});

test('done records the summary; stopped phase follows the event', () => {
  st().setQuery('a'); st().run();
  emit(done({ skipped: [{ path: '/p/z', rel: 'z', size: 9, reason: 'too-large' }], limitHit: true, fileCap: 100000, searched: 5, total: 5 }));
  expect(st().phase).toBe('done');
  expect(st().limitHit).toBe(true);
  expect(st().fileCap).toBe(100000);
  expect(st().skipped).toHaveLength(1);
  st().run();
  emit(done({ stopped: true }));
  expect(st().phase).toBe('stopped');
});

test('stale sets stale for the current search only, and the next search clears it with the dismissed rows once its rows come', () => {
  st().setQuery('a'); st().run();
  emit(batch([file('a.ts')]));
  emit(done());
  emit({ kind: 'stale', searchId: cur() });
  expect(st().stale).toBe(true);
  st().dismiss(fileKey('/p/a.ts'));
  st().select('x');
  expect(st().dismissed.size).toBe(1);
  st().setQuery('ab'); st().run();
  emit(batch([file('b.ts')]));
  expect(st().stale).toBe(false);
  expect(st().dismissed.size).toBe(0);
  expect(st().selected).toBeNull();
  expect(st().files.map((f) => f.rel)).toEqual(['b.ts']);
});

test('a new search leaves the rows on screen until its own first rows come, then replaces them all at once', () => {
  st().setQuery('token'); st().run();
  emit(batch([file('a.ts'), file('b.ts')]));
  emit(done({ skipped: [{ path: '/p/z', rel: 'z', size: 9, reason: 'too-large' }], limitHit: true, fileCap: 7 }));
  const old = st().files;
  st().setQuery('tokens'); st().run();
  // Running: the old rows stay, with the spec and filters they were found with (their marks, Copy All, F4).
  expect(st()).toMatchObject({ phase: 'running', progress: { searched: 0, total: 0 } });
  expect(st().files).toBe(old);
  expect(st().ranSpec.query).toBe('token');
  // Progress alone, or a placeholder whose buffer has no match: nothing to show yet, so nothing changes.
  emit(batch([]));
  emit(batch([placeholder('gone.ts')]));
  expect(st().files).toBe(old);
  expect(st().progress).toEqual({ searched: 1, total: 10 });
  // Its first rows: the list is the new search's from here on, and only grows.
  emit(batch([file('c.ts')]));
  expect(st().files.map((f) => f.rel)).toEqual(['c.ts']);
  expect(st()).toMatchObject({ ranSpec: { query: 'tokens' }, skipped: [], limitHit: false, fileCap: null });
  emit(batch([file('d.ts')]));
  expect(st().files.map((f) => f.rel)).toEqual(['c.ts', 'd.ts']);
});

test('a new search that finds nothing, fails or is stopped replaces the old rows when it ends', () => {
  const ran = () => { st().setQuery(`q${started.length}`); st().run(); emit(batch([file('a.ts')])); emit(done()); expect(st().files).toHaveLength(1); };
  ran();
  st().setQuery('none'); st().run();
  expect(st().files).toHaveLength(1);
  emit(done());
  expect(st()).toMatchObject({ phase: 'done', files: [], ranSpec: { query: 'none' } });
  ran();
  st().setQuery('fails'); st().run();
  emit({ kind: 'error', searchId: cur(), message: 'boom', rel: null });
  expect(st()).toMatchObject({ phase: 'error', files: [] });
  ran();
  st().setQuery('stopped'); st().run();
  st().stop();
  expect(st()).toMatchObject({ phase: 'stopped', files: [] });
});

test('Refresh (the same query and filters) keeps the selection and the collapsed files; another search does not', () => {
  st().setQuery('token'); st().run();
  emit(batch([file('a.ts'), file('b.ts')]));
  emit(done());
  st().select(matchKey('/p/a.ts', 1, 0));
  st().toggleCollapsed(fileKey('/p/b.ts'));
  st().run();
  emit(batch([file('a.ts'), file('b.ts')]));
  expect(st().selected).toBe(matchKey('/p/a.ts', 1, 0));
  expect([...st().collapsed]).toEqual([fileKey('/p/b.ts')]);
  emit(done());
  st().setQuery('tokens'); st().run();
  emit(batch([file('a.ts'), file('b.ts')]));
  expect(st().selected).toBeNull();
  expect(st().collapsed.size).toBe(0);
});

test('another search\'s rows are a new list (it starts at the top); a Refresh\'s are the same list (its scroll stays)', () => {
  st().setQuery('token'); st().run();
  emit(batch([file('a.ts')]));
  emit(done());
  const first = st().listKey;
  st().run();
  emit(batch([file('a.ts')]));
  expect(st().listKey).toBe(first);
  emit(done());
  st().setQuery('tokens'); st().run();
  // Until its rows come, the list on screen is the old one.
  expect(st().listKey).toBe(first);
  emit(batch([file('a.ts')]));
  expect(st().listKey).not.toBe(first);
});

test('stop keeps what was found and tells main', () => {
  st().setQuery('a'); st().run();
  const id = cur();
  emit(batch([file('a.ts')]));
  st().stop();
  expect(stopped).toEqual([id]);
  expect(st().phase).toBe('stopped');
  expect(st().files).toHaveLength(1);
});

test('clear resets results but keeps the query, and ignores what the cleared search still sends', () => {
  st().setQuery('keep'); st().run();
  const id = cur();
  emit(batch([file('a.ts')]));
  st().clear();
  expect(st().spec.query).toBe('keep');
  expect(st().files).toEqual([]);
  expect(st().phase).toBe('idle');
  expect(stopped).toContain(id);
  emit(batch([file('late.ts')], id));
  expect(st().files).toEqual([]);
});

test('the spec of the listed results is the one their search ran with, not what is being typed meanwhile', () => {
  st().setSpec({ wholeWord: true });
  st().setQuery('token'); st().run();
  expect(st().ranSpec).toEqual({ query: 'token', matchCase: false, wholeWord: true, regex: false });
  emit(batch([file('a.ts')]));
  // Typed on, the debounce not over yet: the rows on screen are still "token"'s; and still once "tokens" runs, until
  // its own rows replace them.
  st().setQuery('tokens');
  expect(st().ranSpec.query).toBe('token');
  vi.advanceTimersByTime(250);
  expect(st().ranSpec.query).toBe('token');
  emit(batch([file('b.ts')]));
  expect(st().ranSpec.query).toBe('tokens');
  // The query sent is capped: so is the spec kept.
  st().setQuery('x'.repeat(1200)); st().run();
  expect(started.at(-1)!.query).toHaveLength(1000);
  emit(done());
  expect(st().ranSpec.query).toHaveLength(1000);
  st().clear();
  expect(st().ranSpec.query).toBe('');
});

test('the filters of the listed results are the ones their search ran with, not those being typed meanwhile', () => {
  st().setFilters({ include: 'src/', exclude: '**/*.test.ts' });
  st().setQuery('token'); st().run();
  expect(st().ranFilters).toEqual({ include: 'src/', exclude: '**/*.test.ts' });
  st().setFilters({ include: 'lib/' });
  expect(st().ranFilters.include).toBe('src/');
  vi.advanceTimersByTime(250);
  expect(st().ranFilters).toEqual({ include: 'lib/', exclude: '**/*.test.ts' });
  st().clear();
  expect(st().ranFilters).toEqual({ include: '', exclude: '' });
});

test('a search leaves no history: nothing about it is written to storage', () => {
  const setItem = vi.fn();
  g.localStorage = { getItem: () => null, setItem, removeItem: () => {} };
  st().setQuery('found'); st().run();
  emit(batch([file('a.ts')]));
  emit(done());
  st().setQuery('stopped'); st().run();
  emit(batch([file('a.ts')]));
  emit(done({ stopped: true }));
  st().setQuery('');
  expect(setItem).not.toHaveBeenCalled();
});

test('the list of past searches an earlier build kept is dropped, and nothing else', () => {
  const saved = new Map<string, string>([['atelier.search.recent', '{"/p":[{"query":"old"}]}'], ['atelier.panels', '{}']]);
  g.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) };
  forgetSearchHistory();
  expect([...saved.keys()]).toEqual(['atelier.panels']);
  // Storage unavailable (a private window, the demo in a locked-down browser): nothing throws.
  g.localStorage = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  expect(() => forgetSearchHistory()).not.toThrow();
});

test('after 1,000 matches new files arrive collapsed', () => {
  st().setQuery('a'); st().run();
  emit(batch([file('a.ts', 1000)]));
  expect(st().collapsed.size).toBe(0);
  emit(batch([file('b.ts', 2)]));
  expect(st().collapsed.has(fileKey('/p/b.ts'))).toBe(true);
});

test('collapse, expand all, dismiss', () => {
  st().setQuery('a'); st().run();
  emit(batch([file('a.ts'), file('b.ts')]));
  st().toggleCollapsed(fileKey('/p/a.ts'));
  expect(st().collapsed.has(fileKey('/p/a.ts'))).toBe(true);
  st().setAllCollapsed(true);
  expect(st().collapsed.size).toBe(2);
  st().setAllCollapsed(false);
  expect(st().collapsed.size).toBe(0);
});

const placeholder = (rel: string): SearchFile => ({ path: `/p/${rel}`, rel, size: 0, lines: [], unsaved: true });

test('the dirty files inside the project go to main as unsaved paths; nothing else', () => {
  dirty.docs.set('/p/b.ts', 'token');
  dirty.docs.set('/p/sub/c.ts', 'x');
  dirty.docs.set('/other/x.ts', 'token');
  st().setQuery('token'); st().run();
  expect(started[0]!.unsaved.sort()).toEqual(['/p/b.ts', '/p/sub/c.ts']);
});

test('an unsaved buffer of an extra folder\'s file is searched as shown, its result in that folder', () => {
  app.folders = [{ path: '/w/n8n', realPath: '/w/n8n', name: 'n8n', color: 3 }];
  try {
    dirty.docs.set('/w/n8n/docs/a.md', 'an unsaved token');
    dirty.docs.set('/w/other/x.md', 'token');
    st().setQuery('token'); st().run();
    expect(started[0]!.unsaved).toEqual(['/w/n8n/docs/a.md']);
    emit(batch([{ path: '/w/n8n/docs/a.md', rel: 'docs/a.md', root: '/w/n8n', size: 0, lines: [], unsaved: true }]));
    expect(st().files.map((f) => [f.rel, f.root, f.lines[0]?.text])).toEqual([['docs/a.md', '/w/n8n', 'an unsaved token']]);
  } finally {
    app.folders = [];
  }
});

test('Find in Folder: the request names the one folder; unsaved buffers of the others stay out; cleared, every folder', () => {
  app.folders = [{ path: '/w/n8n', realPath: '/w/n8n', name: 'n8n', color: 3 }];
  try {
    dirty.docs.set('/w/n8n/docs/a.md', 'an unsaved token');
    dirty.docs.set('/p/b.ts', 'token');
    st().setQuery('token');
    st().setWithin('/w/n8n');
    expect(started.at(-1)).toMatchObject({ within: '/w/n8n', unsaved: ['/w/n8n/docs/a.md'] });
    st().setWithin('/p');
    expect(started.at(-1)).toMatchObject({ within: '/p', unsaved: ['/p/b.ts'] });
    st().setWithin(null);
    expect(started.at(-1)!.within).toBeUndefined();
    expect(started.at(-1)!.unsaved.sort()).toEqual(['/p/b.ts', '/w/n8n/docs/a.md']);
    expect(st().within).toBeNull();
    // From a section's menu: the field takes the keyboard and the folder's search runs; the scope unchanged, none.
    const runs = started.length;
    st().focusField(undefined, '/w/n8n');
    expect(started).toHaveLength(runs + 1);
    expect(started.at(-1)!.within).toBe('/w/n8n');
    st().focusField(undefined, '/w/n8n');
    expect(started).toHaveLength(runs + 1);
    st().focusField({ query: 'other', matchCase: false, wholeWord: false, regex: false }, null);
    expect(started.at(-1)).toMatchObject({ query: 'other' });
    expect(started.at(-1)!.within).toBeUndefined();
    // A folder removed from the window since: every folder is searched, and the view says so.
    st().setWithin('/w/n8n');
    app.folders = [];
    st().run();
    expect(started.at(-1)!.within).toBeUndefined();
    expect(st().within).toBeNull();
  } finally {
    app.folders = [];
  }
});

test('a placeholder takes its buffer\'s result in main\'s place; one with no match vanishes', () => {
  dirty.docs.set('/p/b.ts', 'one\nbuffer token\r\nthree');
  dirty.docs.set('/p/c.ts', 'nothing here');
  st().setQuery('token'); st().run();
  emit(batch([file('a.ts'), placeholder('b.ts'), placeholder('c.ts'), file('d.ts')]));
  expect(st().files.map((f) => f.rel)).toEqual(['a.ts', 'b.ts', 'd.ts']);
  const b = st().files[1]!;
  expect(b.unsaved).toBeUndefined();
  expect(b.lines.map((l) => [l.line, l.text, l.cutStart, l.cutEnd])).toEqual([[2, 'buffer token', false, false]]);
});

test('a dirty file main never lists (ignored, hidden, filtered out) never shows', () => {
  dirty.docs.set('/p/node_modules/x.js', 'token');
  dirty.docs.set('/p/ign.txt', 'token');
  st().setQuery('token'); st().run();
  emit(batch([file('a.ts')]));
  emit(done());
  expect(st().files.map((f) => f.rel)).toEqual(['a.ts']);
});

test('a dirty file in an ignored section keeps main\'s order', () => {
  dirty.docs.set('/p/node_modules/x.js', 'token');
  st().setQuery('token'); st().run();
  emit(batch([file('z.ts'), placeholder('node_modules/x.js'), file('node_modules/y.js')]));
  expect(st().files.map((f) => f.rel)).toEqual(['z.ts', 'node_modules/x.js', 'node_modules/y.js']);
});

test('an unsaved buffer counts toward the result cap: cut at the room left, the cap says so, nothing after it is listed', () => {
  const max = SEARCH_LIMITS.maxResults;
  dirty.docs.set('/p/b.ts', 'token\n'.repeat(max));
  st().setQuery('token'); st().run();
  emit(batch([file('a.ts', 5), placeholder('b.ts'), file('c.ts')]));
  expect(st().files.map((f) => f.rel)).toEqual(['a.ts', 'b.ts']);
  expect(st().files[1]!.lines.reduce((n, l) => n + l.ranges.length, 0)).toBe(max - 5);
  expect(st().limitHit).toBe(true);
  emit(batch([file('d.ts')]));
  expect(st().files).toHaveLength(2);
  // Main's own search never reached its cap: the page's still counts.
  emit(done({ limitHit: false }));
  expect(st()).toMatchObject({ phase: 'done', limitHit: true });
});

test('a buffer whose one line holds a million matches is matched no further than the cap', () => {
  dirty.docs.set('/p/min.js', 'a'.repeat(1_000_000));
  st().setQuery('a'); st().run();
  emit(batch([placeholder('min.js')]));
  expect(st().files[0]!.lines[0]!.ranges).toHaveLength(SEARCH_LIMITS.maxResults);
  expect(st().limitHit).toBe(true);
});

test('more open files with unsaved changes than a request may name: the first 500 are searched as shown, the rest from disk', () => {
  for (let i = 0; i < 600; i++) dirty.docs.set(`/p/d${String(i).padStart(3, '0')}.ts`, 'token');
  st().setQuery('token'); st().run();
  expect(started[0]!.unsaved).toHaveLength(500);
  expect(started[0]!.unsaved[0]).toBe('/p/d000.ts');
});

test('a buffer over the editable size is left to the disk search', () => {
  dirty.docs.set('/p/big.ts', 'token\n'.repeat(1_000_000));
  st().setQuery('token'); st().run();
  expect(started[0]!.unsaved).toEqual([]);
});

test('an empty query through setSpec stops the search like an empty field', () => {
  st().setQuery('a'); st().run();
  const id = cur();
  st().setSpec({ query: '', regex: true });
  expect(stopped).toEqual([id]);
  expect(st().phase).toBe('idle');
});

test('focusField seeds the spec, bumps the nonce and runs', () => {
  const n = st().focusNonce;
  st().focusField({ query: 'seed', matchCase: true, wholeWord: false, regex: false });
  expect(st().focusNonce).toBe(n + 1);
  expect(st().spec.matchCase).toBe(true);
  expect(started[0]).toMatchObject({ query: 'seed', matchCase: true });
  st().focusField();
  expect(st().focusNonce).toBe(n + 2);
});

test('a seeded focus request is one update: the field gets its new text and the request together (its text selected whole)', () => {
  const seen: [number, string][] = [];
  const off = useSearch.subscribe((s) => seen.push([s.focusNonce, s.spec.query]));
  const n = st().focusNonce;
  st().focusField({ query: 'seed', matchCase: false, wholeWord: false, regex: false });
  off();
  expect(seen[0]).toEqual([n + 1, 'seed']);
});

test('F4 / ⇧F4: the next and previous match across files, wrapping; a collapsed file opens to show its match', () => {
  const ran = { query: 'token', matchCase: false, wholeWord: false, regex: false };
  const two: SearchLine = { line: 9, text: 'token token', start: 0, ranges: [[0, 5], [6, 11]], cutStart: false, cutEnd: false };
  const a: SearchFile = { path: '/p/a.ts', rel: 'a.ts', size: 7, lines: [ln(4), two] };
  const b: SearchFile = { path: '/p/b.ts', rel: 'b.ts', size: 7, lines: [ln(4)] };
  useSearch.setState({ ranSpec: ran, files: [a, b], collapsed: new Set([fileKey(b.path)]), dismissed: new Set([matchKey(a.path, 9, 0)]), selected: null });
  const open = () => app.openSearchResult.mock.lastCall;
  // It says which file it opened (a forwarded F4 brings the window forward only when that file opened in it).
  expect(st().step(1, false)).toBe(a.path);
  expect(st().selected).toBe(matchKey(a.path, 4, 0));
  expect(open()).toEqual([a, a.lines[0], 0, { side: false, keepFocus: false, spec: ran }]);
  // The dismissed match is passed over; through the opener of the first paint.
  stepSearchResult(1, true);
  expect(st().selected).toBe(matchKey(a.path, 9, 1));
  expect(open()).toEqual([a, two, 1, { side: false, keepFocus: true, spec: ran }]);
  // Into the collapsed file: it opens, so the list shows the selected row.
  st().step(1, true);
  expect(st().selected).toBe(matchKey(b.path, 4, 0));
  expect(st().collapsed.has(fileKey(b.path))).toBe(false);
  // Wrapping at the end, and back.
  st().step(1, true);
  expect(st().selected).toBe(matchKey(a.path, 4, 0));
  st().step(-1, true);
  expect(st().selected).toBe(matchKey(b.path, 4, 0));
  // Nothing left: nothing selected, nothing opened.
  app.openSearchResult.mockClear();
  useSearch.setState({ files: [], selected: null });
  expect(st().step(1, true)).toBeNull();
  expect(st().selected).toBeNull();
  expect(app.openSearchResult).not.toHaveBeenCalled();
});

test('the first paint\'s opener reads the store once it has loaded: results to walk and the options a seed is escaped for', () => {
  st().setQuery('token'); st().run();
  expect(hasSearchResults()).toBe(false);
  emit(batch([file('a.ts')]));
  expect(hasSearchResults()).toBe(true);
  st().dismiss(fileKey('/p/a.ts'));
  expect(hasSearchResults()).toBe(false);
  st().setSpec({ regex: true });
  expect(selectionSeed({ text: 'a.b' })).toBe('a\\.b');
});

test('setSpec toggles re-run at once, filters wait for the debounce', () => {
  st().setQuery('a'); st().run();
  st().setSpec({ regex: true });
  expect(started).toHaveLength(2);
  expect(started[1]!.regex).toBe(true);
  st().setFilters({ include: 'src/' });
  expect(started).toHaveLength(2);
  vi.advanceTimersByTime(250);
  expect(started).toHaveLength(3);
  expect(started[2]!.include).toBe('src/');
  st().toggleFilters();
  expect(st().filtersOpen).toBe(true);
});

test('filters and toggles stay for the window\'s session: Clear Results keeps them, the next search sends them', () => {
  st().setQuery('token');
  st().setSpec({ matchCase: true });
  st().setFilters({ include: 'src/', exclude: '**/*.test.ts', includeIgnored: true });
  // Clear Results empties the field and the list, nothing else.
  st().setQuery('');
  expect(st()).toMatchObject({ include: 'src/', exclude: '**/*.test.ts', includeIgnored: true, spec: { query: '', matchCase: true } });
  started = [];
  st().setQuery('store');
  vi.advanceTimersByTime(250);
  expect(started).toHaveLength(1);
  expect(started[0]).toMatchObject({ query: 'store', matchCase: true, include: 'src/', exclude: '**/*.test.ts', includeIgnored: true });
});

test('the same name in two folders of the window: two files, under their two heads, and F4 walks into the extra folder', () => {
  st().setQuery('token');
  st().run();
  const own = file('a.ts');
  const extra: SearchFile = { path: '/x/n8n/a.ts', rel: 'a.ts', root: '/x/n8n', size: 5, lines: [ln(1)] };
  emit(batch([own, extra]));
  expect(st().files).toEqual([own, extra]);
  const rows = buildRows(st().files, st().collapsed, st().dismissed);
  expect(rows.filter((r) => r.kind !== 'match').map((r) => r.key)).toEqual([folderKey(null), fileKey(own.path), folderKey('/x/n8n'), fileKey(extra.path)]);
  st().select(matchKey(own.path, 1, 0));
  expect(st().step(1, true)).toBe(extra.path);
  expect(st().selected).toBe(matchKey(extra.path, 1, 0));
});
