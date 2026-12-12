import { expect, test } from 'vitest';
import { parcelFiles, parcelPlaces, parcelTerminals, type Parcel, type ParcelPlace } from './move-parcel';

const place = (id: string, order: string[], parent?: string): ParcelPlace => ({ id, name: id, color: 1, folder: null, order, active: null, layout: null, ...(parent ? { parent } : {}) });

test('a parcel\'s terminals, files and places: every place\'s, those kept aside too, once each', () => {
  const p: Parcel = {
    kind: 'workspace', folder: null, pins: [],
    places: [place('w', ['t:a', 'f:/p/x', 'f:/p/y']), place('a1', ['t:b', 'f:/p/x'], 'w')],
    members: { a: 'w', b: 'a1' },
    parked: { list: [place('k', ['t:c', 'f:/p/z'], 'w')], members: { c: 'k' }, joined: ['t:c', 'f:/p/z'] }
  };
  expect(parcelTerminals(p)).toEqual(['a', 'b', 'c']);
  expect(parcelFiles(p)).toEqual(['/p/x', '/p/y', '/p/z']);
  expect(parcelPlaces(p).map((w) => w.id)).toEqual(['w', 'a1', 'k']);
});

test('a tab\'s parcel: the terminal its key names', () => {
  const p: Parcel = { kind: 'tab', places: [], members: {}, folder: null, pins: [] };
  expect(parcelTerminals(p, 't:a')).toEqual(['a']);
  expect(parcelTerminals(p, 'f:/p/x')).toEqual([]);
  expect(parcelFiles(p)).toEqual([]);
});
