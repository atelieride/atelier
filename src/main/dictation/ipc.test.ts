import { expect, test } from 'vitest';
import { IPC } from '@shared/api';
import type { LiveDictationEvent } from '@shared/dictation';
import { liveWindows, type LiveWc } from './ipc';
import type { DictationService } from './service';

/** A window's webContents: what it was sent, its 'destroyed' listeners, and closing it. */
function wc(id: number) {
  const sent: LiveDictationEvent[] = [];
  const gone = new Map<string, Set<() => void>>();
  const count = () => [...gone.values()].reduce((n, set) => n + set.size, 0);
  const fire = (ev: string) => { for (const fn of [...(gone.get(ev) ?? [])]) fn(); };
  let destroyed = false;
  const w: LiveWc = {
    id,
    isDestroyed: () => destroyed,
    send: (channel, e) => { expect(channel).toBe(IPC.evDictationLive); sent.push(e as LiveDictationEvent); },
    on: (ev, fn) => { (gone.get(ev) ?? gone.set(ev, new Set()).get(ev)!).add(fn); },
    removeListener: (ev, fn) => { gone.get(ev)?.delete(fn); }
  };
  return {
    w, sent, listeners: count,
    close: () => { destroyed = true; fire('destroyed'); gone.clear(); },
    navigate: () => fire('did-navigate'),
    crash: () => fire('render-process-gone')
  };
}

/** The service as the windows see it: one dictation at a time, its window's events through `send`. */
function service(o: { startEnds?: boolean } = {}) {
  let send: ((e: LiveDictationEvent) => void) | null = null;
  const calls: string[] = [];
  const s: Pick<DictationService, 'liveStart' | 'liveStop' | 'liveCancel'> = {
    liveStart: async (a) => {
      if (send) return { ok: false, reason: 'busy' };
      send = a.send;
      if (o.startEnds) { const f = send; send = null; f({ kind: 'error', code: 'mic-denied' }); f({ kind: 'ended', cancelled: false }); }
      return { ok: true };
    },
    liveStop: () => { calls.push('stop'); const f = send; send = null; f?.({ kind: 'ended', cancelled: false }); },
    liveCancel: () => { calls.push('cancel'); const f = send; send = null; f?.({ kind: 'ended', cancelled: true }); }
  };
  return { s, calls, emit: (e: LiveDictationEvent) => send?.(e) };
}

const ctx = { sessions: [], branch: null, files: [], identifiers: [] };

test('a live dictation\'s events go to the window that started it; only that window stops or cancels it', async () => {
  const { s, calls, emit } = service();
  const live = liveWindows(s);
  const a = wc(1);
  const b = wc(2);
  expect(await live.start(a.w, ctx, 'atelier')).toEqual({ ok: true });
  expect(await live.start(b.w, ctx, 'atelier')).toEqual({ ok: false, reason: 'busy' });
  emit({ kind: 'firm', text: 'Ciao.' });
  live.stop(b.w);
  live.cancel(b.w);
  expect(calls).toEqual([]);
  live.stop(a.w);
  expect(calls).toEqual(['stop']);
  expect(a.sent).toEqual([{ kind: 'firm', text: 'Ciao.' }, { kind: 'ended', cancelled: false }]);
  expect(b.sent).toEqual([]);
  // Ended: the window's listener goes, and nothing it does reaches the next one's dictation.
  expect(a.listeners()).toBe(0);
  expect(await live.start(b.w, ctx, null)).toEqual({ ok: true });
  live.cancel(a.w);
  a.close();
  expect(calls).toEqual(['stop']);
  live.cancel(b.w);
  expect(calls).toEqual(['stop', 'cancel']);
});

test('closing the window cancels its dictation; its listeners per dictation, removed when it ends', async () => {
  const { s, calls } = service();
  const live = liveWindows(s);
  const a = wc(1);
  for (let i = 0; i < 3; i++) { await live.start(a.w, ctx, null); live.stop(a.w); }
  expect(a.listeners()).toBe(0);
  await live.start(a.w, ctx, null);
  expect(a.listeners()).toBe(3);
  a.close();
  expect(calls.at(-1)).toBe('cancel');
  expect(a.sent.filter((e) => e.kind === 'ended')).toHaveLength(3);
});

test('a window closed while its dictation was starting cancels it', async () => {
  const { s, calls } = service();
  const live = liveWindows(s);
  const a = wc(1);
  const started = live.start(a.w, ctx, null);
  a.close();
  expect(await started).toEqual({ ok: true });
  expect(calls).toEqual(['cancel']);
  expect(a.listeners()).toBe(0);
});

test('the window starting a dictation owns it from the first moment: its stop and cancel reach the service while it loads', async () => {
  const calls: string[] = [];
  let send: ((e: LiveDictationEvent) => void) | null = null;
  let answer: ((r: { ok: true } | { ok: false; reason: 'not-ready' | 'busy' }) => void) | null = null;
  const live = liveWindows({
    liveStart: (a) => { send = a.send; return new Promise((r) => { answer = r; }); },
    liveStop: () => { calls.push('stop'); },
    liveCancel: () => { calls.push('cancel'); send?.({ kind: 'ended', cancelled: true }); }
  });
  const a = wc(1);
  const b = wc(2);
  const started = live.start(a.w, ctx, null);
  expect(await live.start(b.w, ctx, null)).toEqual({ ok: false, reason: 'busy' });
  live.stop(b.w);
  live.cancel(b.w);
  expect(calls).toEqual([]);
  live.stop(a.w);
  live.cancel(a.w);
  expect(calls).toEqual(['stop', 'cancel']);
  answer!({ ok: true });
  expect(await started).toEqual({ ok: true });
  expect(a.sent).toEqual([{ kind: 'ended', cancelled: true }]);
  expect(a.listeners()).toBe(0);
});

test('a start the service refuses leaves no owner and no listener', async () => {
  const calls: string[] = [];
  const live = liveWindows({ liveStart: async () => ({ ok: false, reason: 'not-ready' }), liveStop: () => { calls.push('stop'); }, liveCancel: () => { calls.push('cancel'); } });
  const a = wc(1);
  expect(await live.start(a.w, ctx, null)).toEqual({ ok: false, reason: 'not-ready' });
  expect(a.listeners()).toBe(0);
  live.cancel(a.w);
  a.close();
  expect(calls).toEqual([]);
  expect(a.sent).toEqual([]);
});

test('a dictation that ended while it started leaves no listener and no owner', async () => {
  const { s, calls } = service({ startEnds: true });
  const live = liveWindows(s);
  const a = wc(1);
  await live.start(a.w, ctx, null);
  expect(a.sent).toEqual([{ kind: 'error', code: 'mic-denied' }, { kind: 'ended', cancelled: false }]);
  expect(a.listeners()).toBe(0);
  live.cancel(a.w);
  expect(calls).toEqual([]);
});

for (const [what, act] of [['reloads', (a: ReturnType<typeof wc>) => a.navigate()], ['crashes', (a: ReturnType<typeof wc>) => a.crash()]] as const) {
  test(`a window that ${what} while it dictates cancels it, frees the microphone for the next start and leaves no listener`, async () => {
    const { s, calls } = service();
    const live = liveWindows(s);
    const a = wc(1);
    const b = wc(2);
    await live.start(a.w, ctx, null);
    expect(a.listeners()).toBe(3);
    act(a);
    expect(calls).toEqual(['cancel']);
    expect(a.listeners()).toBe(0);
    expect(await live.start(b.w, ctx, null)).toEqual({ ok: true });
  });
}

test('a service that throws while starting leaves no owner and no listener', async () => {
  const live = liveWindows({ liveStart: async () => { throw new Error('boom'); }, liveStop: () => undefined, liveCancel: () => undefined });
  const a = wc(1);
  await expect(live.start(a.w, ctx, null)).rejects.toThrow('boom');
  expect(a.listeners()).toBe(0);
  expect(await liveWindows(service().s).start(wc(2).w, ctx, null)).toEqual({ ok: true });
  // The same window may start again: it is no longer the owner.
  const again = liveWindows({ liveStart: async () => ({ ok: true }), liveStop: () => undefined, liveCancel: () => undefined });
  expect(await again.start(a.w, ctx, null)).toEqual({ ok: true });
});
