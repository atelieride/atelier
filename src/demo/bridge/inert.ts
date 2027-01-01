// The namespaces the demo answers inertly by design ("About 60% of the surface"): no tmux
// services, ports, pull requests, Claude history, shell environment or notifications in a browser. Background work's
// feeds are live (bridge/background.ts), and so are the Databases view's (bridge/databases.ts).
import type { AtelierApi } from '@shared/api';
import type { ClaudeConfig } from '@shared/claude-config';
import type { TerminalInfo } from '@shared/protocol';
import { DEMO_HOME, accountDir } from '../world/accounts';
import { notInDemo } from './not-in-demo';
import { noop, resolved, type DemoContext } from './context';

export function createServices(): AtelierApi['services'] {
  return { list: () => resolved({ status: 'no-server', panes: [] }), lines: () => resolved({ lines: [], seq: 0, live: '' }), watch: () => {} };
}

export function createPorts(): AtelierApi['ports'] {
  return { list: () => resolved({}), open: () => resolved(false) };
}

export function createPrs(): AtelierApi['prs'] {
  return { list: () => resolved({ gh: 'ok', terminals: {} }), open: () => resolved(false) };
}

const NO_CONFIG: ClaudeConfig = { mcpServers: [], skills: [], plugins: [], unreadable: false, project: true };

export function createClaude(ctx: DemoContext): AtelierApi['claude'] {
  const usage = () => import('./context-usage');
  return {
    // The fictional user's home and default account dir (world/accounts.ts).
    dirs: () => resolved({ defaultDir: accountDir(DEMO_HOME, 'default'), home: DEMO_HOME }),
    pickDir: () => resolved(null),
    // No launch flags in the demo: the plain command the fictional sessions start with.
    launchPreview: (o) => resolved(`claude --name='${o.name.replace(/'/g, '')}'`),
    history: () => resolved([]),
    said: () => resolved({ hits: [], done: true }),
    resume: (): Promise<TerminalInfo> => { notInDemo('Resume a conversation'); return Promise.reject(new Error('not in the demo')); },
    config: () => resolved(NO_CONFIG),
    // The demo's sessions never restart (a real Claude Code would quit): the reason, then nothing typed.
    restartCommand: (): Promise<string> => { notInDemo('Restart Session'); return Promise.reject(new Error('not in the demo')); },
    resumeInPlace: () => resolved(null),
    mcpAdded: () => resolved({}),
    // Context usage on fictional numbers, in a chunk loaded on the first call.
    contextUsage: (id) => usage().then((m) => m.analyze(ctx, id)),
    contextLive: (id) => usage().then((m) => m.live(ctx, id)),
    contextOpen: () => usage().then((m) => m.open()),
    // The demo's sessions have no transcripts: nobody was away, and nothing is told of the time before the visit.
    recap: (since) => resolved({ since, at: since, sessions: [] }),
    recapAway: () => resolved(null)
  };
}

export function createSchedules(): AtelierApi['schedules'] {
  const no = () => resolved({ ok: false as const, error: 'unavailable' });
  return { list: () => resolved([]), add: no, update: no, remove: no, restore: no, fire: no, snooze: no };
}

/** Settings › Claude › Claude Code compatibility: everything recognized, nothing to note. */
export function createClaudeSignals(): AtelierApi['claudeSignals'] {
  return { get: () => resolved({ lastVersion: '2.1.316', since: 0, entries: [] }), clear: noop };
}

export function createShellEnv(): AtelierApi['shellEnv'] {
  return { files: () => resolved([]), pickFiles: () => resolved([]) };
}

export function createShellCommand(): AtelierApi['shellCommand'] {
  const mac = () => { notInDemo('The atelier command'); return resolved({ error: 'cancelled' as const }); };
  return { install: mac, uninstall: mac };
}

export function createNotifications(): AtelierApi['notifications'] {
  const mac = () => { notInDemo('Notifications'); return noop(); };
  return { test: mac, openSettings: mac };
}

/**
 * iPhone access needs this computer and a phone, and its app isn't out for everyone yet: not offered, so the demo shows
 * nothing of it. Off, should anything ask; pairing explains it runs on the Mac.
 */
export function createRemote(): AtelierApi['remote'] {
  return {
    offered: false,
    status: () => resolved({ enabled: false, available: true, relay: { state: 'offline' as const }, devices: [], sized: [] }),
    startPairing: () => { notInDemo('iPhone access'); return resolved({ ok: false as const, reason: 'unavailable' as const, message: 'iPhone access runs on your Mac.' }); },
    stopPairing: noop,
    decide: () => resolved(false),
    removeDevice: () => resolved(false),
    reset: noop,
    // Access is off in the demo: no window ever sends its layout; one that did would go nowhere. No phone either, so
    // no change to the places ever waits for a window.
    layout: noop,
    placesReady: () => resolved([]),
    placeDone: noop
  };
}

/** The chat reads a real session's transcript: not offered in the demo, so nothing of it shows. */
export function createChat(): AtelierApi['chat'] {
  const none = () => resolved(null);
  return {
    offered: false, open: none, close: noop, older: none, newer: none, around: none, whole: none, image: none, marks: none, find: none, past: none,
    send: none, sendWaiting: noop, stop: none, takeBack: none, mode: none, answer: none, unwait: none, closeMenu: none, leave: none, commands: none, draft: none, keepPicture: none
  };
}

/**
 * Voice mode needs the Mac's microphone and speech recognizer: not offered in the demo, so nothing of it shows. Inert,
 * should anything ask.
 */
export function createVoice(): AtelierApi['voice'] {
  const view = { phase: 'off' as const, terminalId: null, title: '', muted: false, state: 'idle' as const, you: '', claude: '', dialog: null, error: null, firstRun: true };
  return {
    offered: false,
    start: () => { notInDemo('Voice mode'); return resolved({ ok: false as const, reason: 'unsupported' as const }); },
    stop: noop,
    mute: noop,
    hold: noop,
    choose: noop,
    hush: noop,
    show: noop,
    view: () => resolved(view),
    status: () => resolved({ supported: false, helper: false, mic: 'not-determined' as const, model: 'unsupported' as const, locale: null, key: false, keyRejected: false }),
    installModel: () => resolved(false),
    setKey: () => resolved(false),
    removeKey: noop,
    voices: () => resolved(null),
    test: () => resolved(false)
  };
}
