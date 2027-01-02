// The sections that are folded, in every list of this window: one the person folds stays so. What only the steps had is
// folded at first.
let shut: ReadonlySet<string> = new Set(['steps']);
const cbs = new Set<() => void>();

export const folds = {
  get: (): ReadonlySet<string> => shut,
  subscribe: (cb: () => void): (() => void) => { cbs.add(cb); return () => { cbs.delete(cb); }; },
  toggle(part: string): void {
    shut = flipped(shut, part);
    for (const cb of [...cbs]) cb();
  }
};

export function flipped(from: ReadonlySet<string>, one: string): ReadonlySet<string> {
  const to = new Set(from);
  if (!to.delete(one)) to.add(one);
  return to;
}
