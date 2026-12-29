// Which Claude sessions start with the chat's bridge, and what becomes of one that wouldn't start with it. Where an
// organization refuses such plugins Claude Code doesn't go on without: it ends. The settings that say so are read first,
// and a start that comes to nothing anyway is made again without the bridge.
import type { LaunchFlag } from '@shared/claude-flags';
import type { TerminalInfo } from '@shared/protocol';
import { isShell } from '@shared/shells';
import type { Started, Without } from './book';
import type { ManagedPlugins } from './claude-install';
import { kindFor, type Kind } from './plugin';

export interface LoadingDeps {
  /** The chat is on, on a Mac. */
  on(): boolean;
  /** Of the Claude Code installed; null when it can't be told. */
  version(): Promise<string | null>;
  /** What the settings an account's organization gives it say. */
  managed(configDir: string): Promise<ManagedPlugins>;
  /** The plugin's folder. */
  dir(kind: Kind): Promise<string>;
  terminal(id: string): Pick<TerminalInfo, 'session' | 'settingUp' | 'foreground'> | undefined;
  /** What its screen shows, and whether a shell waits for a command there. */
  screen(id: string): Promise<{ text: string; atPrompt: boolean }>;
  /** Types a command there, and runs it. */
  run(id: string, command: string): void;
  /** The Claude starting there has this bridge; null: there is no Claude any more. */
  started(id: string, s: Started | null): void;
  log(message: string): void;
}

/** How a session is to start. */
export interface Start {
  /** To add to its command, after all the others. */
  flags: readonly LaunchFlag[];
  /** Its command runs in this terminal; `plain`: the same without these flags. */
  in(terminalId: string, plain: string, as?: StartedAs): void;
}
export interface StartedAs {
  /** It doesn't run yet: a window types this there. */
  typed?: string;
  /** The same command sets a worktree up first. */
  setUp?: boolean;
}

/** A start being followed until its session is there. */
interface Watch {
  account: string;
  has: Started;
  plain: string;
  setUp: boolean;
  /** On its way there, not typed yet. */
  comes: string | null;
  /** Typed, but for its Enter. */
  enter: boolean;
  since: number;
  /** How many times in a row the shell was found waiting. */
  idle: number;
  /** Made again without the bridge. */
  again: boolean;
}

const LOOK_MS = 1000;
/** As long as a session is taken to be starting. */
const STARTING_MS = 30_000;
/** What Claude Code says as it ends, on however many rows. */
const REFUSES = 'disableSideloadFlags';

export class BridgeLoading {
  readonly #watches = new Map<string, Watch>();
  /** Accounts that start without it from now on, and why. */
  readonly #accounts = new Map<string, Without>();
  /** The same for one terminal's session. */
  readonly #terminals = new Set<string>();
  /** The terminals whose Claude has it. */
  readonly #with = new Set<string>();
  /** Those whose Claude was there since it started; null before the first list. */
  #seen: Set<string> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly d: LoadingDeps) {}

  /** `configDir`: the account's. `terminalId`: where it runs, when it is there already. */
  async start(configDir: string, terminalId?: string): Promise<Start> {
    if (!this.d.on()) return { flags: [], in: () => {} };
    const has = await this.#bridgeFor(configDir, terminalId);
    return {
      flags: has.dir === null ? [] : [['--plugin-dir', has.dir]],
      in: (id, plain, as = {}) => {
        const w: Watch = { account: configDir, has, plain, setUp: !!as.setUp, comes: as.typed ?? null, enter: false, since: Date.now(), idle: 0, again: false };
        this.#watches.set(id, w);
        if (w.comes === null) this.#begins(id, w);
      }
    };
  }

  async #bridgeFor(configDir: string, terminalId: string | undefined): Promise<Started> {
    const why = this.#accounts.get(configDir) ?? (terminalId !== undefined && this.#terminals.has(terminalId) ? 'failed' : null);
    if (why) return { dir: null, why };
    try {
      const managed = await this.d.managed(configDir);
      if (managed === 'refused') return { dir: null, why: 'managed' };
      const kind = managed === 'commands' ? 'hook' : kindFor(await this.d.version());
      return { dir: await this.d.dir(kind), why: managed === 'commands' ? 'managed' : kind === 'hook' ? 'old' : null };
    } catch (e) {
      this.d.log(`bridge folder: ${e instanceof Error ? e.message : String(e)}`);
      return { dir: null, why: 'failed' };
    }
  }

  #begins(id: string, w: Watch): void {
    this.d.started(id, w.has);
    this.#seen?.delete(id);
    if (w.has.dir === null) this.#with.delete(id); else this.#with.add(id);
    // Without the bridge there is nothing to try again; made again, whether it goes well is still to be seen.
    if (w.has.dir === null && !w.again) this.#watches.delete(id);
    this.#soon();
  }

  /** Typed in a terminal: by its person, by the window that restarts a session there, or by `run`. */
  typed(id: string, data: string): void {
    const w = this.#watches.get(id);
    if (!w) return;
    if (w.comes !== null) {
      if (!data.includes(w.comes)) return;
      Object.assign(w, { comes: null, enter: !data.endsWith('\r'), since: Date.now(), idle: 0 });
      this.#begins(id, w);
    } else if (w.enter && data === '\r') w.enter = false;
    // Someone is at work there: what happens in it from now on is theirs.
    else this.#watches.delete(id);
  }

  /** Every list of terminals: where Claude is over and its shell is back, what it was started with isn't true any more. */
  terminals(list: readonly Pick<TerminalInfo, 'id' | 'session' | 'foreground'>[]): void {
    // What went on while Atelier was away shows in the first one.
    const first = this.#seen === null, seen = this.#seen ??= new Set();
    for (const t of list) {
      if (t.session) seen.add(t.id); else if (isShell(t.foreground) && (seen.delete(t.id) || first)) this.d.started(t.id, null);
    }
  }

  /** The Claude of a sleeping session didn't come back: the next time without the bridge, in case that was why, and with it again if it wasn't. */
  failed(id: string): void {
    if (this.#with.has(id)) this.#terminals.add(id); else this.#terminals.delete(id);
  }

  #soon(): void {
    if (this.#timer || ![...this.#watches.values()].some((w) => w.comes === null)) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void Promise.all([...this.#watches].filter(([, w]) => w.comes === null).map(([id, w]) => this.#look(id, w).catch(() => {}))).then(() => this.#soon());
    }, LOOK_MS);
    this.#timer.unref?.();
  }

  async #look(id: string, w: Watch): Promise<void> {
    const t = this.d.terminal(id);
    if (t?.settingUp) { w.since = Date.now(); return; }
    if (t?.session && w.again && !this.#accounts.has(w.account)) this.#accounts.set(w.account, 'failed');
    if (!t || t.session || Date.now() - w.since > STARTING_MS) { this.#watches.delete(id); return; }
    // Between a program and the next the shell is in front for a moment: only one that waits, and still does, is the end.
    const screen = isShell(t.foreground) ? await this.d.screen(id) : null;
    if (this.#watches.get(id) !== w) return;
    w.idle = screen?.atPrompt ? w.idle + 1 : 0;
    if (!screen || w.idle < 2) return;
    const refuses = screen.text.replace(/\s/g, '').includes(REFUSES);
    if (refuses) this.#accounts.set(w.account, 'managed');
    // After a set-up that failed there is nothing to start Claude in, unless it is Claude who speaks.
    if (w.again || (w.setUp && !refuses)) { this.#watches.delete(id); return; }
    Object.assign(w, { has: { dir: null, why: refuses ? 'managed' : 'failed' } satisfies Started, comes: w.plain, again: true });
    this.d.run(id, w.plain);
  }
}
