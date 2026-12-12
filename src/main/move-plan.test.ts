import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { toCanonical } from '@shared/paths';
import { isWin, winTest } from '../../tests/support/platform';
import type { Parcel, ParcelPlace } from '@shared/move-parcel';
import { parcelSchema } from './move-parcel-schema';
import { planMove, type PlanInput, type PlanTerminal } from './move-plan';
import { WindowScope } from './window-scope';

// What a move across windows carries, checked by main, and the one folder it adds to the target.

const place = (o: Partial<ParcelPlace> = {}): ParcelPlace => ({ id: 'w1', name: 'n8n', color: 3, folder: '/src/n8n', order: [], active: null, layout: null, ...o });
const workspace = (o: Partial<Parcel> = {}): Parcel => ({ kind: 'workspace', places: [place()], members: {}, folder: '/src/n8n', pins: [], ...o });

describe('parcelSchema', () => {
  const ok = workspace({
    places: [place({ order: ['t:a', 'f:/src/n8n/flow.json'], active: 't:a', layout: { v: 3, panes: [{ tabs: ['t:a'], front: 't:a' }, { tabs: ['f:/src/n8n/flow.json'], front: null }], tree: { split: 'row', children: [{ pane: 0 }, { pane: 1 }] }, focus: 0 } }),
      place({ id: 'a1', name: 'Fixes', folder: null, parent: 'w1', order: ['t:b'] })],
    members: { a: 'w1', b: 'a1' }
  });

  test('a workspace with its activities, their tabs and split', () => {
    expect(parcelSchema.safeParse(ok).success).toBe(true);
  });

  test('refuses what a page could only make up', () => {
    const bad = (p: unknown) => parcelSchema.safeParse(p).success;
    expect(bad({ ...ok, extra: 1 })).toBe(false);
    expect(bad(workspace({ places: [place({ name: 'x'.repeat(61) })] }))).toBe(false);
    expect(bad(workspace({ places: [place(), ...Array.from({ length: 21 }, (_, i) => place({ id: `a${i}`, parent: 'w1', folder: null }))] }))).toBe(false);
    expect(bad(workspace({ places: [place({ order: ['x:1'] })] }))).toBe(false);
    expect(bad(workspace({ places: [place({ order: ['rev:abc:/src/n8n/a'] })] }))).toBe(false);
    expect(bad(workspace({ places: [place({ order: ['f:relative/a'] })] }))).toBe(false);
    // A terminal its order names that the parcel doesn't carry.
    expect(bad(workspace({ places: [place({ order: ['t:zzz'] })], members: {} }))).toBe(false);
    // A member of no place, a parent that names no place, an activity holding an activity, two places with one id.
    expect(bad(workspace({ members: { a: 'nowhere' } }))).toBe(false);
    expect(bad(workspace({ places: [place(), place({ id: 'a1', parent: 'gone', folder: null })] }))).toBe(false);
    expect(bad(workspace({ places: [place(), place({ id: 'a1', parent: 'w1', folder: null }), place({ id: 'a2', parent: 'a1', folder: null })] }))).toBe(false);
    expect(bad(workspace({ places: [place(), place({ parent: 'w1', folder: null })] }))).toBe(false);
    // A split naming a tab its place doesn't hold; a front not in its order.
    expect(bad(workspace({ places: [place({ order: ['t:a'], layout: { v: 3, panes: [{ tabs: ['t:b'], front: null }, { tabs: ['t:a'], front: null }], tree: null, focus: 0 } })], members: { a: 'w1', b: 'w1' } }))).toBe(false);
    expect(bad(workspace({ places: [place({ order: ['t:a'], active: 't:b' })], members: { a: 'w1', b: 'w1' } }))).toBe(false);
    // A workspace parcel starts with its workspace; an activity parcel is one activity; a tab carries no place.
    expect(bad({ ...ok, kind: 'activity' })).toBe(false);
    expect(bad({ kind: 'tab', places: [place()], members: {}, folder: null, pins: [] })).toBe(false);
    expect(bad({ kind: 'tab', places: [], members: {}, folder: null, pins: [] })).toBe(true);
    // Colors past the twelve, pins of terminals it doesn't carry.
    expect(bad(workspace({ places: [place({ color: 13 })] }))).toBe(false);
    expect(bad(workspace({ pins: ['a'] }))).toBe(false);
    // A workspace whose folder isn't the one the parcel names (the plan adds one, the target would start it in another).
    expect(bad(workspace({ folder: '/src/other' }))).toBe(false);
    expect(bad(workspace({ folder: null }))).toBe(false);
  });
});

describe('planMove', () => {
  // Real folders: the window scope places paths by what the disk holds, on the machine's platform (Windows: main's
  // canonical C:/ paths, as the folders are spelled below).
  beforeAll(() => { initPlatform(process.platform); });
  afterAll(() => { resetPlatformForTests(); });
  const base = toCanonical(realpathSync(mkdtempSync(join(tmpdir(), 'plan-'))), isWin ? 'win32' : 'posix');
  const at = (rel: string) => { const p = `${base}/${rel}`; mkdirSync(p, { recursive: true }); return p; };
  const app = at('src/app'), web = at('src/app/web'), n8n = at('src/n8n'), flows = at('src/n8n/flows'), pkg = at('src/n8n/pkg');
  const personal = at('src/personal'), notes = at('src/personal/notes'), site = at('dst/site'), elsewhere = at('elsewhere');
  for (const f of [`${n8n}/a.json`, `${n8n}/b.json`, `${elsewhere}/a`]) writeFileSync(f, '{}');

  function input(o: { parcel: Parcel; key?: string; terms?: Record<string, PlanTerminal>; targetExtras?: string[]; popped?: string[]; canAdd?: PlanInput['canAdd']; absorbs?: PlanInput['absorbs'] }): PlanInput {
    const scope = new WindowScope();
    scope.set(app, [{ path: n8n, color: 2 }, { path: personal, color: 4 }]);
    scope.set(site, (o.targetExtras ?? []).map((path) => ({ path, color: 5 })));
    return {
      parcel: o.parcel, key: o.key ?? 'place:w1',
      source: { primary: app, scope }, target: { primary: site, scope },
      terminal: (id) => o.terms?.[id] ?? null,
      readable: (p) => scope.inside(app, p) !== null,
      popped: (k) => (o.popped ?? []).includes(k),
      ...(o.canAdd ? { canAdd: o.canAdd } : {}),
      ...(o.absorbs ? { absorbs: o.absorbs } : {})
    };
  }
  const session = (cwd: string, title = 'api'): PlanTerminal => ({ title, cwd, session: true, repo: null });
  const tab = (folder: string | null): Parcel => ({ kind: 'tab', places: [], members: {}, folder, pins: [] });
  const ws = (folder: string | null, o: Partial<Parcel> = {}): Parcel => workspace({ folder, places: [place({ folder })], ...o });

  test('a single session whose cwd is in its workspace\'s folder adds that folder, and asks', () => {
    expect(planMove(input({ parcel: tab(n8n), key: 't:a', terms: { a: session(flows) } }))).toEqual({ ok: true, add: n8n, ask: true, terminals: ['a'], files: [] });
  });

  test('a single session outside its workspace\'s folder adds its repository, else its own folder', () => {
    expect(planMove(input({ parcel: tab(null), key: 't:a', terms: { a: { ...session(pkg), repo: n8n } } }))).toMatchObject({ ok: true, add: n8n });
    expect(planMove(input({ parcel: tab(null), key: 't:a', terms: { a: session(notes) } }))).toMatchObject({ ok: true, add: notes });
    // Its workspace has no folder: the source's own, when the session works there.
    expect(planMove(input({ parcel: tab(null), key: 't:a', terms: { a: session(web) } }))).toMatchObject({ ok: true, add: app });
  });

  test('a session the target already holds moves with no question and adds nothing', () => {
    expect(planMove(input({ parcel: tab(n8n), key: 't:a', terms: { a: session(n8n) }, targetExtras: [n8n] }))).toMatchObject({ ok: true, add: null, ask: false });
  });

  test('a workspace with no folder adds the source\'s own folder; one with a folder, that one; always asked', () => {
    expect(planMove(input({ parcel: ws(null) }))).toMatchObject({ ok: true, add: app, ask: true });
    expect(planMove(input({ parcel: ws(n8n), targetExtras: [n8n] }))).toMatchObject({ ok: true, add: null, ask: true });
  });

  test('a session in another folder of the source than the one the move adds: refused, named', () => {
    const parcel = ws(n8n, { places: [place({ folder: n8n, order: ['t:a', 't:b'] })], members: { a: 'w1', b: 'w1' } });
    expect(planMove(input({ parcel, terms: { a: session(n8n), b: session(notes, 'notes') } }))).toEqual({ ok: false, why: { reason: 'session-folder', session: 'notes', folder: 'personal' } });
    // A plain terminal there moves along (it runs no session).
    expect(planMove(input({ parcel, terms: { a: session(n8n), b: { ...session(notes), session: false } } }))).toMatchObject({ ok: true });
  });

  test('refusals: a pop-out, a folder holding the target\'s own, a terminal or file the source doesn\'t have', () => {
    const parcel = ws(n8n, { places: [place({ folder: n8n, order: ['t:a', `f:${n8n}/a.json`] })], members: { a: 'w1' } });
    const terms = { a: session(n8n) };
    expect(planMove(input({ parcel, terms, popped: [`f:${n8n}/a.json`] }))).toEqual({ ok: false, why: { reason: 'popout' } });
    expect(planMove(input({ parcel, terms: {} }))).toEqual({ ok: false });
    expect(planMove(input({ parcel: ws(n8n, { places: [place({ folder: n8n, order: [`f:${elsewhere}/a`] })] }) }))).toEqual({ ok: false });
    expect(planMove(input({ parcel, terms, canAdd: () => 'holds-primary' }))).toEqual({ ok: false, why: { reason: 'holds-primary', folder: 'n8n' } });
    // Any other reason the target can't take the folder: said.
    expect(planMove(input({ parcel, terms, canAdd: () => 'too-many' }))).toEqual({ ok: false, why: { reason: 'add', refusal: 'too-many', folder: 'n8n' } });
    // A folder holding one the target has already: adding it would take that one in, and undoing the move lose it.
    expect(planMove(input({ parcel, terms, absorbs: (f) => (f === n8n ? 'flows' : null) }))).toEqual({ ok: false, why: { reason: 'absorbs', folder: 'n8n', inner: 'flows' } });
    // A folder outside every folder of the source is never added.
    expect(planMove(input({ parcel: ws(elsewhere) }))).toEqual({ ok: false });
  });

  test('what it moves: every terminal and file of the parcel, those of activities kept aside too', () => {
    const parcel = ws(n8n, {
      places: [place({ folder: n8n, order: ['t:a', `f:${n8n}/a.json`] })], members: { a: 'w1' },
      parked: { list: [place({ id: 'p1', parent: 'w1', folder: null, order: ['t:b', `f:${n8n}/b.json`] })], members: { b: 'p1' }, joined: ['t:b', `f:${n8n}/b.json`] }
    });
    expect(planMove(input({ parcel, terms: { a: session(n8n), b: session(flows) } }))).toEqual({
      ok: true, add: n8n, ask: true, terminals: ['a', 'b'], files: [`${n8n}/a.json`, `${n8n}/b.json`]
    });
  });

  winTest('Windows: the target holds the folder spelled another way', () => {
    expect(planMove(input({ parcel: ws(n8n), targetExtras: [n8n.toUpperCase()] }))).toMatchObject({ ok: true, add: null });
  });
});
