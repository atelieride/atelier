import { describe, expect, it } from 'vitest';
import { moved } from './spans';

describe('where something pasted stands', () => {
  it('goes with the text; what isn’t in it any more is left out, and of one that is cut the rest stays', () => {
    const all = [{ from: 0, to: 3 }, { from: 5, to: 9 }];
    expect([moved(all, 2, 20), moved(all, -4, 20), moved(all, 0, 7), moved(all, -9, 20)]).toEqual([[{ from: 2, to: 5 }, { from: 7, to: 11 }], [{ from: 1, to: 5 }], [{ from: 0, to: 3 }, { from: 5, to: 7 }], []]);
  });
});
