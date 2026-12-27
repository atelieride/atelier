import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WrittenConversation } from '../claude-history';
import { installSaidIpc, SaidService, type SaidWorker } from './service';
import type { SaidAsk } from './worker';

vi.mock('electron', () => ({}));

const written: WrittenConversation = { sessionId: 's', cwd: '/p', title: 'T', prompt: 'p', branch: null, at: 1, path: '/h/s.jsonl', size: 9, mtimeMs: 7, active: true };

class FakeWorker implements SaidWorker {
  asked: SaidAsk[] = [];
  ended = false;
  private on_: Record<string, (x: unknown) => void> = {};
  postMessage(m: SaidAsk) { this.asked.push(m); }
  on(ev: string, cb: (x: unknown) => void) { this.on_[ev] = cb; }
  async terminate() { this.ended = true; return 0; }
  say(ev: string, x?: unknown) { this.on_[ev]!(x); }
}
let workers: FakeWorker[];
const service = (list = [written]) => {
  const conversations = vi.fn(async () => list);
  const elsewhere = new Set<string>();
  return { conversations, elsewhere, svc: new SaidService({ conversations, elsewhere: () => elsewhere, keepMs: 1000, spawn: () => { const w = new FakeWorker(); workers.push(w); return w; } }) };
};
beforeEach(() => { workers = []; vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());
const settle = () => vi.advanceTimersByTimeAsync(0);

test('a question goes to the worker with the project’s conversations; the next ones take the same list and worker', async () => {
  const { svc, conversations } = service();
  const a = svc.ask('/p', 'needle');
  await settle();
  const b = svc.ask('/p', 'needles');
  await settle();
  expect(conversations).toHaveBeenCalledTimes(1);
  expect(workers).toHaveLength(1);
  expect(workers[0]!.asked).toEqual([
    { id: 1, project: '/p', query: 'needle', files: [{ sessionId: 's', title: 'T', cwd: '/p', branch: null, path: '/h/s.jsonl', mtimeMs: 7, active: true }] },
    expect.objectContaining({ id: 2, query: 'needles' })
  ]);
  workers[0]!.say('message', { id: 2, hits: [], done: false });
  workers[0]!.say('message', { id: 1, hits: [], done: true });
  expect(await Promise.all([a, b])).toEqual([{ hits: [], done: true }, { hits: [], done: false }]);
  // Nobody asks for a while: its memory goes with it.
  await vi.advanceTimersByTimeAsync(999);
  expect(workers[0]!.ended).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(workers[0]!.ended).toBe(true);
});

test('the list is made again after a few seconds, one for each project; the worker stays through a long question', async () => {
  const { svc, conversations } = service();
  const ask = async (project: string) => { void svc.ask(project, 'needle'); await settle(); };
  await ask('/p');
  await ask('/q');
  await ask('/p');
  expect(conversations.mock.calls.map((c) => (c as unknown[])[0])).toEqual(['/p', '/q']);
  await vi.advanceTimersByTimeAsync(5000);
  await ask('/p');
  expect(conversations).toHaveBeenCalledTimes(3);
  expect(workers[0]!.asked.map((m) => m.project)).toEqual(['/p', '/q', '/p', '/p']);
  // Answered but for one: its reading may take long.
  for (const id of [1, 2, 3]) workers[0]!.say('message', { id, hits: [], done: true });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(workers[0]!.ended).toBe(false);
  // About to rest, and asked again.
  workers[0]!.say('message', { id: 4, hits: [], done: true });
  await vi.advanceTimersByTimeAsync(900);
  await ask('/p');
  await vi.advanceTimersByTimeAsync(60_000);
  expect(workers[0]!.ended).toBe(false);
});

test('a conversation at work where this window can\'t go is left out, as things are when the answer comes', async () => {
  const { svc, elsewhere } = service();
  const a = svc.ask('/p', 'needle');
  await settle();
  elsewhere.add('s');
  workers[0]!.say('message', { id: 1, hits: [{ sessionId: 's' }, { sessionId: 'other' }], done: true });
  expect(await a).toEqual({ hits: [{ sessionId: 'other' }], done: true });
});

test('nothing to look for, or in: no worker at all', async () => {
  const { svc } = service([]);
  expect([await svc.ask('/p', 'ab'), await svc.ask('/p', 'needle')]).toEqual([{ hits: [], done: true }, { hits: [], done: true }]);
  expect(workers).toEqual([]);
});

test('a worker that fails, or ends, answers with nothing, and the next question gets a new one', async () => {
  const { svc } = service();
  for (const [i, ev] of ['error', 'exit'].entries()) {
    const a = svc.ask('/p', 'needle');
    await settle();
    expect(workers).toHaveLength(i + 1);
    workers[i]!.say(ev, ev === 'exit' ? 1 : new Error('out of memory'));
    expect(await a).toEqual({ hits: [], done: true });
  }
  // The end of one already replaced changes nothing.
  const b = svc.ask('/p', 'needle');
  await settle();
  workers[0]!.say('exit', 1);
  workers[2]!.say('message', { id: 3, hits: [], done: false });
  expect(await b).toEqual({ hits: [], done: false });
});

test('the channel: a project window’s trusted page only', async () => {
  const ask = vi.fn(async () => ({ hits: [], done: true }));
  let fn!: (e: never, arg: unknown) => unknown;
  let trusted = true;
  installSaidIpc({ ask }, { projectOf: (id) => (id === 1 ? '/p' : null), isTrusted: () => trusted, handle: (_c, f) => { fn = f as never; } });
  const from = (id: number) => ({ sender: { id } }) as never;
  await fn(from(1), { query: 'needle' });
  expect(ask).toHaveBeenCalledWith('/p', 'needle');
  expect(() => fn(from(2), { query: 'needle' })).toThrow('unauthorized');
  expect(() => fn(from(1), { query: 'x'.repeat(201) })).toThrow();
  trusted = false;
  expect(() => fn(from(1), { query: 'needle' })).toThrow('unauthorized');
});
