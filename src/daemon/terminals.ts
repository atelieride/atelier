import { EventEmitter } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir, release } from 'node:os';
import * as pty from 'node-pty';
import { Terminal as Headless } from '@xterm/headless';
import { SerializeAddon } from '@xterm/addon-serialize';
import { basename, dirname, join, win32 } from 'node:path';
import type { Resumable, TerminalInfo, TerminalProfile } from '@shared/protocol';
import { applyStatusLine, configDirOf, expireBackground, expireSubagents, markSeen, onShellForeground, publicSession, reduceHook, seedLastMessage, stampUsage, turnOfHook, withRemote, type SessionInfo, type TurnOfHook, type Usage } from '@shared/session';
import { claudeVersion, confirmLimitPause, openLimitPause, sweepLimitPause } from '@shared/limit-pause';
import { attributionFromHook, type Attribution } from '@shared/attribution';
import { NO_NAME, onNameHook, onNameStatus, renamed, resumedName, terminalTitle, visibleSync, type NameReply, type NameState } from '@shared/session-name';
import { CLAUDE_COMMAND, commandAfterSetUp } from '@shared/shell';
import { isClaudeProcess, isShell } from '@shared/shells';
import { DraftTracker, typesSomething } from '@shared/drafts';
import { isWaiting } from '@shared/session-view';
import { AT_REST, asleepSession, sleepRefusal, type Asleep } from '@shared/sleep';
import { pathListJoin, pathListSplit } from '@shared/env';
import { currentPlatform, pathStyle } from '@shared/platform';
import { windowsPtyFor } from '@shared/windows-pty';
import { toCanonical, toNative } from '@shared/paths';
import type { RegistryTerminal } from './registry';
import { snapshotOf } from './snapshot-modes';
import type { PtyProcess, SpawnFor, SpawnPty } from './session-pty';

// Eight identity colors designed for graphite: same luminance, widely spaced hues.
export const SESSION_COLORS = ['#B794F6', '#4FC3D9', '#F28FAD', '#A3D977', '#F2A766', '#7CC4FF', '#E8A0E8', '#E6D06E'];


/** Fixed terminal data; name, title and session are computed in toInfo. */
type TermBase = Omit<TerminalInfo, 'title' | 'name' | 'session' | 'asleep'>;

/** A terminal's shell and its screen, as long as the shell runs. */
interface Run {
  proc: PtyProcess;
  screen: Headless;
  serializer: SerializeAddon;
  /** Resolves once the shell is gone. */
  exited: Promise<void>;
}

interface Term {
  info: TermBase;
  /** Default "Terminal N" number: the last one this terminal showed, preferred when it shows one again. */
  n: number | null;
  /** `n` is held: the terminal has kept showing it since it got it (a name or a session in front releases it). */
  holdsN: boolean;
  /** Started with a `claude` command: until its session arrives (or the starting window passes) it is no plain terminal. */
  launchedAsSession: boolean;
  /** The starting window is over without a session: from now on it falls back to the default title. */
  startExpired: boolean;
  /** Launched to set its worktree up before Claude: the starting window lasts until the command is over. */
  setUp: boolean;
  startTimer: NodeJS.Timeout | null;
  /** The terminal's name and where Claude stands on it (session name sync). */
  name: NameState;
  /** A resumed session's last title, shown until Claude reports a name; never sent to Claude. */
  label: string | null;
  session: TerminalInfo['session'];
  shellPolls: number;
  /** Null while its session sleeps. */
  run: Run | null;
  listeners: Set<(data: string) => void>;
  /**
   * Its session sleeps, or wakes: `screen` is the last one it had, which its views keep until the new Claude is up;
   * `gone` resolves once its old shell is.
   */
  asleep?: Asleep & { screen: Promise<string>; gone: Promise<void> };
  /** Output held back from the views while they get the woken terminal's screen. */
  held: string[] | null;
  /** Waking: its Claude was seen in front (back at the shell after that, it failed). */
  sawClaude?: boolean;
  /** Its shell runs the command before its first prompt, and says when it is there (`promptMark`): still before that, it waits for something else. */
  marksPrompt: boolean;
  /** When its session was last back from sleep: the old Claude's SessionEnd may still be on its way. */
  wokenAt?: number;
  /** Closed by Atelier (user or service shutdown), did not die on its own. */
  closing: boolean;
  /** The resumable this terminal resumes, given back if its shell dies at once without Claude ever starting. */
  resumeOf?: Resumable;
  /**
   * Closed with a resume entry (a window closing): built when asked, given back when the
   * shell exits even if Claude's SessionEnd cleared the session in between.
   */
  keepAs?: Resumable;
  sessionSeen: boolean;
  /** A resumed conversation's last message time, for its first session; then dropped. */
  seedAt?: number;
  /** The Claude config dir of the last Claude seen here; it outlives the session. */
  configDir?: string;
  /** The limits of its last status line, stamped (stampUsage): when they last moved tells fresh numbers from repeats. */
  limits?: Usage;
  /** The config dir (account) those limits belong to: another account's Claude in this terminal never uses them. */
  limitsDir?: string | null;
  /** The first status line for a session no hook announced (session id, when); `logged` once it was reported. */
  orphan?: { sessionId: string; at: number } | 'logged';
  /**
   * Windows: the shell's name (`pwsh`). node-pty reports a fixed name there, so the foreground is derived: `claude`
   * while a session runs in the terminal, else the shell.
   */
  shellName?: string;
  /** The last input from an app (scheduled prompts' typing gate) and the last output (their Enter waits for quiet). */
  lastInputAt: number;
  lastOutputAt: number;
}

/** The screen a sleeping session's views keep, once all its output is in it; the run's own goes with it. */
function lastScreen(run: Run): Promise<string> {
  return new Promise((resolve) => {
    run.screen.write('', () => { resolve(snapshotOf(run.screen, run.serializer, LAST_SCREEN_LINES) + AT_REST); run.screen.dispose(); });
  });
}

/** A resumed terminal whose shell ends this soon, before any Claude session, failed to launch. */
const LAUNCH_FAILURE_MS = 5000;

/**
 * Status lines for a session no hook announced, this long: Claude's hooks are not reaching atelierd (more than the
 * Windows hook timeout, so a status line that only beat its SessionStart is never reported).
 */
const ORPHAN_STATUS_MS = 10_000;

/** A terminal launched as a Claude session with no session this long after it started is a plain terminal (as the app's). */
export const STARTING_MS = 30_000;
/** The longest a worktree's set-up is waited for: on Windows nothing but the shell's own signal says that it is over. */
export const SET_UP_MS = 30 * 60_000;

/** A wake waits this long for the old shell to go: Claude closes its MCP servers first. */
const OLD_SHELL_MS = 3000;
/** The old Claude's SessionEnd can come this long after the new one is up. */
const LATE_GOODBYE_MS = 10_000;
/** What a sleeping session's views show of its last screen's scrollback, in lines. */
const LAST_SCREEN_LINES = 1000;
/** Waking, a Claude (or the shell before it) that drew something and has been still this long asks something first. */
const ASKS_AFTER_MS = 3000;

/** How to start a terminal's shell for a profile. */
export interface Launch {
  file: string;
  args: string[];
  env: Record<string, string>;
  /**
   * Variable used to pass the initial command to the shell (Atelier's zsh integration runs it before the first
   * prompt). Without it, the command is typed into the terminal once the shell looks ready (shell without integration).
   */
  initCommandEnv?: string;
  /** The profile this launch really is, when it differs from the one asked for. */
  profile?: TerminalProfile;
  /**
   * Windows, a shell with Atelier's integration other than the built-in profiles (Git Bash): it prints OSC 133;P with
   * ATELIER_PROMPT_NONCE at each prompt, and wants Atelier's bin first on PATH (the bridge by name).
   */
  promptSignal?: boolean;
}

export interface TerminalManagerOptions {
  /** May throw (e.g. a shell not allowed): the terminal is then not created. */
  launch: (id: string, profile: TerminalProfile, o: { aliases?: boolean }) => Launch;
  scrollback?: number;
  /** Starting window of a terminal launched as a Claude session (tests shorten it). */
  startingMs?: number;
  /** How a terminal's shell starts: isolated launchd jobs (session-pty.ts) or, by default, node-pty's spawn. */
  spawnFor?: SpawnFor;
  /** atelierd's log (what the app's logs can't see: hooks that never arrive). */
  log?: (msg: string) => void;
  /** Whether a process still runs (tests replace it); default: signal 0. */
  isAlive?: (pid: number) => boolean;
  /**
   * A Claude config dir's limits as atelierd merged them across its terminals (usageByDir), for the usage-limit pause;
   * default none.
   */
  usageFor?: (configDir: string | null) => Usage | null;
  /** Whether Claude Code continues by itself at a usage limit's reset (its autoContinueAtUsageLimit); default yes. */
  autoContinue?: (configDir: string | null) => boolean;
  /**
   * Windows where closing the console waits for every program in it (closeWaitsForPrograms): starts ending the shell's
   * process tree (`image`: the shell's own executable name), right before the console closes. Absent: nothing first.
   */
  endTree?: (pid: number, image: string) => void;
}

const nodePtySpawn: SpawnPty = (file, args, o) => pty.spawn(file, args, o);

export interface CreateTerminal {
  projectRoot: string; cwd: string; cols: number; rows: number; name?: string; command?: string;
  /** Absent = 'user', the shell as it was before profiles existed (an older app doesn't send it). */
  profile?: TerminalProfile;
  /** false = an Atelier-profile shell without the user's aliases (absent = with them). */
  aliases?: boolean;
  /** Color to keep (resumed session); otherwise the next one in the palette. */
  color?: string;
  /** The resumable being resumed: it comes back if the shell dies at once, before Claude starts. */
  resumeOf?: Resumable;
  /** Display-only title until Claude reports a name (a resumed session's last title); never sent to Claude. */
  label?: string;
  /** A resumed terminal's name state, restored as saved (instead of `name`): an adopted Claude name stays exact. */
  nameState?: NameState;
  /** A resumed conversation's last message time: its new session starts with it. */
  lastMessageAt?: number;
}

/** How a sleeping session's conversation starts again: its size, and the command the app built for it. */
export interface WakeTerminal { cols: number; rows: number; command: string; profile?: TerminalProfile; aliases?: boolean }

/** Real path (symlinks resolved) as git reports it; for a file that no longer exists the folder is resolved. */
function realPath(p: string): string {
  try { return realpathSync(p); } catch { /* file deleted or renamed */ }
  try { return join(realpathSync(dirname(p)), basename(p)); } catch { return p; }
}

/** Closes a terminal's shell: SIGHUP on POSIX; ConPTY takes no signal name (it throws), a plain kill on Windows. */
function hangUp(proc: PtyProcess): void {
  if (pathStyle() === 'win32') proc.kill(); else proc.kill('SIGHUP');
}

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
}

function isDir(p: string): boolean {
  try { return existsSync(p) && statSync(p).isDirectory(); } catch { return false; }
}

export class TerminalManager extends EventEmitter {
  private terms = new Map<string, Term>();
  private colorIndex = 0;
  /** Text typed into each prompt and not sent (scheduled prompts never type over it). */
  private drafts = new DraftTracker();

  constructor(private readonly opts: TerminalManagerOptions) { super(); }

  create(o: CreateTerminal): TerminalInfo {
    return this.open(randomUUID(), o, null);
  }

  /** Starts a terminal's shell. `was`: the sleeping terminal it wakes, whose place, views and session it takes over. */
  private open(id: string, o: CreateTerminal, was: Term | null): TerminalInfo {
    // Canonical for the app (`C:/…` on Windows), native for the shell.
    const cwd = toCanonical(isDir(o.cwd) ? o.cwd : isDir(o.projectRoot) ? o.projectRoot : homedir());
    const launch = this.opts.launch(id, o.profile ?? 'user', { aliases: o.aliases });
    // The profile the shell really started with (an Atelier terminal without a captured environment is the user's).
    const profile = launch.profile ?? o.profile ?? 'user';
    const env = launch.env;
    if (o.command && launch.initCommandEnv) env[launch.initCommandEnv] = o.command;
    // Atelier's zsh adds this nonce to its OSC 133 marks (and drops the variable at once, so its programs never see
    // it): the app tells them from marks a program prints.
    const markNonce = profile === 'atelier' ? randomBytes(16).toString('hex') : undefined;
    if (markNonce) env.ATELIER_MARK_NONCE = markNonce;
    // Windows' PowerShell (your profile) runs atelier.ps1 too, without command marks, and Git Bash its own integration:
    // their prompt sends atelierd alone a signal (OSC 133;P, which the app ignores) with this nonce, kept out of the
    // terminal's info. On the Mac zsh sends it once: when the command that wakes a session, or sets a worktree up
    // before its Claude, is over.
    const builtIn = profile === 'user' || profile === 'atelier';
    const line = o.command?.trim();
    const afterSetUp = line ? commandAfterSetUp(line) : null;
    const signals = pathStyle() === 'win32' ? profile === 'user' || launch.promptSignal : (was || afterSetUp !== null) && launch.initCommandEnv;
    const promptNonce = signals ? randomBytes(16).toString('hex') : undefined;
    if (promptNonce) env.ATELIER_PROMPT_NONCE = promptNonce;
    if (pathStyle() === 'win32' && (builtIn || launch.promptSignal)) {
      // Claude's settings may call atelier-bridge by name (a home that needs quoting): this Atelier's bin first, before
      // $PROFILE runs, so another Atelier's bin (a dev build started from a terminal) or a relative entry never answers.
      const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'Path';
      if (env.ATELIER_HOME) {
        const bin = win32.join(env.ATELIER_HOME, 'bin');
        const rest = pathListSplit(env[pathKey] ?? '', 'win32').filter((d) => d && d.toLowerCase() !== bin.toLowerCase());
        env[pathKey] = pathListJoin([bin, ...rest], 'win32');
      }
      // atelier.ps1 runs after your $PROFILE: it adds to PATH only folders Windows' settings gained since this one,
      // never one your profile took off. (Git Bash keeps atelierd's environment.)
      if (builtIn) env.ATELIER_START_PATH = env[pathKey] ?? '';
    }
    // Woken, a launchd job with a name of its own: the old shell's may still be there.
    const spawn = this.opts.spawnFor ? this.opts.spawnFor(was ? randomUUID() : id) : nodePtySpawn;
    const proc = spawn(launch.file, launch.args, {
      name: 'xterm-256color', cols: o.cols, rows: o.rows, cwd: toNative(cwd), env, encoding: 'utf8'
    });
    const shellName = pathStyle() === 'win32' ? win32.basename(launch.file).toLowerCase().replace(/\.exe$/, '') : undefined;
    // Windows: no process to watch, so a Claude killed without SessionEnd is noticed when the shell draws its own prompt
    // again (the Atelier profile's OSC 133 A, your profile's 133 P, with this terminal's nonce: no program can print it).
    // On the Mac only a session being woken needs it: a Claude that ends as it starts may never be seen in front.
    const promptMark = markNonce && shellName ? `\x1b]133;A;atelier=${markNonce}` : promptNonce ? `\x1b]133;P;atelier=${promptNonce}` : null;
    // Every Windows terminal is node-pty's ConPTY (winpty before build 18309): told so, the screen doesn't reflow on a
    // resize the way ConPTY doesn't expect (it redraws itself).
    const windowsPty = windowsPtyFor(currentPlatform(), release());
    const screen = new Headless({ cols: o.cols, rows: o.rows, scrollback: this.opts.scrollback ?? 10000, allowProposedApi: true, ...(windowsPty ? { windowsPty } : {}) });
    const serializer = new SerializeAddon();
    screen.loadAddon(serializer);
    let gone!: () => void;
    const run: Run = { proc, screen, serializer, exited: new Promise((resolve) => { gone = resolve; }) };
    const info: TermBase = {
      id, projectRoot: o.projectRoot, cwd,
      color: o.color ?? SESSION_COLORS[this.colorIndex++ % SESSION_COLORS.length]!,
      foreground: shellName ?? proc.process, createdAt: was?.info.createdAt ?? Date.now(), profile, ...(markNonce ? { markNonce } : {}),
      ...(Number.isInteger(proc.pid) && proc.pid > 0 ? { pid: proc.pid } : {})
    };
    const command = afterSetUp ?? line;
    const launchedAsSession = !!command && (CLAUDE_COMMAND.posix.test(command) || (pathStyle() === 'win32' && CLAUDE_COMMAND.powershell.test(command)));
    const term: Term = { info, n: null, holdsN: false, launchedAsSession, startExpired: false, setUp: launchedAsSession && afterSetUp !== null, startTimer: null, name: o.nameState ?? renamed(o.name), label: renamed(o.label).name, session: null, shellPolls: 0, run, marksPrompt: !!launch.initCommandEnv, listeners: new Set(), held: null, closing: false, resumeOf: o.resumeOf, sessionSeen: false, lastInputAt: 0, lastOutputAt: 0, ...(shellName ? { shellName } : {}), ...(o.lastMessageAt !== undefined ? { seedAt: o.lastMessageAt } : {}) };
    if (was) Object.assign(term, { n: was.n, label: was.label, session: was.session, listeners: was.listeners, asleep: was.asleep, configDir: was.configDir, limits: was.limits, limitsDir: was.limitsDir } satisfies Partial<Term>);
    if (launchedAsSession) {
      // Claude never started (no session in the window): the terminal falls back to its default title, and says so.
      let claudeCame = false;
      const until = Date.now() + SET_UP_MS;
      const expire = () => {
        term.startTimer = null;
        // Its worktree is still being set up: a script of the shell's own reads as the shell, so what says it is over is
        // the shell's signal, where it gives one. A Claude in front has one window more, as any that starts.
        if (this.settingUp(term) && this.terms.get(id) === term && !claudeCame && Date.now() < until) {
          claudeCame = isClaudeProcess(term.info.foreground);
          if (promptMark !== null || !isShell(term.info.foreground)) { wait(); return; }
        }
        term.startExpired = true;
        if (this.terms.get(id) !== term || term.sessionSeen) return;
        if (!term.asleep) this.emit('changed');
        // A shell that drew something and isn't at its prompt yet is slow, or waits for someone: ended and started
        // again, it would only come back to the same.
        else if (term.sawClaude || term.shellName || (term.marksPrompt && term.lastOutputAt > 0)) this.asks(term);
        else this.fellBack(term);
      };
      const wait = () => { term.startTimer = setTimeout(expire, this.opts.startingMs ?? STARTING_MS); term.startTimer.unref?.(); };
      wait();
    }
    // An isolated terminal's shell reports its pid a moment after create (ports, work scan and cwd read it).
    proc.onPid?.((pid) => {
      if (this.terms.get(id) !== term || term.run !== run || !Number.isInteger(pid) || pid <= 0) return;
      info.pid = pid;
      this.emit('changed');
    });
    let markTail = '';
    proc.onData((data) => {
      // Put to sleep: what the closing Claude still draws is nobody's screen.
      if (term.run !== run) return;
      term.lastOutputAt = Date.now();
      screen.write(data);
      if (term.held) term.held.push(data);
      else if (!term.asleep) for (const l of term.listeners) l(data);
      if (!promptMark) return;
      const seen = markTail + data;
      markTail = seen.slice(-(promptMark.length - 1));
      // Back at the prompt with no Claude: the set-up failed, or was stopped. A plain terminal, from now.
      if (this.settingUp(term) && launch.initCommandEnv && seen.includes(promptMark)) {
        if (term.startTimer) clearTimeout(term.startTimer);
        term.startTimer = null;
        term.startExpired = true;
        term.info.foreground = shellName ?? proc.process;
        this.emit('changed');
        return;
      }
      if (term.session && seen.includes(promptMark)) {
        // Waking, a prompt before Claude's own is the shell's, unless it runs the command before its first one.
        if (term.asleep) { if (launch.initCommandEnv) this.fellBack(term); return; }
        if (!shellName) return;
        term.session = onShellForeground(term.session);
        term.info.foreground = shellName;
        this.emit('changed');
      }
    });
    proc.onExit(({ exitCode }) => {
      gone();
      if (term.run !== run) return;
      if (term.startTimer) clearTimeout(term.startTimer);
      // Its shell died before its Claude was back: asleep again, as it was.
      if (term.asleep && !term.closing) { this.fellBack(term, { exited: true }); return; }
      // Shell died with Claude still open and without anyone closing it (Mac restart, kill):
      // the session stays resumable, as after a service shutdown.
      if (term.keepAs) {
        this.emit('lost', { ...term.keepAs, endedAt: Date.now() });
      } else if (!term.closing && term.session) {
        this.emit('lost', this.resumableOf(term));
      } else if (!term.closing && term.resumeOf && !term.sessionSeen && Date.now() - info.createdAt < LAUNCH_FAILURE_MS) {
        this.emit('lost', { ...this.givenBack(term), endedAt: Date.now() });
      }
      this.terms.delete(id);
      this.drafts.forget(id);
      screen.dispose();
      this.emit('exit', id, exitCode ?? null);
      this.emit('changed');
    });
    this.terms.set(id, term);
    if (o.command && !launch.initCommandEnv) this.writeWhenReady(term, o.command);
    this.emit('changed');
    return this.toInfo(term);
  }

  /**
   * The initial command is written as if the user typed it, but only once the shell is ready
   * (first output followed by a moment of quiet): written earlier, the terminal would echo it twice.
   */
  private writeWhenReady(t: Term, command: string): void {
    const { proc } = t.run!;
    let quiet: NodeJS.Timeout | null = null;
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      sub.dispose();
      clearTimeout(limit);
      if (quiet) clearTimeout(quiet);
      if (this.terms.get(t.info.id) === t && t.run?.proc === proc) proc.write(command + '\r');
    };
    const sub = proc.onData(() => {
      if (quiet) clearTimeout(quiet);
      quiet = setTimeout(fire, 250);
    });
    const limit = setTimeout(fire, 5000);
  }

  /** Metadata to save to disk (never the terminals' content). */
  snapshotForRegistry(): RegistryTerminal[] {
    return [...this.terms.values()].map((t) => {
      const i = this.toInfo(t);
      return { id: i.id, projectRoot: i.projectRoot, cwd: i.session?.cwd ?? i.cwd, name: i.name, title: i.title, color: i.color, sessionId: i.session?.sessionId ?? null, state: i.session?.state ?? null, createdAt: i.createdAt, profile: i.profile, ...(t.name.name ? { nameSync: t.name.sync } : {}), ...(i.session?.lastMessageAt != null ? { lastMessageAt: i.session.lastMessageAt } : {}), ...(t.configDir ? { configDir: t.configDir } : {}), ...(t.asleep ? { asleepSince: t.asleep.since, ...(t.asleep.cut ? { cut: true as const } : {}) } : {}) };
    });
  }

  list(): TerminalInfo[] {
    return [...this.terms.values()].map((t) => this.toInfo(t));
  }

  private toInfo(t: Term): TerminalInfo {
    const title = terminalTitle(t.name, t.label, t.session, () => (this.showsClaude(t) ? `Claude · ${basename(t.info.cwd)}` : `Terminal ${this.numberOf(t)}`));
    const nameSync = visibleSync(t.name, !!t.session);
    return { ...t.info, title, name: t.name.name, session: t.session ? publicSession(t.session) : null, ...(nameSync ? { nameSync } : {}), ...(this.settingUp(t) ? { settingUp: true as const } : {}), ...(t.configDir ? { configDir: t.configDir } : {}), ...(t.asleep ? { asleep: { since: t.asleep.since, ...(t.asleep.waking ? { waking: true } : {}), ...(t.asleep.asking ? { asking: true } : {}), ...(t.asleep.failed ? { failed: true } : {}), ...(t.asleep.cut ? { cut: true } : {}) } } : {}) };
  }

  /** A session, or a terminal launched as one while Claude starts (no number taken for a title nobody sees). */
  private showsClaude(t: Term): boolean {
    return !!t.session || (t.launchedAsSession && !t.sessionSeen && !t.startExpired);
  }

  /** Its worktree is being set up, or its Claude about to say it is there. */
  private settingUp(t: Term): boolean {
    return t.setUp && !t.session && this.showsClaude(t);
  }

  /** The title is "Terminal N" right now (no name, label or session in front). */
  private showsNumber(t: Term): boolean {
    let shown = false;
    terminalTitle(t.name, t.label, t.session, () => { shown = !this.showsClaude(t); return ''; });
    return shown;
  }

  /**
   * The terminal's default number: the smallest not shown by another live terminal of the same project. A terminal
   * keeps its number while it shows it and gets it back after a name or a session if it is still free; one that has
   * kept showing a number wins it over one coming back to it.
   */
  private numberOf(t: Term): number {
    const taken = new Set<number>();
    for (const o of this.terms.values()) {
      if (o === t || o.info.projectRoot !== t.info.projectRoot) continue;
      if (!this.showsNumber(o)) o.holdsN = false;
      else if (o.holdsN && o.n !== null) taken.add(o.n);
    }
    if (t.n === null || taken.has(t.n)) {
      let n = 1;
      while (taken.has(n)) n += 1;
      t.n = n;
    }
    t.holdsN = true;
    return t.n;
  }

  /**
   * Hook event for a terminal: updates the session and, for file changes, returns the attribution; reply = what the
   * bridge prints back to Claude (a pending name), or null. remote: the claude.ai session Remote Control bridges it to,
   * as the hook's bridge says ('' none; undefined: unsaid). `turn`: how it stood to the session's turns when it came.
   */
  applyHook(id: string, payload: unknown, remote?: string): { ok: boolean; attribution: Attribution | null; reply: NameReply | null; turn?: TurnOfHook } {
    const t = this.terms.get(id);
    if (!t) return { ok: false, attribution: null, reply: null };
    const now = Date.now();
    // Asleep, only the woken Claude's start counts; the old one's goodbye may come even after it.
    const event = (payload as { hook_event_name?: unknown } | null)?.hook_event_name;
    const ignored = t.asleep ? !t.asleep.waking || event !== 'SessionStart' : event === 'SessionEnd' && now - (t.wokenAt ?? 0) < LATE_GOODBYE_MS;
    if (ignored) return { ok: true, attribution: null, reply: null };
    const turn = turnOfHook(t.session, payload, now);
    let next = reduceHook(t.session, payload, now);
    if (next === undefined) return { ok: false, attribution: null, reply: null };
    // A resumed conversation's first session starts with the conversation's last message time, when it really is that
    // conversation resuming (a resume that failed, then a fresh claude, is not); later ones (/clear) don't.
    if (next && t.seedAt !== undefined) {
      if ((payload as { source?: unknown }).source === 'resume') next = seedLastMessage(next, t.seedAt, now);
      t.seedAt = undefined;
    }
    // The account this hook's Claude runs with: its limits and its settings decide a usage-limit pause.
    const configDir = configDirOf((payload as { transcript_path?: unknown }).transcript_path) ?? t.configDir;
    if (next && (payload as { hook_event_name?: unknown }).hook_event_name === 'StopFailure') next = this.openPause(t, next, payload, configDir ?? null, now);
    // A new conversation in this terminal (/clear, another `claude`): a name synced with the previous one doesn't follow
    // it (a pending or Atelier-only name does: it is what the user called this terminal).
    if (t.session && next && next.sessionId !== t.session.sessionId && t.name.sync === 'synced') t.name = NO_NAME;
    // Remote Control, as Claude Code says with each hook; a bridge that says nothing leaves it as it was.
    if (next && remote !== undefined) next = withRemote(next, remote);
    t.session = next;
    if (next) t.sessionSeen = true;
    t.configDir = configDir;
    t.shellPolls = 0;
    const named = onNameHook(t.name, payload);
    t.name = named.state;
    if (t.asleep) this.awake(t, now);
    this.emit('changed');
    // Current color and name: they stay even if the session closes later.
    const attribution = attributionFromHook(payload, { id, color: t.info.color, title: this.toInfo(t).title }, Date.now());
    return { ok: true, attribution: attribution && { ...attribution, path: toCanonical(realPath(attribution.path)) }, reply: named.reply, turn };
  }

  /**
   * A rate_limit stop that Claude Code will continue at the reset reads as a pause:
   * its version from the foreground, its setting from the config dir, the evidence from the account's limits (as
   * merged, and this terminal's own) or Claude Code's words. Only a rate_limit stop reads the settings file.
   */
  private openPause(t: Term, s: SessionInfo, payload: unknown, configDir: string | null, now: number): SessionInfo {
    if (s.state !== 'error' || s.errorReason !== 'rate_limit') return s;
    const opened = openLimitPause(s, {
      usages: [this.opts.usageFor?.(configDir) ?? null, this.ownLimits(t, configDir)],
      message: (payload as { last_assistant_message?: unknown }).last_assistant_message,
      version: claudeVersion(t.info.foreground),
      autoContinue: this.opts.autoContinue?.(configDir) ?? true
    }, now);
    this.noteUnconfirmed(t, s, opened);
    return opened;
  }

  /**
   * The terminal's own limits when they belong to `configDir` (that dir's merged entry, else the terminal's
   * own): a Claude on another account here (`CLAUDE_CONFIG_DIR=B claude`) never pauses on the previous account's limit.
   */
  private ownLimits(t: Term, configDir: string | null): Usage | null {
    return t.limits && (t.limitsDir ?? null) === configDir ? t.limits : null;
  }

  /** A pause that just ended as unconfirmed, logged once per episode: a real limit Atelier missed can be diagnosed. */
  private noteUnconfirmed(t: Term, before: SessionInfo | null, after: SessionInfo | null): void {
    if (after?.limitPause?.over !== 'unconfirmed' || before?.limitPause?.over === 'unconfirmed') return;
    this.opts.log?.(`terminal ${t.info.id}: rate_limit stop without a usage limit in sight: shown as an error`);
  }

  /** Status line data: updates the session context and returns the limits, if any, with the config dir they belong to. */
  applyStatus(id: string, payload: unknown): { usage: Usage; configDir: string | null } | null {
    const t = this.terms.get(id);
    if (!t || t.asleep) return null;
    const now = Date.now();
    this.noteOrphanStatus(t, payload, now);
    const r = applyStatusLine(t.session, payload, now);
    const name = r.session ? onNameStatus(t.name, payload, r.session.sessionId) : t.name;
    const dir = r.configDir ?? t.configDir;
    if (r.usage) { t.limits = stampUsage(t.limits ?? null, r.usage, now); t.limitsDir = dir ?? null; }
    // Claude Code's status line runs just after its error message: its limits, or the account's as atelierd merged them
    // so far, may prove a rate_limit stop a usage limit within its first seconds.
    const session = confirmLimitPause(r.session, [this.ownLimits(t, dir ?? null), this.opts.usageFor?.(dir ?? null) ?? null], now);
    this.noteUnconfirmed(t, r.session, session);
    if (session !== t.session || name !== t.name || dir !== t.configDir) {
      t.session = session; t.name = name; t.configDir = dir;
      if (session) t.sessionSeen = true;
      this.emit('changed');
    }
    if (!r.usage) return null;
    // A status line without its own path counts for the dir this terminal already knows.
    return { usage: t.limits!, configDir: dir ?? null };
  }

  /**
   * A status line for a session no hook announced never makes a session (only hooks do), so a terminal whose hooks
   * never reach atelierd stays "Starting…" with no word anywhere: logged once per terminal, when such status lines for
   * one session keep coming past ORPHAN_STATUS_MS.
   */
  private noteOrphanStatus(t: Term, payload: unknown, now: number): void {
    if (t.orphan === 'logged') return;
    const sessionId = typeof payload === 'object' && payload !== null ? (payload as { session_id?: unknown }).session_id : undefined;
    if (typeof sessionId !== 'string' || !sessionId || t.session?.sessionId === sessionId) { t.orphan = undefined; return; }
    if (t.orphan?.sessionId !== sessionId) { t.orphan = { sessionId, at: now }; return; }
    if (now - t.orphan.at < ORPHAN_STATUS_MS) return;
    t.orphan = 'logged';
    this.opts.log?.(`terminal ${t.info.id}: status line without SessionStart: Claude's hooks are not reaching atelierd`);
  }

  /** A name given in Atelier: shown at once, handed to Claude with the session's next prompt or start. */
  rename(id: string, name: string | null): void {
    const t = this.must(id);
    t.name = renamed(name);
    this.emit('changed');
  }

  markSeen(id: string): void {
    const t = this.must(id);
    if (!t.session) return;
    const s = markSeen(t.session);
    if (s !== t.session) { t.session = s; this.emit('changed'); }
  }

  has(id: string): boolean {
    return this.terms.has(id);
  }

  /** The process in front of a terminal (Claude Code's native binary is named after its version); null when gone. */
  foregroundOf(id: string): string | null {
    return this.terms.get(id)?.info.foreground ?? null;
  }

  /**
   * Attaches a listener: first the serialized screen (onSnapshot), then the following data (onData).
   * Writing to xterm is asynchronous: an empty marker is queued and the screen is serialized once it has
   * been parsed. Whatever arrives before the marker is in the screen, whatever arrives after goes into the queue
   * and is delivered right after the screen: nothing lost, nothing duplicated.
   */
  attach(id: string, onSnapshot: (snapshot: string) => void, onData: (data: string) => void): () => void {
    const t = this.must(id);
    let ready = false;
    let detached = false;
    const queue: string[] = [];
    const listener = (data: string) => { if (ready) onData(data); else queue.push(data); };
    t.listeners.add(listener);
    const show = (snapshot: string) => {
      if (detached) return;
      onSnapshot(snapshot);
      for (const d of queue.splice(0)) onData(d);
      ready = true;
    };
    if (t.asleep && !t.asleep.asking) void t.asleep.screen.then(show);
    else { const { screen, serializer } = t.run!; screen.write('', () => show(snapshotOf(screen, serializer))); }
    return () => { detached = true; t.listeners.delete(listener); };
  }

  // A closing terminal is never typed into, resized or killed again: on Windows its ConPTY console is already freed,
  // and node-pty would free it twice (atelierd dies, every terminal with it).
  input(id: string, data: string): void {
    const t = this.terms.get(id);
    if (!t?.run || t.closing) return;
    // Waking, and nothing there asks for it: what is typed meanwhile waits in the app, for Claude's prompt.
    if (t.asleep && !t.asleep.asking) return;
    // In a permission or question dialog the Enter answers it: it sends no draft (drafts.ts).
    // Before its Claude is back there is no prompt to leave a draft in.
    if (!t.asleep) this.drafts.note(id, data, isWaiting(t.session));
    // Only what types into the prompt is typing: focus, mouse and terminal reports flow all the time.
    if (typesSomething(data)) t.lastInputAt = Date.now();
    t.run.proc.write(data);
  }

  /** atelierd's own write (a scheduled prompt): no one's input, no draft. False when the terminal is gone or closing. */
  writeOwn(id: string, data: string): boolean {
    const t = this.terms.get(id);
    if (!t?.run || t.closing || t.asleep) return false;
    // Followed like any input: a paste left without its Enter shows up as a draft, so nothing is typed over it.
    this.drafts.note(id, data, false);
    t.run.proc.write(data);
    return true;
  }

  /** What a scheduled prompt checks before typing into this terminal; null when gone. */
  promptState(id: string): { bracketed: boolean; draft: boolean; lastInputAt: number; lastOutputAt: number } | null {
    const t = this.terms.get(id);
    if (!t?.run || t.closing || t.asleep) return null;
    return { bracketed: t.run.screen.modes.bracketedPasteMode, draft: this.drafts.has(id), lastInputAt: t.lastInputAt, lastOutputAt: t.lastOutputAt };
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.terms.get(id);
    if (!t?.run || t.closing) return;
    t.run.proc.resize(cols, rows);
    t.run.screen.resize(cols, rows);
  }

  /** resumable: its Claude session (if any) comes back under Resume once the shell exits (capability 'kill-resumable'). */
  kill(id: string, o: { resumable?: boolean } = {}): void {
    const t = this.terms.get(id);
    if (!t || t.closing) return;
    if (!t.run) {
      // Asleep, there is no shell to wait for.
      this.terms.delete(id);
      this.drafts.forget(id);
      if (o.resumable) this.emit('lost', this.resumableOf(t));
      this.emit('exit', id, null);
      this.emit('changed');
      return;
    }
    // A resume whose Claude has not started yet gives its own entry back.
    if (o.resumable) t.keepAs = t.session ? this.resumableOf(t) : t.resumeOf && !t.sessionSeen ? this.givenBack(t) : undefined;
    this.close(t);
  }

  /**
   * The entry a resume gives back when its Claude never started: under this terminal's id, like every resume entry —
   * the app moved the session's task link and pin to it when the resume replied.
   */
  private givenBack(t: Term): Resumable {
    return { ...t.resumeOf!, id: t.info.id };
  }

  /** The resume entry of a terminal's Claude session, as it stands now. */
  private resumableOf(t: Term): Resumable {
    const session = t.session!;
    const i = this.toInfo(t);
    return { id: i.id, projectRoot: i.projectRoot, cwd: session.cwd ?? i.cwd, title: i.title, color: i.color, sessionId: session.sessionId, endedAt: Date.now(), profile: i.profile, name: i.name, ...(t.name.name ? { nameSync: t.name.sync } : {}), ...(session.lastMessageAt != null ? { lastMessageAt: session.lastMessageAt } : {}), ...(t.configDir ? { configDir: t.configDir } : {}) };
  }

  /**
   * Hangs a terminal up once. A hang-up that throws because the shell already exited counts (its exit removes it); one
   * that throws with the shell still running on POSIX leaves it open again, or it would stay "Closing…" for good. On
   * Windows a throw always counts: node-pty may throw after it freed the ConPTY console, the shell still running for a
   * moment, and a second free kills atelierd with every terminal.
   *
   * Where closing the console waits for its programs (`endTree`), taskkill on the shell's tree starts first: the close
   * then waits only for it ending them.
   */
  private close(t: Term): void {
    if (!t.run) return;
    t.closing = true;
    if (!this.hangUp(t, t.run)) { t.closing = false; t.keepAs = undefined; }
  }

  /** False: the shell still runs. */
  private hangUp(t: Term, run: Run): boolean {
    const pid = t.info.pid;
    if (this.opts.endTree && pid !== undefined && t.shellName) {
      try { this.opts.endTree(pid, `${t.shellName}.exe`); } catch { /* the console closes all the same */ }
    }
    try { hangUp(run.proc); } catch {
      return pathStyle() === 'win32' || pid === undefined || !(this.opts.isAlive ?? processAlive)(pid);
    }
    return true;
  }

  /**
   * Puts a terminal's Claude session to sleep: its processes end, everything else about it stays. Throws the reason
   * when it can't (SleepRefusal), and leaves it as it was. `scheduled`: a scheduled prompt waits for it.
   */
  sleep(id: string, o: { scheduled?: boolean } = {}): void {
    const t = this.must(id);
    const run = t.run;
    if (!run || t.asleep) throw new Error('asleep');
    if (t.closing) throw new Error('closing');
    const why = sleepRefusal(t.session, { draft: this.drafts.has(id), scheduled: o.scheduled ?? false });
    if (why) throw new Error(why);
    // Not running any more before it is hung up: whatever its shell says from here on is nobody's.
    t.run = null;
    if (!this.hangUp(t, run)) { t.run = run; throw new Error('still running'); }
    for (const l of t.listeners) l(AT_REST);
    t.asleep = { since: Date.now(), screen: lastScreen(run), gone: run.exited };
    this.withoutShell(t);
    this.emit('changed');
  }

  /**
   * Starts a sleeping session again, in its terminal: its views keep the last screen until the new Claude reports
   * itself. Throws when it is not asleep, or was closed meanwhile.
   */
  async wake(id: string, o: WakeTerminal): Promise<TerminalInfo> {
    const t = this.must(id);
    if (!t.asleep || t.asleep.waking) throw new Error('not asleep');
    const { failed: _failed, ...asleep } = t.asleep;
    t.asleep = { ...asleep, waking: true };
    this.emit('changed');
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([t.asleep.gone, new Promise<void>((r) => { timer = setTimeout(r, OLD_SHELL_MS); })]);
    clearTimeout(timer);
    if (this.terms.get(id) !== t) throw new Error('closed');
    const { projectRoot, cwd, color, profile } = t.info;
    try {
      return this.open(id, {
        projectRoot, cwd: t.session?.cwd ?? cwd, color, cols: o.cols, rows: o.rows, command: o.command, profile: o.profile ?? profile, aliases: o.aliases,
        nameState: resumedName({ name: t.name.name, nameSync: t.name.sync }), ...(t.session?.lastMessageAt != null ? { lastMessageAt: t.session.lastMessageAt } : {})
      }, t);
    } catch (err) {
      this.fellBack(t);
      throw err;
    }
  }

  /** A session of a previous atelierd, asleep in its terminal. */
  restore(r: RegistryTerminal, now: number): void {
    if (!r.sessionId || this.terms.has(r.id)) return;
    const { session, cut } = asleepSession({ sessionId: r.sessionId, title: r.title, state: r.state, lastMessageAt: r.lastMessageAt }, now);
    this.colorIndex = SESSION_COLORS.indexOf(r.color) + 1;
    this.terms.set(r.id, {
      info: { id: r.id, projectRoot: r.projectRoot, cwd: r.cwd, color: r.color, foreground: 'claude', createdAt: r.createdAt, ...(r.profile ? { profile: r.profile } : {}) },
      n: null, holdsN: false, launchedAsSession: true, startExpired: false, setUp: false, startTimer: null,
      name: resumedName({ name: r.name, nameSync: r.nameSync ?? 'kept' }), label: r.title, session: { ...session, cwd: r.cwd }, shellPolls: 0,
      run: null, marksPrompt: false, listeners: new Set(), held: null, closing: false, sessionSeen: true, lastInputAt: 0, lastOutputAt: 0,
      asleep: { since: r.asleepSince ?? now, ...(cut || r.cut ? { cut: true as const } : {}), screen: Promise.resolve(''), gone: Promise.resolve() },
      ...(r.configDir ? { configDir: r.configDir } : {})
    });
    this.emit('changed');
  }

  /** What only a running shell has. */
  private withoutShell(t: Term): void {
    if (t.startTimer) { clearTimeout(t.startTimer); t.startTimer = null; }
    const { pid: _pid, markNonce: _nonce, ...info } = t.info;
    t.info = info;
  }

  /** Its Claude is up: the views get its screen, unless they have it already. */
  private awake(t: Term, now: number): void {
    const { asking } = t.asleep!;
    t.asleep = undefined;
    t.wokenAt = now;
    if (!asking) this.showLive(t);
  }

  /**
   * Waking, what runs there waits for someone: it drew something, and nothing since. In front, Claude always does. The
   * shell's startup files before it (they ask whether to update them, or for a passphrase) do with a line left open:
   * where they only say what they are at, they end it. So too on Windows, where nothing tells which of the two it is.
   */
  private waits(t: Term): boolean {
    if (t.lastOutputAt === 0 || Date.now() - t.lastOutputAt < ASKS_AFTER_MS) return false;
    return (!!t.sawClaude && !t.shellName) || (t.marksPrompt && t.run!.screen.buffer.active.cursorX > 0);
  }

  /**
   * Waking, its shell is at a prompt of its own with its command gone, and didn't say so: its startup files were stopped
   * where nothing of Atelier's was left, or put another shell in its place. A shell reads a line with pastes marked. Not
   * where the command is typed at that very prompt; nor on Windows, where nothing tells whose the marking is, and the
   * one in front is always taken for Claude.
   */
  private atItsPrompt(t: Term): boolean {
    return t.marksPrompt && isShell(t.info.foreground) && t.run!.screen.modes.bracketedPasteMode;
  }

  /**
   * Its Claude, or the shell before it, waits for an answer before the conversation goes on: the views get its screen,
   * and it their keys.
   */
  private asks(t: Term): void {
    if (t.asleep!.asking) return;
    t.asleep = { ...t.asleep!, asking: true };
    this.showLive(t);
    this.emit('changed');
  }

  /**
   * A wake that came to nothing: asleep again, with its conversation. Its last screen is now what the shell said of it,
   * or the one it had when it said nothing. `exited`: the shell is gone by itself, its console with it.
   */
  private fellBack(t: Term, o: { exited?: boolean } = {}): void {
    const run = t.run;
    const { waking: _waking, asking: _asking, ...asleep } = t.asleep!;
    t.run = null;
    t.asleep = { ...asleep, failed: true };
    if (run) {
      t.asleep.gone = run.exited;
      if (t.lastOutputAt > 0) {
        const screen = lastScreen(run);
        t.asleep.screen = screen;
        void screen.then((s) => { if (t.asleep?.screen === screen) for (const l of t.listeners) l('\x1bc' + s); });
      } else run.screen.dispose();
      if (!o.exited) this.hangUp(t, run);
    }
    this.withoutShell(t);
    this.emit('changed');
  }

  /** The views' old screen is cleared for the live one; what comes meanwhile follows it. */
  private showLive(t: Term): void {
    const { screen, serializer } = t.run!;
    const held: string[] = [];
    t.held = held;
    screen.write('', () => {
      const all = ['\x1bc' + snapshotOf(screen, serializer), ...held];
      t.held = null;
      for (const d of all) for (const l of t.listeners) l(d);
    });
  }

  /** Updates the foreground process; emits 'changed' only if something changed. */
  pollForeground(): void {
    let changed = false;
    for (const t of this.terms.values()) {
      if (!t.run) continue;
      let fg = t.info.foreground;
      if (t.shellName) fg = t.session ? 'claude' : t.shellName;
      else try { fg = t.run.proc.process; } catch { /* process just exited */ }
      if (fg !== t.info.foreground) { t.info.foreground = fg; changed = true; }
      // Waking: the shell is in front until it runs Claude.
      if (t.asleep && !(t.sawClaude ||= isClaudeProcess(fg))) {
        if (this.atItsPrompt(t)) this.fellBack(t); else if (this.waits(t)) this.asks(t);
        continue;
      }
      // Claude exited without SessionEnd (kill, crash): the shell is back in the foreground for two reads in a row.
      if (t.session && isShell(fg)) {
        t.shellPolls += 1;
        if (t.shellPolls < 2) continue;
        t.shellPolls = 0;
        if (t.asleep) this.fellBack(t); else t.session = onShellForeground(t.session);
        changed = true;
      } else {
        t.shellPolls = 0;
        if (t.asleep && this.waits(t)) this.asks(t);
      }
    }
    if (changed) this.emit('changed');
    this.sweepSessions(Date.now());
  }

  /**
   * Drops the subagents with no event for 2 hours (a lost SubagentStop) and the background tasks unconfirmed for 24
   * hours; ends the usage-limit pauses nothing confirmed in time, or whose reset passed long ago;
   * emits 'changed' only if any was.
   */
  sweepSessions(now: number): void {
    let changed = false;
    for (const t of this.terms.values()) {
      if (!t.session) continue;
      const s = sweepLimitPause(expireBackground(expireSubagents(t.session, now), now), now);
      this.noteUnconfirmed(t, t.session, s);
      if (s !== t.session) { t.session = s; changed = true; }
    }
    if (changed) this.emit('changed');
  }

  disposeAll(): void {
    for (const t of this.terms.values()) {
      if (t.startTimer) { clearTimeout(t.startTimer); t.startTimer = null; }
      if (t.closing) continue;
      this.close(t);
    }
  }

  private must(id: string): Term {
    const t = this.terms.get(id);
    if (!t) throw new Error(`unknown terminal: ${id}`);
    return t;
  }
}
