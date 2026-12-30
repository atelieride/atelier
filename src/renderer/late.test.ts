import { afterEach, expect, test, vi } from 'vitest';
import { useAhead } from './late';

// An effect runs at once here: what the window does with it is the end-to-end tests' matter.
vi.mock('react', async (its) => ({ ...(await its<typeof import('react')>()), useEffect: (runs: () => unknown) => { runs(); } }));

afterEach(() => { vi.unstubAllGlobals(); });

test('a part loads ahead of time from this disk, where it is wanted; never over a network', async () => {
  vi.stubGlobal('window', { requestIdleCallback: (does: () => void) => { does(); return 1; }, cancelIdleCallback: () => {} });
  const loads = (protocol: string, wanted: boolean): number => {
    let times = 0;
    vi.stubGlobal('location', { protocol });
    // It couldn't: whoever draws it is the one to say so.
    useAhead({ load: () => { times++; return Promise.reject(new Error('gone')); } }, wanted);
    return times;
  };
  expect([loads('file:', true), loads('file:', false), loads('https:', true), loads('http:', true)]).toEqual([1, 0, 0, 0]);
  await new Promise((done) => { setTimeout(done); });
});
