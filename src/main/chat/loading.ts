// Which Claude sessions start with the chat's bridge, and what becomes of one that wouldn't start with it. Where an
// organization refuses such plugins Claude Code doesn't go on without: it ends. The settings that say so are read first,
// and a start that comes to nothing anyway is made again without the bridge.
import type { LaunchFlag } from '@shared/claude-flags';
import type { TerminalInfo } from '@shared/protocol';
import { isShell } from '@shared/shells';
import type { Started, Without } from './book';
import type { ManagedPlugins } from './claude-install';
import { kindFor, type Kind } from './plugin';

/** What a terminal shows. */
export interface Shown {
  text: string;
  /** Its shell waits for a command; null where shells don't say so (PowerShell). */
  atPrompt: boolean | null;
  /** What is before the cursor, on its row. */
  before: string;
}

export interface LoadingDeps {
  on(): boolean;
  /** Of the Claude Code installed; null when it can't be told. */
  version(): Promise<string | null>;
  /** What the settings an account's organization gives it say. */
  managed(configDir: string): Promise<ManagedPlugins>;
  /** The plugin's folder. */
  dir(kind: Kind): Promise<string>;
  /** What is in front there is as of up to a second ago. */
  terminal(id: string): Pick<TerminalInfo, 'session' | 'settingUp' | 'foreground'> | undefined;
  /** Whether nothing runs from a terminal's shell now. `started`: nothing that has this among its arguments. */
  alone(id: string, started?: string): Promise<boolean>;
  /** A terminal's program is taken for its shell for as long as no session is there (Windows). */
  guessed: boolean;
  screen(id: string): Promise<Shown>;
  /** Types a command there, and runs it; `paste`: its shell asks for a paste to be told from typing. */
  run(id: string, command: string, paste: boolean): void;
  /** What the Claude of a terminal was started with, as `started` said last. */
  known(id: string): Started | undefined;
  /** The Claude starting there has this bridge; null: there is no Claude any more. */
  started(id: string, s: Started | null): void;
  /** Its command came to nothing there, and it isn't tried again. */
  nothing(id: string): void;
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
  /** How many times in a row the shell was found waiting, and what was on its screen the last time. */
  idle: number;
  text: string;
  /** Made again without the bridge. */
  again: boolean;
  /** A key was pressed there by someone: nothing is typed any more, whatever comes of it. */
  theirs: boolean;
  /** It was seen to run, where only its processes tell. */
  there: boolean;
}

const LOOK_MS = 1000, SELDOM_MS = 60_000;
/** As long as a session is taken to be starting. */
const STARTING_MS = 30_000;
/** What a Claude started with no folder of the bridge's is known by, among the programs of a terminal. */
const CLAUDE = 'claude';
/** What Claude Code says as it ends, on however many rows. */
const REFUSES = 'disableSideloadFlags';
/** So many starts in a row that go well only without the bridge aren't by chance. */
const ENOUGH = 2;
/** What a terminal says by itself: its focus, a mouse that moves or turns its wheel, its answers to a program. And the end of a paste. */
const BY_ITSELF = /\x1b(?:\[(?:[IO]|201~|<(?:\d+;\d+;\d+m|(?:3[2-9]|[4-9]\d|\d{3});\d+;\d+M)|[?>=]?[\d;]*(?:\$y|[Rcnt])|\?\d*u)|[\]P_][^\x07\x1b]*(?:\x07|\x1b\\))/g;

export class BridgeLoading {
  readonly #watches = new Map<string, Watch>();
  /** Accounts that start without it from now on, and why. */
  readonly #accounts = new Map<string, Without>();
  /** The same for one terminal's session. */
  readonly #terminals = new Set<string>();
  /** By account, how many starts in a row went well only without it. */
  readonly #inVain = new Map<string, number>();
  /** The terminals whose Claude has it, and its account. */
  readonly #with = new Map<string, string>();
  /** The last list's; null before the first. */
  #listed: ReadonlySet<string> | null = null;
  /** Those whose Claude was there since it started, and all there were in the first list. */
  readonly #seen = new Set<string>();
  /** Being asked whether their Claude is over. */
  readonly #asked = new Set<string>();
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly d: LoadingDeps) {}

  /** `configDir`: the account's. `terminalId`: where it runs, when it is there already. */
  async start(configDir: string, terminalId?: string): Promise<Start> {
    if (!this.d.on()) return { flags: [], in: () => {} };
    const has = await this.#bridgeFor(configDir, terminalId);
    return {
      flags: has.dir === null ? [] : [['--plugin-dir', has.dir]],
      in: (id, plain, as = {}) => {
        const w: Watch = { account: configDir, has, plain, setUp: !!as.setUp, comes: as.typed ?? null, enter: false, since: Date.now(), idle: 0, text: '', again: false, theirs: false, there: false };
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
      const kind = kindFor(await this.d.version());
      if (kind === null) return { dir: null, why: 'old' };
      return managed === 'commands' ? { dir: await this.d.dir('hook'), why: 'managed' } : { dir: await this.d.dir(kind), why: kind === 'hook' ? 'old' : null };
    } catch (e) {
      this.d.log(`bridge folder: ${e instanceof Error ? e.message : String(e)}`);
      return { dir: null, why: 'failed' };
    }
  }

  #begins(id: string, w: Watch): void {
    this.d.started(id, w.has);
    this.#seen.delete(id);
    if (w.has.dir === null) this.#with.delete(id); else this.#with.set(id, w.account);
    this.#soon();
  }

  /** All that goes into a terminal: from its person, from the window that restarts a session there, from `run`. */
  typed(id: string, data: string): void {
    const w = this.#watches.get(id);
    if (!w) return;
    if (w.comes !== null) {
      if (!data.includes(w.comes)) return;
      Object.assign(w, { comes: null, enter: !data.endsWith('\r'), since: Date.now(), idle: 0 });
      this.#begins(id, w);
    } else if (w.enter && data === '\r') w.enter = false;
    // Someone is at work there, whatever key it was: what happens in it from now on is theirs.
    else if (data.replace(BY_ITSELF, '') !== '') w.theirs = true;
  }

  /** Every list of terminals: where Claude is over and its shell is back, what it was started with isn't true any more. */
  terminals(list: readonly Pick<TerminalInfo, 'id' | 'session' | 'foreground'>[]): void {
    // What went on while Atelier was away shows in the first one.
    const first = this.#listed === null, ids = new Set(list.map((t) => t.id));
    for (const id of this.#listed ?? []) if (!ids.has(id)) for (const all of [this.#watches, this.#terminals, this.#with, this.#seen]) all.delete(id);
    this.#listed = ids;
    for (const t of list) {
      if (t.session) this.#inVain.delete(this.#with.get(t.id) ?? '');
      if (t.session || first) this.#seen.add(t.id);
      if (t.session || !isShell(t.foreground) || !this.#seen.has(t.id) || !this.d.known(t.id)) continue;
      if (this.d.guessed) void this.#ask(t.id).catch(() => {}); else this.#over(t.id);
    }
  }

  #over(id: string): void {
    this.#seen.delete(id);
    this.d.started(id, null);
  }

  /** Its session is gone, and maybe its Claude: between two conversations of one there is no session either. */
  async #ask(id: string): Promise<void> {
    if (this.#asked.has(id)) return;
    this.#asked.add(id);
    try {
      // Where only its shell knows it, something else may run there for hours: it is looked at less and less.
      for (let wait = LOOK_MS; ; wait = Math.min(2 * wait, SELDOM_MS)) {
        const has = this.d.known(id);
        if (!has) return;
        const alone = await this.d.alone(id, has.dir ?? undefined), t = this.d.terminal(id);
        if (!t || t.session || !this.#seen.has(id)) return;
        if (alone) { this.#over(id); return; }
        await new Promise<void>((r) => { setTimeout(r, wait).unref?.(); });
      }
    } finally { this.#asked.delete(id); }
  }

  /** The chat is turned off: nothing is followed any more, and what happens meanwhile isn't heard of. */
  off(): void {
    for (const all of [this.#watches, this.#with, this.#seen]) all.clear();
    this.#listed = null;
  }

  /** The Claude of a sleeping session didn't come back: the next time without the bridge, in case that was why, and with it again if it wasn't. */
  failed(id: string): void {
    if (this.#with.has(id)) this.#terminals.add(id); else this.#terminals.delete(id);
  }

  /** A start went well only without the bridge. Refused by Claude Code in words not known here, it would fail every one. */
  #inVainOnce(account: string): void {
    const n = (this.#inVain.get(account) ?? 0) + 1;
    this.#inVain.set(account, n);
    if (n >= ENOUGH && !this.#accounts.has(account)) this.#accounts.set(account, 'failed');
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
    const t = this.d.terminal(id), dir = w.has.dir ?? undefined, over = () => this.#watches.get(id) !== w || !!this.d.terminal(id)?.session;
    if (t?.settingUp) { w.since = Date.now(); return; }
    if (t?.session && w.again && !w.theirs) this.#inVainOnce(w.account);
    if (!t || t.session || Date.now() - w.since > STARTING_MS) { this.#watches.delete(id); return; }
    // On the shell's line, it hasn't begun: nothing goes after it.
    if (w.enter) return;
    // Between a program and the next the shell is in front for a moment: only one that waits, and still does, is the end.
    const alone = !this.d.guessed || await this.d.alone(id, dir), shell = isShell(t.foreground) && alone, screen = shell ? await this.d.screen(id) : null;
    if (over()) return;
    if (!alone && dir !== undefined) w.there = true;
    const text = screen?.text.replace(/\s/g, '') ?? '';
    // A shell that doesn't say that it waits: once this command has run, or is on its screen, it is at the prompt that comes after it.
    const says = screen?.atPrompt ?? null, waits = says ?? (screen !== null && screen.before.trim() !== '' && (w.there || (w.has.dir !== null && text.includes(w.has.dir.split(/[\\/]/).at(-1)!))));
    // Nor does one that still writes there wait.
    w.idle = !waits ? 0 : says === null && text !== w.text ? 1 : w.idle + 1;
    w.text = text;
    if (w.idle < 2) return;
    const refuses = text.includes(REFUSES);
    if (refuses) this.#accounts.set(w.account, 'managed');
    // One that has just started isn't said to be in front yet: it would take what is typed for its person's words.
    if (!this.d.guessed && !await this.d.alone(id, dir ?? CLAUDE)) { w.idle = 0; return; }
    if (over()) return;
    // Without the bridge there is nothing to try again, nor where someone is at work. After a set-up that failed there is
    // nothing to start Claude in, unless it is Claude who speaks.
    if (w.theirs || w.has.dir === null || (w.setUp && !refuses)) { this.#watches.delete(id); this.d.nothing(id); return; }
    Object.assign(w, { has: { dir: null, why: refuses ? 'managed' : 'failed' } satisfies Started, comes: w.plain, again: true, there: false });
    this.d.run(id, w.plain, says === true);
  }
}
