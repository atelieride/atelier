import { afterEach, describe, expect, test, vi } from 'vitest';
import { initPlatform, resetPlatformForTests } from '@shared/platform';
import { IPC } from '@shared/api';
import type { AdoptRequest } from '@shared/popout';
import type { DbScope } from '@shared/databases';
import { ADOPT_TIMEOUT_MS, ADOPT_WINDOW_MS, BACK_MS, TabMover, type MoverDeps } from './tab-mover';
import { parcelFiles, parcelTerminals, type MoveAsk, type Parcel } from '@shared/move-parcel';
import type { Plan } from './move-plan';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, toOut } from './cpath';
import { WindowScope } from './window-scope';

// Moving a file or a plain terminal to another project's window.

const A = { wcId: 1, root: '/a', popout: false };
const POP = { wcId: 7, root: '/a', popout: true };

function setup(o: Partial<MoverDeps> = {}, grants: Record<string, 'edit' | 'read'> = { '/a /out/granted.ts': 'edit', '/a /out/img.png': 'read' }) {
  const log: string[] = [];
  const asked: AdoptRequest[] = [];
  const timers: (() => void)[] = [];
  const terms: Record<string, { projectRoot: string; session: unknown; title?: string }> = { t1: { projectRoot: '/a', session: null }, s1: { projectRoot: '/a', session: { sessionId: 'x' }, title: 'api' }, s2: { projectRoot: '/a', session: { sessionId: 'y' }, title: 'web' } };
  const questions: (MoveAsk | { end: number })[] = [];
  const b = {
    id: 2, reveal: () => log.push('reveal b'),
    send: (ch: string, p?: unknown) => {
      log.push(`send ${ch}`);
      if (ch === IPC.evAdopt) asked.push(p as AdoptRequest);
      if (ch === IPC.evMoveAsk) questions.push(p as MoveAsk);
      if (ch === IPC.evMoveAskEnd) questions.push({ end: (p as { id: number }).id });
    }
  };
  /** What the next plan says (the folder a move adds, whether the target is asked). */
  const next: { add: string | null; ask?: boolean; refuse?: Plan } = { add: '/a/n8n' };
  const deps: MoverDeps = {
    projectWindow: (root) => (root === '/b' ? b : null),
    inside: (root, p) => p.startsWith(`${root}/`),
    grantMode: (root, p) => grants[`${root} ${p}`] ?? null,
    grant: (root, p, mode) => { log.push(`grant ${root} ${p} ${mode}`); return true; },
    revoke: (root, p) => log.push(`revoke ${root} ${p}`),
    relOf: (root, p) => (p.startsWith(`${root}/`) ? p.slice(root.length + 1) : p),
    terminal: (id) => terms[id] ?? null,
    rehome: (ids, from, to) => { log.push(`rehome ${ids.join(',')} ${from} ${to}`); for (const id of ids) terms[id] = { ...terms[id]!, projectRoot: to }; },
    popoutKey: (wcId) => (wcId === 7 ? 'f:/a/x.ts' : null),
    closePopout: (wcId) => log.push(`close popout ${wcId}`),
    holdPopout: (wcId, on) => log.push(`hold ${wcId} ${on}`),
    poppedOut: () => false,
    setTimer: (fn) => { timers.push(fn); return { clear: () => {} }; },
    plan: (_from, _to, key, parcel) => next.refuse ?? { ok: true, add: next.add, ask: next.ask ?? (next.add !== null || parcel.kind !== 'tab'), terminals: parcelTerminals(parcel, key), files: parcelFiles(parcel) },
    addFolder: (root, path) => { log.push(`add ${root} ${path}`); return true; },
    removeFolder: (root, path) => log.push(`remove ${root} ${path}`),
    now: () => clock.now,
    ...o
  };
  const clock = { now: 1000 };
  const mover = new TabMover(deps);
  /** B answers the last adopt request. */
  const answer = (ok: boolean, reason?: 'open-there', from = 2) => mover.adopted(from, { id: asked.at(-1)!.id, ok, ...(reason ? { reason } : {}) });
  /** B answers the question it was asked last. */
  const choose = (choice: 'move' | 'cancel' | 'limit-workspaces', from = 2) => mover.answerMove(from, { id: (questions.at(-1) as MoveAsk).id, choice });
  return { mover, log, asked, timers, answer, questions, choose, next, clock, terms };
}

describe('files', () => {
  afterEach(() => { resetPlatformForTests(); });

  test("an extra folder's file is inside its window on either side of a move: the other window gets an edit grant, the window holding it none", async () => {
    // Real folders: the machine's platform (Windows: main's canonical C:/ paths).
    initPlatform(process.platform);
    const mk = (n: string) => toOut(realpathSync(mkdtempSync(join(tmpdir(), n))));
    const [pa, pb, xa, xb] = [mk('atl-mv-a-'), mk('atl-mv-b-'), mk('atl-mv-xa-'), mk('atl-mv-xb-')];
    writeFileSync(join(xa, 'x.ts'), '');
    writeFileSync(join(xb, 'y.ts'), '');
    const scope = new WindowScope();
    scope.set(pa, [{ path: xa, color: 2 }]);
    scope.set(pb, [{ path: xb, color: 3 }]);
    const asked: AdoptRequest[] = [];
    const b = { id: 2, send: (ch: string, p?: unknown) => { if (ch === IPC.evAdopt) asked.push(p as AdoptRequest); }, reveal: () => {} };
    const from = { wcId: 1, root: pa, popout: false };
    const world = (grants: Record<string, 'edit' | 'read'>) => setup({
      projectWindow: (root) => (root === pb ? b : null),
      inside: (root, p) => scope.inside(root, p) !== null,
      relOf: (root, p) => (scope.inside(root, p) ? p.slice(scope.rootFor(root, p).length + 1) : p)
    }, grants);
    // A's extra folder's file to B: A may edit it (its project file), B gets an edit grant.
    const t = world({});
    const p = t.mover.move(from, { to: pb, key: `f:${join(xa, 'x.ts')}` });
    await Promise.resolve();
    expect(t.log[0]).toBe(`grant ${pb} ${join(xa, 'x.ts')} edit`);
    t.mover.adopted(2, { id: asked.at(-1)!.id, ok: true });
    expect(await p).toEqual({ ok: true });
    // B's extra folder's file, granted in A, to B: B's own file, nothing granted; its name relative to B's folder.
    const u = world({ [`${pa} ${join(xb, 'y.ts')}`]: 'edit' });
    const q = u.mover.move(from, { to: pb, key: `f:${join(xb, 'y.ts')}` });
    await Promise.resolve();
    expect(u.log.filter((l) => l.startsWith('grant'))).toEqual([]);
    expect(asked.at(-1)!.payload).toMatchObject({ kind: 'file', rel: 'y.ts' });
    u.mover.adopted(2, { id: asked.at(-1)!.id, ok: true });
    expect(await q).toEqual({ ok: true });
    // Once B's folder is removed, the same move grants again.
    scope.set(pb, []);
    const v = world({ [`${pa} ${join(xb, 'y.ts')}`]: 'edit' });
    const r = v.mover.move(from, { to: pb, key: `f:${join(xb, 'y.ts')}` });
    await Promise.resolve();
    expect(v.log[0]).toBe(`grant ${pb} ${join(xb, 'y.ts')} edit`);
    v.mover.adopted(2, { id: asked.at(-1)!.id, ok: true });
    await r;
  });
  test('a project file: B is asked to adopt it (rel to B, its view mode, buffer, drop point, a deadline); once B says yes, B comes forward', async () => {
    const t = setup();
    const handoff = { path: '/a/x.ts', state: { doc: 'x', selection: null }, saved: null, stamp: null, eol: 'lf' as const, scrollTop: 0 };
    const before = Date.now();
    const p = t.mover.move(A, { to: '/b', key: 'f:/a/x.ts', payload: { kind: 'file', rel: 'x.ts', mode: 'diff' }, handoff, at: { x: 5, y: 6 } });
    await Promise.resolve();
    expect(t.asked).toEqual([{ id: expect.any(Number), key: 'f:/a/x.ts', payload: { kind: 'file', rel: '/a/x.ts', mode: 'diff' }, handoff, at: { x: 5, y: 6 }, deadline: expect.any(Number) }]);
    // B may take it only while A still waits for it (no buffer adopted after A gave up).
    expect(t.asked[0]!.deadline).toBeGreaterThanOrEqual(before + ADOPT_WINDOW_MS);
    expect(t.asked[0]!.deadline).toBeLessThan(Date.now() + ADOPT_TIMEOUT_MS);
    // Outside B: granted for B (edit, as A has it as a project file) before B is asked.
    expect(t.log.slice(0, 2)).toEqual(['grant /b /a/x.ts edit', `send ${IPC.evAdopt}`]);
    t.answer(true);
    expect(await p).toEqual({ ok: true });
    expect(t.log.at(-1)).toBe('reveal b');
  });
  test('a file A only has read-only (a Claude temp image) stays read-only in B', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 'f:/out/img.png' });
    await Promise.resolve();
    expect(t.log[0]).toBe('grant /b /out/img.png read');
    t.answer(true);
    await p;
  });
  test('a file A may edit that B holds only read-only (a link opened it there) becomes editable in B; refused, B keeps its read grant', async () => {
    const tmp = '/tmp/claude-501/p/s/scratchpad/draft.md';
    const t = setup({}, { [`/a ${tmp}`]: 'edit', [`/b ${tmp}`]: 'read' });
    const p = t.mover.move(A, { to: '/b', key: `f:${tmp}` });
    await Promise.resolve();
    expect(t.log[0]).toBe(`grant /b ${tmp} edit`);
    t.answer(true);
    expect(await p).toEqual({ ok: true });
    const q = t.mover.move(A, { to: '/b', key: `f:${tmp}` });
    await Promise.resolve();
    t.answer(false, 'open-there');
    await q;
    expect(t.log.slice(-2)).toEqual([`revoke /b ${tmp}`, `grant /b ${tmp} read`]);
    // The other way, A read-only and B editable: nothing to grant.
    const u = setup({}, { [`/a ${tmp}`]: 'read', [`/b ${tmp}`]: 'edit' });
    const r = u.mover.move(A, { to: '/b', key: `f:${tmp}` });
    await Promise.resolve();
    u.answer(true);
    await r;
    expect(u.log.some((l) => l.startsWith('grant') || l.startsWith('revoke'))).toBe(false);
  });

  test('a file inside B, or one B has granted already, needs no grant; its rel is B\'s', async () => {
    const t = setup({}, { '/a /b/y.ts': 'edit', '/a /out/granted.ts': 'edit', '/b /out/granted.ts': 'edit' });
    const p = t.mover.move(A, { to: '/b', key: 'f:/b/y.ts' });
    await Promise.resolve();
    expect(t.asked[0]!.payload).toEqual({ kind: 'file', rel: 'y.ts', mode: 'margin' });
    t.answer(true);
    expect(await p).toEqual({ ok: true });
    const q = t.mover.move(A, { to: '/b', key: 'f:/out/granted.ts' });
    await Promise.resolve();
    t.answer(false, 'open-there');
    await q;
    expect(t.log.some((l) => l.startsWith('grant') || l.startsWith('revoke'))).toBe(false);
  });
  test('B refuses (it shows that file, the buffer has changes): A keeps everything, the grant made for the move goes', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 'f:/a/x.ts' });
    await Promise.resolve();
    t.answer(false, 'open-there');
    expect(await p).toEqual({ ok: false, reason: 'refused' });
    expect(t.log).toContain('revoke /b /a/x.ts');
    expect(t.log).not.toContain('reveal b');
  });
  test('B never answers: the move fails after the timeout (the grant goes too); a late or foreign answer changes nothing', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 'f:/a/x.ts' });
    await Promise.resolve();
    t.answer(true, undefined, 99);
    t.timers[0]!();
    expect(await p).toEqual({ ok: false, reason: 'failed' });
    expect(t.log).toContain('revoke /b /a/x.ts');
    t.answer(true);
    expect(ADOPT_TIMEOUT_MS).toBe(3000);
  });
  test('refused before asking: an untitled buffer, a file A may not read, a grant B can\'t get, its own window, no such window', async () => {
    const t = setup({ grant: () => false });
    expect(await t.mover.move(A, { to: '/b', key: 'f:untitled-1' })).toEqual({ ok: false, reason: 'failed' });
    expect(await t.mover.move(A, { to: '/b', key: 'f:/etc/passwd' })).toEqual({ ok: false, reason: 'failed' });
    expect(await t.mover.move(A, { to: '/b', key: 'f:/out/granted.ts' })).toEqual({ ok: false, reason: 'failed' });
    expect(await t.mover.move(A, { to: '/a', key: 'f:/a/x.ts' })).toEqual({ ok: false, reason: 'failed' });
    expect(await t.mover.move(A, { to: '/c', key: 'f:/a/x.ts' })).toEqual({ ok: false, reason: 'failed' });
    expect(await t.mover.move(A, { to: '/b', key: 'services' })).toEqual({ ok: false, reason: 'failed' });
    expect(t.asked).toEqual([]);
  });
  test('from the project window, a tab that lives in one of its pop-outs never moves (its buffer is there)', async () => {
    const t = setup({ poppedOut: (root, key) => root === '/a' && key === 'f:/a/x.ts' });
    expect(await t.mover.move(A, { to: '/b', key: 'f:/a/x.ts' })).toEqual({ ok: false, reason: 'failed' });
    expect(t.mover.canMove('/a', 'f:/a/x.ts', '/b')).toBe(true);
    const p = t.mover.move(POP, { to: '/b', key: 'f:/a/x.ts' });
    await Promise.resolve();
    t.answer(true);
    expect(await p).toEqual({ ok: true });
  });
});

describe('terminals', () => {
  test('a plain terminal: its home first (lists go out), then B adopts it where it was dropped; B comes forward', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:t1', at: { x: 1, y: 2 } });
    await Promise.resolve();
    expect(t.log).toEqual(['rehome t1 /a /b', `send ${IPC.evAdopt}`]);
    expect(t.asked[0]).toEqual({ id: expect.any(Number), key: 't:t1', at: { x: 1, y: 2 }, deadline: expect.any(Number) });
    t.answer(true);
    expect(await p).toEqual({ ok: true });
    expect(t.log.at(-1)).toBe('reveal b');
  });
  test('B didn\'t take it (it never listed it, or no answer): it goes back home, the move fails', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:t1' });
    await Promise.resolve();
    t.answer(false);
    expect(await p).toEqual({ ok: false, reason: 'failed' });
    expect(t.log).toEqual(['rehome t1 /a /b', `send ${IPC.evAdopt}`, 'rehome t1 /b /a']);
  });
  test('a terminal of another project never moves, nor one atelierd doesn\'t list', async () => {
    const t = setup();
    expect(await t.mover.move({ ...A, root: '/z' }, { to: '/b', key: 't:t1' })).toEqual({ ok: false, reason: 'failed' });
    expect(await t.mover.move(A, { to: '/b', key: 't:gone' })).toEqual({ ok: false, reason: 'failed' });
    expect(t.log).toEqual([]);
  });
});

describe('from a pop-out', () => {
  test('its own tab only; held while B decides (no Move Back or drag meanwhile); once B says yes the pop-out closes for good', async () => {
    const t = setup();
    expect(await t.mover.move(POP, { to: '/b', key: 'f:/a/other.ts' })).toEqual({ ok: false, reason: 'failed' });
    const p = t.mover.move(POP, { to: '/b', key: 'f:/a/x.ts' });
    await Promise.resolve();
    expect(t.log).toContain('hold 7 true');
    t.answer(true);
    expect(await p).toEqual({ ok: true });
    expect(t.log.slice(-3)).toEqual(['hold 7 false', 'close popout 7', 'reveal b']);
  });
  test('refused: the pop-out stays, let go', async () => {
    const t = setup();
    const p = t.mover.move(POP, { to: '/b', key: 'f:/a/x.ts' });
    await Promise.resolve();
    t.answer(false, 'open-there');
    await p;
    expect(t.log).not.toContain('close popout 7');
    expect(t.log).toContain('hold 7 false');
  });
});

describe('table tabs', () => {
  const ORDERS = 'db:c0123456789ab/public/orders';
  const PAYLOAD = { kind: 'db' as const, connId: 'c0123456789ab', schema: 'public', name: 'orders', view: 'structure' as const, rel: 'view' as const };
  const scopes: Record<string, DbScope> = { c0123456789ab: { kind: 'all' }, c00000000000a: { kind: 'project', root: '/a' }, c00000000000b: { kind: 'project', root: '/b' } };
  const dbScope = (id: string) => scopes[id] ?? null;
  test('a connection shown in every project: B adopts the tab with its payload; nothing granted, nothing rehomed, B comes forward', async () => {
    const t = setup({ dbScope });
    const p = t.mover.move(A, { to: '/b', key: ORDERS, payload: PAYLOAD, at: { x: 1, y: 2 } });
    await Promise.resolve();
    expect(t.asked).toEqual([{ id: expect.any(Number), key: ORDERS, payload: PAYLOAD, at: { x: 1, y: 2 }, deadline: expect.any(Number) }]);
    t.answer(true);
    expect(await p).toEqual({ ok: true });
    expect(t.log).toEqual([`send ${IPC.evAdopt}`, 'reveal b']);
  });
  test('B didn\'t take it: the move fails, A keeps it', async () => {
    const t = setup({ dbScope });
    const p = t.mover.move(A, { to: '/b', key: ORDERS, payload: PAYLOAD });
    await Promise.resolve();
    t.answer(false);
    expect(await p).toEqual({ ok: false, reason: 'failed' });
  });
  test('refused, B never asked: a connection of one project (A\'s, even B\'s), one main doesn\'t know, a malformed key, no way to know', async () => {
    const t = setup({ dbScope });
    for (const key of ['db:c00000000000a/public/orders', 'db:c00000000000b/public/orders', 'db:c00000000000f/public/orders', 'db:c0123456789ab/public', 'db:nope']) {
      expect(t.mover.canMove('/a', key, '/b'), key).toBe(false);
      expect(await t.mover.move(A, { to: '/b', key, payload: PAYLOAD }), key).toEqual({ ok: false, reason: 'failed' });
    }
    expect(setup().mover.canMove('/a', ORDERS, '/b')).toBe(false);
    expect(t.asked).toEqual([]);
    expect(t.mover.canMove('/a', ORDERS, '/b')).toBe(true);
    expect(t.mover.canMove('/a', 'db:c0123456789ab', '/b')).toBe(true);
  });
  test('a table tab moves with its own payload only: none (B would have nothing to show), or another kind, is refused', async () => {
    const t = setup({ dbScope });
    expect(await t.mover.move(A, { to: '/b', key: ORDERS })).toEqual({ ok: false, reason: 'failed' });
    expect(await t.mover.move(A, { to: '/b', key: ORDERS, payload: { kind: 'file', rel: 'x', mode: 'margin' } })).toEqual({ ok: false, reason: 'failed' });
    expect(t.asked).toEqual([]);
  });
});

test('canMove: what a drag may offer to another window (the same rules, nothing asked)', () => {
  const t = setup();
  expect(t.mover.canMove('/a', 'f:/a/x.ts', '/b')).toBe(true);
  expect(t.mover.canMove('/a', 't:t1', '/b')).toBe(true);
  expect(t.mover.canMove('/a', 't:s1', '/b')).toBe(true);
  expect(t.mover.canMove('/a', 'place:w1', '/b')).toBe(true);
  expect(t.mover.canMove('/a', 'place:w1', '/a')).toBe(false);
  expect(t.mover.canMove('/a', 'f:untitled-1', '/b')).toBe(false);
  expect(t.mover.canMove('/a', 'review', '/b')).toBe(false);
  expect(t.mover.canMove('/a', 'f:/a/x.ts', '/a')).toBe(false);
  expect(t.mover.canMove('/a', 'f:/a/x.ts', '/c')).toBe(false);
  expect(t.log).toEqual([]);
});

describe('Claude sessions, workspaces and activities', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const tab: Parcel = { kind: 'tab', places: [], members: {}, folder: '/a/n8n', pins: ['s1'] };
  const place = { id: 'w1', name: 'n8n', color: 3, folder: '/a/n8n', order: ['t:s1', 't:t1', 'f:/a/n8n/flow.json'], active: 't:s1', layout: null };
  const ws: Parcel = { kind: 'workspace', places: [place], members: { s1: 'w1', t1: 'w1' }, folder: '/a/n8n', pins: [] };

  test('a session that adds a folder: B is asked first, with no time limit; Move adds the folder, then the terminal moves, then B adopts', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    expect(t.questions).toEqual([{ id: expect.any(Number), from: { root: '/a', name: 'a' }, what: { kind: 'tab', name: 'api', sessions: 1, terminals: 0, files: 0, split: false }, add: { name: 'n8n', path: '/a/n8n' } }]);
    expect(t.timers).toHaveLength(0);
    expect(t.log).toEqual([`send ${IPC.evMoveAsk}`]);
    t.choose('move');
    await tick();
    expect(t.log).toEqual([`send ${IPC.evMoveAsk}`, 'add /b /a/n8n', 'rehome s1 /a /b', `send ${IPC.evAdopt}`]);
    expect(t.asked[0]).toMatchObject({ key: 't:s1', parcel: tab, from: { root: '/a', name: 'a' }, added: '/a/n8n', back: expect.any(String) });
    t.answer(true);
    expect(await p).toEqual({ ok: true });
    expect(t.log.at(-1)).toBe('reveal b');
  });

  test('a session that adds nothing moves at once, as a plain terminal does', async () => {
    const t = setup();
    t.next.add = null;
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    expect(t.questions).toEqual([]);
    expect(t.log).toEqual(['rehome s1 /a /b', `send ${IPC.evAdopt}`]);
    t.answer(true);
    expect(await p).toEqual({ ok: true });
  });

  test('Cancel: nothing added, nothing moved', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    t.choose('cancel');
    expect(await p).toEqual({ ok: false, reason: 'canceled' });
    expect(t.log).toEqual([`send ${IPC.evMoveAsk}`]);
  });

  test('B can\'t hold another workspace: refused with the reason, nothing moved', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 'place:w1', parcel: ws });
    await tick();
    t.choose('limit-workspaces');
    expect(await p).toEqual({ ok: false, reason: 'why', why: { reason: 'limit', what: 'workspaces' } });
    expect(t.log).toEqual([`send ${IPC.evMoveAsk}`]);
  });

  test('either window closing ends the question: B\'s goes away, nothing moved, nothing left pending', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    const id = (t.questions[0] as MoveAsk).id;
    t.mover.cancel(A.wcId);
    expect(await p).toEqual({ ok: false, reason: 'canceled' });
    expect(t.questions.at(-1)).toEqual({ end: id });
    // A late answer changes nothing; a new move from A is not "pending".
    t.mover.answerMove(2, { id, choice: 'move' });
    expect(t.log).toEqual([`send ${IPC.evMoveAsk}`, `send ${IPC.evMoveAskEnd}`]);
    const q = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    t.mover.cancel(2);
    expect(await q).toEqual({ ok: false, reason: 'canceled' });
  });

  test('one move at a time from a window; answers only from the window asked', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    expect(await t.mover.move(A, { to: '/b', key: 't:s2', parcel: tab })).toEqual({ ok: false, reason: 'why', why: { reason: 'pending' } });
    t.choose('move', 9);
    await tick();
    expect(t.log).toEqual([`send ${IPC.evMoveAsk}`]);
    t.choose('cancel');
    await p;
  });

  test('B never adopts after Move: the terminal goes back home, the folder the move added goes, the move fails', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    t.choose('move');
    await tick();
    t.timers.at(-1)!();
    expect(await p).toEqual({ ok: false, reason: 'failed' });
    expect(t.log.slice(-2)).toEqual(['rehome s1 /b /a', 'remove /b /a/n8n']);
  });

  test('the plan changed while B was asked (the session resumed, a pop-out opened): nothing moves', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    t.next.refuse = { ok: false, why: { reason: 'popout' } };
    t.choose('move');
    expect(await p).toEqual({ ok: false, reason: 'why', why: { reason: 'popout' } });
    expect(t.log).toEqual([`send ${IPC.evMoveAsk}`]);
  });

  test('a refused plan: B is never asked', async () => {
    const t = setup();
    t.next.refuse = { ok: false, why: { reason: 'session-folder', session: 'web', folder: 'personal' } };
    expect(await t.mover.move(A, { to: '/b', key: 'place:w1', parcel: ws })).toEqual({ ok: false, reason: 'why', why: { reason: 'session-folder', session: 'web', folder: 'personal' } });
    t.next.refuse = { ok: false };
    expect(await t.mover.move(A, { to: '/b', key: 'place:w1', parcel: ws })).toEqual({ ok: false, reason: 'failed' });
    // A place needs its parcel; a pop-out never sends one.
    expect(await t.mover.move(A, { to: '/b', key: 'place:w1' })).toEqual({ ok: false, reason: 'failed' });
    expect(t.log).toEqual([]);
  });

  test('a workspace: always asked; its terminals all move, its files outside B granted; refused by B, everything goes back', async () => {
    const t = setup();
    t.next.add = null;
    const p = t.mover.move(A, { to: '/b', key: 'place:w1', parcel: ws });
    await tick();
    expect(t.questions[0]).toMatchObject({ what: { kind: 'workspace', name: 'n8n', sessions: 1, terminals: 1, files: 1, split: false }, add: null });
    t.choose('move');
    await tick();
    // Its terminals change window together (one save, one list for the windows), and come back together.
    expect(t.log.slice(1)).toEqual(['grant /b /a/n8n/flow.json edit', 'rehome s1,t1 /a /b', `send ${IPC.evAdopt}`]);
    expect(t.asked[0]!.files).toEqual([{ path: '/a/n8n/flow.json', rel: '/a/n8n/flow.json' }]);
    t.answer(false);
    expect(await p).toEqual({ ok: false, reason: 'failed' });
    expect(t.log.slice(-2)).toEqual(['rehome s1,t1 /b /a', 'revoke /b /a/n8n/flow.json']);
  });

  test('Move Back: from the window it went to, with its token, once, within a minute; no question', async () => {
    const t = setup();
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    t.choose('move');
    await tick();
    const token = t.asked[0]!.back!;
    t.answer(true);
    await p;
    const B = { wcId: 2, root: '/b', popout: false };
    // From another window, or to another one: refused.
    expect(await t.mover.move({ ...B, root: '/c' }, { to: '/a', key: 't:s1', parcel: tab, back: token })).toEqual({ ok: false, reason: 'failed' });
    t.log.length = 0;
    t.next.add = null;
    const projectWindow = (root: string) => (root === '/a' ? { id: 1, send: (ch: string, x?: unknown) => { t.log.push(`send ${ch}`); if (ch === IPC.evAdopt) t.asked.push(x as AdoptRequest); }, reveal: () => t.log.push('reveal a') } : null);
    const back = new TabMover({ ...(t.mover as unknown as { d: MoverDeps }).d, projectWindow });
    // A fresh mover knows no token: Move Back is only for the move this mover made.
    expect(await back.move(B, { to: '/a', key: 't:s1', parcel: tab, back: token })).toEqual({ ok: false, reason: 'failed' });
    (t.mover as unknown as { d: MoverDeps }).d.projectWindow = projectWindow;
    t.terms.s1!.projectRoot = '/b';
    const q = t.mover.move(B, { to: '/a', key: 't:s1', parcel: tab, back: token });
    await tick();
    expect(t.questions).toHaveLength(1);
    expect(t.asked.at(-1)).not.toHaveProperty('back');
    t.mover.adopted(1, { id: t.asked.at(-1)!.id, ok: true });
    expect(await q).toEqual({ ok: true });
    // Once only.
    expect(await t.mover.move(B, { to: '/a', key: 't:s1', parcel: tab, back: token })).toEqual({ ok: false, reason: 'failed' });
  });

  test('Move Back\'s token lasts a minute', async () => {
    const t = setup();
    t.next.add = null;
    const p = t.mover.move(A, { to: '/b', key: 't:s1', parcel: tab });
    await tick();
    const token = t.asked[0]!.back!;
    t.answer(true);
    await p;
    t.clock.now += BACK_MS + 1;
    expect(await t.mover.move({ wcId: 2, root: '/b', popout: false }, { to: '/a', key: 't:s1', parcel: tab, back: token })).toEqual({ ok: false, reason: 'failed' });
  });
});

describe('moving what uses a folder out (Remove › Move to …)', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const place = { id: 'w1', name: 'n8n', color: 3, folder: '/a/n8n', order: ['t:s1', 't:t1'], active: 't:s1', layout: null };
  const ws: Parcel = { kind: 'workspace', places: [place], members: { s1: 'w1', t1: 'w1' }, folder: '/a/n8n', pins: [] };
  const tab: Parcel = { kind: 'tab', places: [], members: {}, folder: null, pins: [] };

  test('every part planned first: one refused, none moves (no folder, no terminal, nothing asked there)', async () => {
    let n = 0;
    const t = setup({
      plan: (_f, _t, key, parcel) => (++n === 2 ? { ok: false, why: { reason: 'session-folder', session: 'web', folder: 'a' } } : { ok: true, add: null, ask: true, terminals: parcelTerminals(parcel, key), files: [] })
    });
    const r = await t.mover.moveAll(A, '/b', [{ key: 'place:w1', parcel: ws }, { key: 't:s2', parcel: tab }]);
    expect(r).toEqual({ moved: [], result: { ok: false, reason: 'why', why: { reason: 'session-folder', session: 'web', folder: 'a' } } });
    expect(t.log).toEqual([]);
  });

  test('all planned: each moves in turn with no question there (chosen here), no Move Back; a plain file and terminal too', async () => {
    const t = setup();
    t.next.add = null;
    t.terms.t2 = { projectRoot: '/a', session: null };
    const p = t.mover.moveAll(A, '/b', [{ key: 'place:w1', parcel: ws }, { key: 't:s2', parcel: tab }, { key: 't:t2' }, { key: 'f:/a/n8n/flow.json', payload: { kind: 'file', rel: 'n8n/flow.json', mode: 'diff' } }]);
    for (let i = 0; i < 4; i++) {
      await vi.waitFor(() => expect(t.asked).toHaveLength(i + 1));
      t.answer(true);
    }
    expect(await p).toEqual({ moved: ['place:w1', 't:s2', 't:t2', 'f:/a/n8n/flow.json'], result: { ok: true } });
    expect(t.questions).toEqual([]);
    expect(t.asked.map((a) => a.back)).toEqual([undefined, undefined, undefined, undefined]);
    expect(t.asked[0]).toMatchObject({ key: 'place:w1', parcel: ws, from: { root: '/a', name: 'a' } });
    // A file keeps how it was shown.
    expect(t.asked[3]).toMatchObject({ key: 'f:/a/n8n/flow.json', payload: { kind: 'file', rel: '/a/n8n/flow.json', mode: 'diff' } });
  });

  test('one that fails after the others moved: those stay moved, the rest is not tried, the failure is said', async () => {
    const t = setup();
    t.next.add = null;
    const p = t.mover.moveAll(A, '/b', [{ key: 'place:w1', parcel: ws }, { key: 't:s2', parcel: tab }]);
    await vi.waitFor(() => expect(t.asked).toHaveLength(1));
    t.answer(true);
    await vi.waitFor(() => expect(t.asked).toHaveLength(2));
    t.answer(false);
    expect(await p).toEqual({ moved: ['place:w1'], result: { ok: false, reason: 'failed' } });
    await tick();
    expect(t.log.filter((l) => l.startsWith('rehome s2'))).toEqual(['rehome s2 /a /b', 'rehome s2 /b /a']);
  });

  test('a part whose move would add a folder to that window (none does: it holds the folder): refused, nothing moves, nothing asked', async () => {
    const t = setup();
    t.next.add = '/a/elsewhere';
    expect(await t.mover.moveAll(A, '/b', [{ key: 't:s2', parcel: tab }])).toEqual({ moved: [], result: { ok: false, reason: 'failed' } });
    expect(t.log).toEqual([]);
    expect(t.questions).toEqual([]);
  });

  test('a plain tab shown in a pop-out: refused before anything moves (the session before it stays)', async () => {
    const t = setup({ poppedOut: (_root, key) => key === 'f:/a/n8n/flow.json' });
    t.next.add = null;
    expect(await t.mover.moveAll(A, '/b', [{ key: 't:s2', parcel: tab }, { key: 'f:/a/n8n/flow.json' }])).toEqual({ moved: [], result: { ok: false, reason: 'why', why: { reason: 'popout' } } });
    expect(t.log).toEqual([]);
  });

  test('while another move from that window waits for its answer: refused, nothing moves', async () => {
    const t = setup();
    const pending = t.mover.move(A, { to: '/b', key: 'place:w1', parcel: ws });
    await tick();
    expect(await t.mover.moveAll(A, '/b', [{ key: 't:s2', parcel: tab }])).toEqual({ moved: [], result: { ok: false, reason: 'why', why: { reason: 'pending' } } });
    t.choose('cancel');
    await pending;
  });
});
