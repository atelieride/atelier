import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, test, vi } from 'vitest';
import { IPC } from '@shared/api';
import { broadcastVoice, installVoiceIpc, type VoiceIpcService } from './ipc';

// The voice channels with a fake service and fake senders: who may call, what each request may carry, and that the view
// and the levels reach every window.

type Handler = (e: IpcMainInvokeEvent, arg: unknown) => unknown;

const SETUP = { supported: true, helper: true, mic: 'granted', model: 'installed', locale: 'en-US', key: true, keyRejected: false } as const;

function setup(terminals: Record<string, string> = { t1: '/work/acme', t2: '/work/other' }, statusFails?: () => boolean) {
  const handlers = new Map<string, Handler>();
  const svc = {
    start: vi.fn(async () => ({ ok: true as const })),
    stop: vi.fn(), mute: vi.fn(), hold: vi.fn(), choose: vi.fn(), hush: vi.fn(), bringForward: vi.fn(),
    view: vi.fn(() => ({ phase: 'off' as const, terminalId: null, title: '', muted: false, state: 'idle' as const, you: '', claude: '', dialog: null, error: null, firstRun: true })),
    status: vi.fn(async () => ({ ...SETUP })),
    installModel: vi.fn(async () => true),
    setKey: vi.fn(() => true),
    removeKey: vi.fn(),
    voices: vi.fn(async () => [{ id: 'v1', name: 'Violetta', langs: ['it'] }]),
    test: vi.fn(async () => true)
  } satisfies VoiceIpcService;
  const projects = new Map<number, string | null>([[1, '/work/acme'], [2, '/work/other'], [3, null], [4, '/work/acme']]);
  installVoiceIpc(svc, {
    isTrusted: (e) => (e.senderFrame?.url ?? '').startsWith('app://'),
    handle: (channel, fn) => { handlers.set(channel, fn); },
    projectOf: (id) => projects.get(id) ?? null,
    terminalProject: (id) => terminals[id] ?? null,
    ...(statusFails ? { statusFails } : {})
  });
  const event = (wcId = 1, url = 'app://atelier/index.html') => ({ sender: { id: wcId }, senderFrame: { url } }) as unknown as IpcMainInvokeEvent;
  const call = (channel: string, arg?: unknown, e = event()) => {
    const h = handlers.get(channel);
    if (!h) throw new Error(`no handler for ${channel}`);
    return h(e, arg);
  };
  return { svc, handlers, call, event };
}

const CHANNELS = [
  IPC.voiceStart, IPC.voiceStop, IPC.voiceMute, IPC.voiceHold, IPC.voiceChoose, IPC.voiceHush, IPC.voiceShow, IPC.voiceView,
  IPC.voiceStatus, IPC.voiceInstallModel, IPC.voiceSetKey, IPC.voiceRemoveKey, IPC.voiceVoices, IPC.voiceTest
];

describe('voice IPC', () => {
  test('every channel is installed', () => {
    expect([...setup().handlers.keys()].sort()).toEqual([...CHANNELS].sort());
  });

  test('a page that is not an app page is refused on every channel, and nothing reaches the service', () => {
    const { call, event, svc } = setup();
    const evil = event(1, 'https://example.com/');
    const args: Record<string, unknown> = { [IPC.voiceStart]: { terminalId: 't1' }, [IPC.voiceMute]: { muted: true }, [IPC.voiceHold]: { on: true }, [IPC.voiceChoose]: { n: 1, key: { ask: 'a', page: 'p' } }, [IPC.voiceInstallModel]: { lang: 'it' }, [IPC.voiceSetKey]: { key: 'k'.repeat(30) } };
    for (const c of CHANNELS) expect(() => call(c, args[c], evil), c).toThrow('unauthorized sender');
    for (const fn of Object.values(svc)) expect(fn).not.toHaveBeenCalled();
  });

  test('status: asked with or without the speech model, or with no field at all (as the bridge\'s type allows); any other field is refused', async () => {
    const { call, svc } = setup();
    await call(IPC.voiceStatus);
    await call(IPC.voiceStatus, { model: false });
    await call(IPC.voiceStatus, {});
    expect(svc.status.mock.calls).toEqual([[{}], [{ model: false }], [{}]]);
    expect(() => call(IPC.voiceStatus, { model: false, key: true })).toThrow();
    expect(() => call(IPC.voiceStatus, { model: 'no' })).toThrow();
  });

  test('e2e only: a read of the setup made to fail fails once, and only one that asks about the speech model', async () => {
    let left = 1;
    const { call, svc } = setup(undefined, () => left-- > 0);
    await expect(call(IPC.voiceStatus, { model: false })).resolves.toMatchObject({ supported: true });
    await expect(Promise.resolve().then(() => call(IPC.voiceStatus))).rejects.toThrow(/could not be read/);
    await expect(call(IPC.voiceStatus)).resolves.toMatchObject({ model: 'installed' });
    expect(svc.status).toHaveBeenCalledTimes(2);
  });

  test('requests are strictly shaped: a wrong or extra field is refused before the service sees it', () => {
    const { call, svc } = setup();
    expect(() => call(IPC.voiceStart, { terminalId: 't1', extra: 1 })).toThrow();
    expect(() => call(IPC.voiceStart, {})).toThrow();
    expect(() => call(IPC.voiceMute, { muted: 'yes' })).toThrow();
    expect(() => call(IPC.voiceChoose, { n: 10, key: { ask: 'a', page: 'p' } })).toThrow();
    expect(() => call(IPC.voiceChoose, { n: 2 })).toThrow();
    expect(() => call(IPC.voiceInstallModel, { lang: 'fr' })).toThrow();
    expect(() => call(IPC.voiceSetKey, { key: 'short' })).toThrow();
    expect(() => call(IPC.voiceSetKey, { key: `${'k'.repeat(30)}!` })).toThrow();
    for (const fn of [svc.start, svc.mute, svc.choose, svc.installModel, svc.setKey]) expect(fn).not.toHaveBeenCalled();
  });

  test('the controls reach the service with their values', async () => {
    const { call, svc } = setup();
    expect(await call(IPC.voiceStart, { terminalId: 't1' })).toEqual({ ok: true });
    expect(svc.start).toHaveBeenCalledWith('t1');
    call(IPC.voiceMute, { muted: true });
    call(IPC.voiceHold, { on: true });
    call(IPC.voiceChoose, { n: 2, key: { ask: 'a', page: 'p' } });
    call(IPC.voiceStop); call(IPC.voiceHush); call(IPC.voiceShow); call(IPC.voiceRemoveKey);
    expect(svc.mute).toHaveBeenCalledWith(true);
    expect(svc.hold).toHaveBeenCalledWith(true);
    expect(svc.choose).toHaveBeenCalledWith(2, { ask: 'a', page: 'p' });
    for (const fn of [svc.stop, svc.hush, svc.bringForward, svc.removeKey]) expect(fn).toHaveBeenCalledTimes(1);
    expect(await call(IPC.voiceInstallModel, { lang: 'it' })).toBe(true);
    expect(svc.installModel).toHaveBeenCalledWith('it');
  });

  test('a terminal of another project than the page\'s is refused; a pop-out of the project and a welcome page are judged by the terminal', async () => {
    const { call, svc, event } = setup();
    expect(await call(IPC.voiceStart, { terminalId: 't2' }, event(1))).toEqual({ ok: false, reason: 'not-claude' });
    expect(svc.start).not.toHaveBeenCalled();
    expect(await call(IPC.voiceStart, { terminalId: 't1' }, event(4))).toEqual({ ok: true });
    expect(await call(IPC.voiceStart, { terminalId: 'nope' }, event(1))).toEqual({ ok: false, reason: 'not-claude' });
  });

  test('the key goes in, never out: the status answers only a boolean', async () => {
    const { call, svc } = setup();
    const secret = 'k'.repeat(30);
    expect(call(IPC.voiceSetKey, { key: secret })).toBe(true);
    expect(svc.setKey).toHaveBeenCalledWith(secret);
    const status = await call(IPC.voiceStatus);
    expect(status).toMatchObject({ key: true });
    expect(JSON.stringify(status)).not.toContain(secret);
  });
});

describe('broadcastVoice', () => {
  test('the view and the levels reach every window; one that is gone or fails is skipped', () => {
    const sent: [string, string, unknown][] = [];
    const win = (name: string, o: { destroyed?: boolean; throws?: boolean } = {}) => ({
      send: (c: string, p: unknown) => { if (o.throws) throw new Error('gone'); sent.push([name, c, p]); },
      isDestroyed: () => o.destroyed === true
    });
    const { view, level } = broadcastVoice(() => [win('a'), win('b', { destroyed: true }), win('c', { throws: true }), win('d')]);
    view({ phase: 'off', terminalId: null, title: '', muted: false, state: 'idle', you: '', claude: '', dialog: null, error: null, firstRun: true });
    level({ you: 0.5, voice: 0 });
    expect(sent.map(([n, c]) => `${n}:${c}`)).toEqual([`a:${IPC.evVoice}`, `d:${IPC.evVoice}`, `a:${IPC.evVoiceLevel}`, `d:${IPC.evVoiceLevel}`]);
  });

  test('a list that fails never throws', () => {
    const { view } = broadcastVoice(() => { throw new Error('quitting'); });
    expect(() => view({ phase: 'off', terminalId: null, title: '', muted: false, state: 'idle', you: '', claude: '', dialog: null, error: null, firstRun: true })).not.toThrow();
  });
});
