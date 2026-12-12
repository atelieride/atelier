import { describe, expect, test } from 'vitest';
import type { Parcel } from '@shared/move-parcel';
import { adoptPlaces, dropPlaces, placeParcel, tabParcel, type ParcelSource } from './move-parcel';
import type { TabKey } from './tabs-model';
import { activitiesOf, workspacesOf, type Workspace, type WorkspacesState } from './workspaces';

// A workspace, an activity or a session's tab leaving for another window (the parcel this window builds), and one
// arriving here (adopted with new ids).

const k = (...keys: string[]) => keys as TabKey[];
const w = (o: Partial<Workspace> & { id: string }): Workspace => ({ name: o.id, color: 1, folder: null, order: [], active: null, layout: null, ...o });
const SPLIT = { v: 3, panes: [{ tabs: ['t:a'], front: 't:a' }, { tabs: ['f:/s/n8n/flow.json', 'rev:x'], front: 'f:/s/n8n/flow.json' }], tree: { dir: 'row', kids: [0, 1] }, focus: 1 };

function source(): WorkspacesState {
  return {
    on: true, active: 'W1', ownColors: true,
    list: [
      w({ id: 'W1', name: 'Main' }),
      w({ id: 'N', name: 'n8n', color: 4, folder: '/s/n8n', order: k('t:a', 'f:/s/n8n/flow.json', 'rev:x', 'db:c/t'), active: 't:a', layout: SPLIT, open: true }),
      w({ id: 'A', name: 'Fixes', color: 7, parent: 'N', order: k('t:b', 'f:/s/n8n/b.ts') }),
      w({ id: 'W2', name: 'Other' })
    ],
    members: { a: 'N', b: 'A', c: 'W1', d: 'N' }
  };
}
const src = (o: Partial<ParcelSource> = {}): ParcelSource => ({
  terminals: [{ id: 'a', title: 'api', session: {} }, { id: 'b', title: 'fix', session: {} }, { id: 'c', title: 'c', session: null }, { id: 'd', title: 'shell', session: null }],
  starting: () => false, dirty: () => false, fileName: (p) => p.split('/').at(-1)!, pins: ['a', 'c'], ...o
});

describe('leaving', () => {
  test('a workspace: with its activities, its terminals (tabs or only rows), its files and split; other tabs stay behind', () => {
    const r = placeParcel(source(), 'N', src());
    expect(r).toEqual({
      parcel: {
        kind: 'workspace', folder: '/s/n8n', pins: ['a'],
        places: [
          { id: 'N', name: 'n8n', color: 4, folder: '/s/n8n', order: ['t:a', 'f:/s/n8n/flow.json'], active: 't:a', open: true,
            layout: { v: 3, panes: [{ tabs: ['t:a'], front: 't:a' }, { tabs: ['f:/s/n8n/flow.json'], front: 'f:/s/n8n/flow.json' }], tree: SPLIT.tree, focus: 1 } },
          { id: 'A', name: 'Fixes', color: 7, folder: null, parent: 'N', order: ['t:b', 'f:/s/n8n/b.ts'], active: null, layout: null }
        ],
        members: { a: 'N', b: 'A', d: 'N' }
      }
    });
  });

  test('an activity alone: its workspace\'s folder, no parent', () => {
    expect(placeParcel(source(), 'A', src())).toEqual({
      parcel: { kind: 'activity', folder: '/s/n8n', pins: [], members: { b: 'A' }, places: [{ id: 'A', name: 'Fixes', color: 7, folder: null, order: ['t:b', 'f:/s/n8n/b.ts'], active: null, layout: null }] }
    });
  });

  test('a split that loses a pane to what stays behind travels as one pane', () => {
    const s = source();
    s.list[1] = { ...s.list[1]!, layout: { v: 3, panes: [{ tabs: ['t:a'], front: 't:a' }, { tabs: ['rev:x'], front: 'rev:x' }], tree: {}, focus: 0 } };
    expect((placeParcel(s, 'N', src()) as { parcel: Parcel }).parcel.places[0]!.layout).toBeNull();
  });

  test('refused: a session still starting, a file with unsaved changes, an untitled buffer', () => {
    expect(placeParcel(source(), 'N', src({ starting: (id) => id === 'b' }))).toEqual({ why: { reason: 'starting', session: 'fix' } });
    expect(placeParcel(source(), 'N', src({ dirty: (p) => p === '/s/n8n/b.ts' }))).toEqual({ why: { reason: 'unsaved', file: 'b.ts' } });
    const s = source();
    s.list[2] = { ...s.list[2]!, order: k('t:b', 'f:untitled:2') };
    expect(placeParcel(s, 'N', src({ fileName: (p) => (p === 'untitled:2' ? 'Untitled-2' : p) }))).toEqual({ why: { reason: 'unsaved', file: 'Untitled-2' } });
    expect(placeParcel(source(), 'nope', src())).toBeNull();
  });

  test('activities kept aside travel kept aside with their workspace', () => {
    const s = source();
    const parked = { list: [w({ id: 'P', name: 'Later', parent: 'N', order: k('t:e', 'f:/s/n8n/e.md') })], members: { e: 'P' }, joined: { N: k('t:e', 'f:/s/n8n/e.md'), W2: k('t:z') } };
    const r = placeParcel({ ...s, list: s.list.filter((x) => x.id !== 'A'), members: { ...s.members, e: 'N' }, parked }, 'N', src({ terminals: [...src().terminals, { id: 'e', title: 'e', session: null }] }));
    const p = (r as { parcel: Parcel }).parcel;
    expect(p.parked).toEqual({ list: [{ id: 'P', name: 'Later', color: 1, folder: null, parent: 'N', order: ['t:e', 'f:/s/n8n/e.md'], active: null, layout: null }], members: { e: 'P' }, joined: ['t:e', 'f:/s/n8n/e.md'] });
    expect(p.members).toEqual({ a: 'N', d: 'N', e: 'N' });
  });

  test('a session\'s tab: its workspace\'s folder (none with workspaces off), its pin', () => {
    expect(tabParcel(source(), 'a', src())).toEqual({ parcel: { kind: 'tab', places: [], members: {}, folder: '/s/n8n', pins: ['a'] } });
    expect(tabParcel(source(), 'b', src())).toEqual({ parcel: { kind: 'tab', places: [], members: {}, folder: '/s/n8n', pins: [] } });
    expect(tabParcel(null, 'a', src())).toEqual({ parcel: { kind: 'tab', places: [], members: {}, folder: null, pins: ['a'] } });
    expect(tabParcel({ ...source(), on: false }, 'a', src())).toEqual({ parcel: { kind: 'tab', places: [], members: {}, folder: null, pins: ['a'] } });
    expect(tabParcel(source(), 'a', src({ starting: () => true }))).toEqual({ why: { reason: 'starting', session: 'api' } });
  });
});

describe('arriving', () => {
  const target = (): WorkspacesState => ({ on: true, active: 'T1', list: [w({ id: 'T1', name: 'Workspace 1' }), w({ id: 'TA', name: 'Act', parent: 'T1' })], members: { x: 'T1' } });
  let n = 0;
  const newId = () => `new${++n}`;

  test('a workspace: new ids, the same names, colors, orders and split, appended last; its terminals belong to it', () => {
    n = 0;
    const p = (placeParcel(source(), 'N', src()) as { parcel: Parcel }).parcel;
    const r = adoptPlaces(target(), p, { sourcePrimary: '/s/app', into: null, newId });
    if (!('ws' in r)) throw new Error('refused');
    expect(r.shown).toBe('new1');
    expect(r.ws.list.slice(2)).toEqual([
      { ...p.places[0], id: 'new1' },
      { ...p.places[1], id: 'new2', parent: 'new1' }
    ]);
    expect(r.ws.members).toEqual({ x: 'T1', a: 'new1', d: 'new1', b: 'new2' });
    expect(r.ws.active).toBe('T1');
  });

  test('a workspace whose folder was the source\'s own gets that folder by name', () => {
    const p: Parcel = { kind: 'workspace', folder: null, pins: [], members: {}, places: [{ id: 'X', name: 'Main', color: 2, folder: null, order: [], active: null, layout: null }] };
    const r = adoptPlaces(target(), p, { sourcePrimary: '/s/app', into: null, newId });
    expect('ws' in r && r.ws.list.at(-1)!.folder).toBe('/s/app');
  });

  test('an activity: into the workspace asked for, else the one in front, last among its activities', () => {
    const p = (placeParcel(source(), 'A', src()) as { parcel: Parcel }).parcel;
    const into = adoptPlaces(target(), p, { sourcePrimary: '/s/app', into: null, newId });
    if (!('ws' in into)) throw new Error('refused');
    expect(activitiesOf(into.ws, 'T1').map((x) => x.name)).toEqual(['Act', 'Fixes']);
    expect(into.ws.members.b).toBe(into.shown);
    const t2 = { ...target(), list: [...target().list, w({ id: 'T2' })], active: 'TA' };
    const there = adoptPlaces(t2, p, { sourcePrimary: '/s/app', into: 'T2', newId });
    expect('ws' in there && activitiesOf(there.ws, 'T2').map((x) => x.name)).toEqual(['Fixes']);
  });

  test('activities kept aside stay kept aside, with their workspace\'s joined tabs', () => {
    const p: Parcel = {
      kind: 'workspace', folder: '/s/n8n', pins: [], members: { a: 'N', e: 'N' },
      places: [{ id: 'N', name: 'n8n', color: 4, folder: '/s/n8n', order: ['t:a', 't:e'], active: null, layout: null }],
      parked: { list: [{ id: 'P', name: 'Later', color: 1, folder: null, parent: 'N', order: ['t:e'], active: null, layout: null }], members: { e: 'P' }, joined: ['t:e'] }
    };
    const r = adoptPlaces({ ...target(), parked: { list: [], members: {}, joined: {} } }, p, { sourcePrimary: '/s/app', into: null, newId });
    if (!('ws' in r)) throw new Error('refused');
    const head = r.shown;
    expect(r.ws.parked).toEqual({ list: [{ ...p.parked!.list[0], id: expect.any(String), parent: head }], members: { e: r.ws.parked!.list[0]!.id }, joined: { [head]: ['t:e'] } });
  });

  test('its terminals leave the places they were given meanwhile (the list came before the parcel)', () => {
    const p = (placeParcel(source(), 'N', src()) as { parcel: Parcel }).parcel;
    const t = target();
    t.list[0] = { ...t.list[0]!, order: k('t:x', 't:a', 't:d'), active: 't:a' };
    const r = adoptPlaces({ ...t, members: { ...t.members, a: 'T1', d: 'T1' } }, p, { sourcePrimary: '/s/app', into: null, newId });
    if (!('ws' in r)) throw new Error('refused');
    expect(r.ws.list[0]).toMatchObject({ order: ['t:x'], active: null });
    expect(r.ws.members.a).toBe(r.shown);
  });

  test('limits: no 21st workspace, no 21st activity in a workspace', () => {
    const p = (placeParcel(source(), 'N', src()) as { parcel: Parcel }).parcel;
    const full = { ...target(), list: Array.from({ length: 20 }, (_, i) => w({ id: `T${i}` })) };
    expect(adoptPlaces(full, p, { sourcePrimary: '/s/app', into: null, newId })).toEqual({ limit: 'workspaces' });
    const act = (placeParcel(source(), 'A', src()) as { parcel: Parcel }).parcel;
    const busy = { ...target(), list: [w({ id: 'T1' }), ...Array.from({ length: 20 }, (_, i) => w({ id: `a${i}`, parent: 'T1' }))] };
    expect(adoptPlaces(busy, act, { sourcePrimary: '/s/app', into: null, newId })).toEqual({ limit: 'activities' });
    expect(workspacesOf(busy)).toHaveLength(1);
  });
});

describe('what the source keeps', () => {
  let n = 0;
  const newId = () => `w${++n}`;
  test('a workspace goes with its activities, those kept aside and their terminals; the one before it comes forward', () => {
    const s = { ...source(), active: 'A', parked: { list: [w({ id: 'P', parent: 'N' }), w({ id: 'Q', parent: 'W2' })], members: { e: 'P', f: 'Q' }, joined: { N: k('t:e'), W2: k('t:f') } } };
    const r = dropPlaces(s, 'N', newId);
    expect(r.list.map((x) => x.id)).toEqual(['W1', 'W2']);
    expect(r.members).toEqual({ c: 'W1' });
    expect(r.active).toBe('W1');
    expect(r.parked).toEqual({ list: [s.parked.list[1]], members: { f: 'Q' }, joined: { W2: ['t:f'] } });
  });
  test('an activity goes alone; in front, its workspace comes forward, which forgets it was left there', () => {
    const s = source();
    s.list[1] = { ...s.list[1]!, place: 'A' };
    const r = dropPlaces({ ...s, active: 'A' }, 'A', newId);
    expect(r.list.map((x) => x.id)).toEqual(['W1', 'N', 'W2']);
    expect(r.list[1]!.place).toBeUndefined();
    expect(r.active).toBe('N');
    expect(r.members).toEqual({ a: 'N', c: 'W1', d: 'N' });
  });
  test('the last workspace leaves one empty "Workspace 1" with the project\'s folder', () => {
    n = 0;
    const s: WorkspacesState = { on: true, active: 'N', list: [w({ id: 'N', name: 'n8n', folder: '/s/n8n', order: k('t:a') }), w({ id: 'A', parent: 'N' })], members: { a: 'N' } };
    const r = dropPlaces(s, 'N', newId);
    expect(r.list).toEqual([{ id: 'w1', name: 'Workspace 1', color: 1, folder: null, order: [], active: null, layout: null }]);
    expect(r).toMatchObject({ active: 'w1', members: {} });
  });
});
