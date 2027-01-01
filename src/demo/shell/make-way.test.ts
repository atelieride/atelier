import { describe, expect, test } from 'vitest';
import { CHECK_BOTTOM, CHECK_GAP, checklistPlace, toastBottom, type PlaceInput } from './make-way';

// "Things to try" floats bottom right, over the Changes panel's commit bar and drawer. It makes way:
// above the bar while the drawer is closed (the workspace stays uncovered), left of the panel while the drawer is open.

const W = 1440;
const H = 900;
const panel = { left: 1136, width: 304 };

describe('checklistPlace', () => {
  test('no Changes panel (or one not laid out): its usual place', () => {
    expect(checklistPlace({ changes: null, barTop: null, drawer: false, width: W, height: H })).toEqual({ right: CHECK_GAP, bottom: CHECK_BOTTOM });
    expect(checklistPlace({ changes: { left: 0, width: 0 }, barTop: 800, drawer: true, width: W, height: H })).toEqual({ right: CHECK_GAP, bottom: CHECK_BOTTOM });
  });

  test('the panel with its bar: the list stays on the right, lifted just above the bar', () => {
    expect(checklistPlace({ changes: panel, barTop: 830, drawer: false, width: W, height: H })).toEqual({ right: CHECK_GAP, bottom: H - 830 + 8 });
    // A bar lower than the usual place changes nothing.
    expect(checklistPlace({ changes: panel, barTop: H - 20, drawer: false, width: W, height: H })).toEqual({ right: CHECK_GAP, bottom: CHECK_BOTTOM });
  });

  test('the drawer open: just left of the panel, at its usual height', () => {
    expect(checklistPlace({ changes: panel, barTop: null, drawer: true, width: W, height: H })).toEqual({ right: W - 1136 + CHECK_GAP, bottom: CHECK_BOTTOM });
  });
});

// Ask: its panel docks at the session pane's right edge, its composer and Send at the
// bottom right, exactly where the list floats. The list moves just left of the panel when it would cover any of it.
describe('checklistPlace with an Ask panel', () => {
  const none = { changes: null, barTop: null, drawer: false, width: W, height: H };
  test('Ask at the window\'s right edge (no Changes): the list goes just left of it', () => {
    const ask = { left: W - 404, width: 404 };
    expect(checklistPlace({ ...none, ask })).toEqual({ right: 404 + CHECK_GAP, bottom: CHECK_BOTTOM });
  });

  test('Ask beside the Changes panel: the list over the commit bar would still touch it, so it moves left of Ask', () => {
    const ask = { left: 1136 - 404, width: 404 };
    expect(checklistPlace({ changes: panel, barTop: 830, drawer: false, width: W, height: H, ask })).toEqual({ right: W - (1136 - 404) + CHECK_GAP, bottom: CHECK_BOTTOM });
  });

  test('an Ask panel the list does not touch (a pane on the left of a split) changes nothing', () => {
    expect(checklistPlace({ ...none, ask: { left: 300, width: 404 } })).toEqual({ right: CHECK_GAP, bottom: CHECK_BOTTOM });
    expect(checklistPlace({ ...none, ask: { left: 0, width: 0 } })).toEqual({ right: CHECK_GAP, bottom: CHECK_BOTTOM });
  });
});

// The chat: its field, with Send at its right end, or the card that asks for an answer, is at the bottom of its pane.
test('something the panel has open over it (its filters): the list goes left of it, and back once it is closed', () => {
  const o: PlaceInput = { changes: { left: 1100, width: 340 }, barTop: 800, drawer: false, width: 1440, height: 900 };
  expect(checklistPlace({ ...o, popover: { left: 1060, width: 300 } })).toEqual({ right: 1440 - 1060 + CHECK_GAP, bottom: CHECK_BOTTOM });
  expect(checklistPlace({ ...o, popover: null })).toEqual(checklistPlace(o));
  // Beside Ask too: left of whichever begins first.
  expect(checklistPlace({ ...o, popover: { left: 1060, width: 300 }, ask: { left: 740, width: 340 } }).right).toBe(1440 - 740 + CHECK_GAP);
});

describe('checklistPlace with a chat', () => {
  const none = { changes: null, barTop: null, drawer: false, width: W, height: H };
  const field = { left: 480, width: 760, top: 780 };
  test('a field the list would cover: just above it, where it is', () => {
    expect(checklistPlace({ ...none, chat: field })).toEqual({ right: CHECK_GAP, bottom: H - 780 + 8 });
    // A card in its place is taller.
    expect(checklistPlace({ ...none, chat: { ...field, top: 600 } })).toEqual({ right: CHECK_GAP, bottom: H - 600 + 8 });
  });

  test('one it doesn\'t touch changes nothing', () => {
    expect(checklistPlace({ ...none, chat: { left: 250, width: 500, top: 780 } })).toEqual({ right: CHECK_GAP, bottom: CHECK_BOTTOM });
    expect(checklistPlace({ ...none, chat: { left: 0, width: 0, top: 0 } })).toEqual({ right: CHECK_GAP, bottom: CHECK_BOTTOM });
  });

  test('beside an Ask panel, or the commit drawer: from where those put it', () => {
    expect(checklistPlace({ ...none, ask: { left: W - 404, width: 404 }, chat: { left: 300, width: 720, top: 780 } })).toEqual({ right: 404 + CHECK_GAP, bottom: H - 780 + 8 });
    expect(checklistPlace({ changes: panel, barTop: 830, drawer: false, width: W, height: H, chat: { left: 260, width: 760, top: 780 } })).toEqual({ right: CHECK_GAP, bottom: H - 830 + 8 });
  });
});

// The demo's one-line notices are at the bottom centre: over a chat's field they would hide what is being written.
test('a notice stands over the chat\'s field where that is under it, at its usual height elsewhere', () => {
  expect(toastBottom({ width: W, height: H, chat: { left: 480, width: 760, top: 780 } })).toBe(H - 780 + 8);
  expect(toastBottom({ width: W, height: H, chat: null })).toBe(CHECK_BOTTOM + 4);
  expect(toastBottom({ width: W, height: H, chat: { left: 1010, width: 400, top: 780 } })).toBe(CHECK_BOTTOM + 4);
});
