import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { AtelierApi } from '@shared/api';
import { Asked, commands, files } from './known';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Questions, each with what answers it. */
const asking = (freshMs?: number) => {
  const open: ((its: string | null) => void)[] = [], asked = new Asked<string>((id) => new Promise((yes, no) => { open.push((its) => (its === 'fails' ? no(new Error('gone')) : yes(its && `${its} of ${id}`))); }), freshMs);
  return { asked, open, answer: async (i: number, its: string | null) => { open[i]!(its); await vi.advanceTimersByTimeAsync(0); } };
};

describe('what main is asked now and then', () => {
  test('is there from its first answer on, and stays while it is asked again', async () => {
    const { asked, answer } = asking();
    asked.ask('t');
    expect(asked.of('t')).toBeUndefined();
    await answer(0, 'one');
    expect([asked.of('t'), asked.of('u')]).toEqual(['one of t', undefined]);
    asked.ask('t');
    expect(asked.of('t')).toBe('one of t');
    await answer(1, 'two');
    expect(asked.of('t')).toBe('two of t');
    // It isn't known any better.
    for (const nothing of [null, 'fails']) { asked.ask('t'); await answer(nothing === null ? 2 : 3, nothing); expect(asked.of('t')).toBe('two of t'); }
  });

  test('is what the last question had for an answer, whichever comes first', async () => {
    const { asked, answer } = asking();
    asked.ask('t');
    asked.ask('t');
    await answer(1, 'two');
    await answer(0, 'one');
    expect(asked.of('t')).toBe('two of t');
  });

  test('isn’t asked again in the time it is good for, unless it was never told', async () => {
    const { asked, open, answer } = asking(1000);
    asked.ask('t');
    asked.ask('t');
    expect(open.length).toBe(1);
    await answer(0, 'fails');
    asked.ask('t');
    await answer(1, 'one');
    await vi.advanceTimersByTimeAsync(900);
    asked.ask('t');
    expect(open.length).toBe(2);
    asked.ask('u');
    await vi.advanceTimersByTimeAsync(200);
    asked.ask('t');
    expect(open.length).toBe(4);
  });

  test('is of the last fifty that asked, however many come and go', async () => {
    const { asked, open, answer } = asking(1000);
    for (let i = 0; i < 51; i++) { asked.ask(`t${i}`); await answer(i, 'one'); }
    asked.ask('t1');
    asked.ask('t0');
    expect([asked.of('t0'), asked.of('t1'), open.length]).toEqual([undefined, 'one of t1', 52]);
  });

  test('are the commands of each session, and the files and folders of the window', async () => {
    const atelier = { chat: { commands: async (id: string) => ({ whole: true, all: [{ name: `of-${id}`, about: '' }] }) }, files: { index: async () => [{ path: '/w/a.ts', rel: 'a.ts' }], folders: async () => [{ path: '/w/src', rel: 'src' }] } };
    vi.stubGlobal('window', { atelier: atelier as unknown as AtelierApi });
    commands.ask('t1');
    files.ask('/w');
    await vi.advanceTimersByTimeAsync(0);
    expect([commands.of('t1')?.all[0]?.name, files.of('/w')]).toEqual(['of-t1', { files: [{ path: '/w/a.ts', rel: 'a.ts' }], folders: [{ path: '/w/src', rel: 'src' }] }]);
  });
});
