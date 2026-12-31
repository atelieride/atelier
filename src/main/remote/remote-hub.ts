// iPhone access in the main process: with Settings › iPhone on, this computer keeps one connection to the relay and
// serves each paired phone that connects through it — the state of its projects and sessions as their sidebar rows
// show them, each project's sidebar arrangement, the accounts' limits, how Atelier looks (its theme and terminal
// settings), a terminal's screen and output, a Claude session's conversation as data (followed with no terminal
// attached), typing, sizes, images handed over for a prompt or a paste, new sessions, the actions on rows (Allow /
// Deny, rename, close, resume, dismiss), on workspaces and activities (new, renamed, closed, a row moved in: applied
// by the project's window, opened for it when closed) and on the project windows themselves (opened as a recent
// project opens, closed as their own close does), a project's changed files and one file's difference (read-only, by
// opaque keys) —
// sends the push notifications phones registered for, and runs pairing (the code, the Allow/Deny question to the
// windows). Off, no relay connection exists at all. A phone only names what the state listed: opaque project ids,
// terminal, place and account ids, never paths, commands, directories or profiles. It sees paths and commands only
// inside a conversation's entries and dialogs, as Claude Code shows them.
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import type { RemoteDeviceInfo, RemoteLayout, RemotePairingEvent, RemotePairingStart, RemotePlace, RemotePlaceOp, RemotePlaceResult, RemoteRelayState, RemoteRowsEvent, RemoteSized, RemoteStatus } from '@shared/remote';
import type { ChangeRow } from '@shared/change-rows';
import { accountsFor } from '@shared/claude-accounts';
import { ACTIVITIES_OFF, WORKSPACES_OFF, relayBase } from '@shared/remote';
import type { Settings } from '@shared/settings';
import type { PortsMap } from '@shared/ports';
import type { PrEntry } from '@shared/pr';
import type { Resumable, TerminalInfo } from '@shared/protocol';
import type { ContextErrorKind, ContextProgress, ContextResult } from '@shared/context-usage';
import type { UsageEntry } from '@shared/session';
import type { SpeechEvent } from '@shared/speech/protocol';
import type { VoiceStartResult, VoiceView } from '@shared/api';
import type { DialogKey } from '@shared/voice/route';
import type { PhoneEars, VoiceResumeResult } from '../voice/service';
import { waitTarget } from '@shared/session-view';
import { sessionTranscript } from '../claude-history';
import type { SecretStore } from '../connectors/secret-store';
import type { RemoteViewer } from '../terminal-hub';
import type { Size } from '../terminal-sizes';
import { SecureChannel, type Admission } from './channel';
import { DeviceStore, type PairedDevice } from './devices';
import { IdentityStore, type RemoteIdentity } from './identity';
import { LayoutStore } from './layouts';
import { PushDecider, collapseKeyOf, noticeJson, type AttentionNews } from './push';
import { pushKeyId, sealPush } from './push-seal';
import { PushStore } from './push-store';
import { THEME_BLOCKS } from '../theme-chrome';
import { pruneClipboardImages } from '../clipboard-image';
import { lookKey, remoteLook } from './look';
import { phoneContextReport } from './context';
import { findChange, phoneChangeList, phoneDiff, type ChangeSides, type ProjectChanges } from './changes';
import { CLOSE, placeNameProblem, type ByeReason, type DeviceMessage, type ErrorCode, type HostMessage, type RemoteAccount, type RemoteFeatures, type RemoteLook, type RemoteVoiceView, remoteVoiceView } from './messages';
import { phoneVoiceIO, type PhoneSpeechLink, type PhoneVoiceIO } from './voice-io';
import { Pairing } from './pairing';
import { RelayLink, type RelayLinkOptions } from './relay-link';
import { PhoneConversations } from './conversation-requests';
import { IMAGE_GONE, PhoneImages, imagePaste } from './images';
import { ConversationBook, type ConversationDeps } from './conversations';
import { allowKey, denyKey, type ScreenView } from './prompt';
import { WaitBook, anyWait } from './rows';
import { AnswerBook } from '../session-control/answers';
import { answering, SessionControl } from '../session-control/control';
import { GONE, NOT_CLAUDE, reasonOf, type ConversationHost, type ConversationTiming } from '../session-control/host';
import type { OutboxTiming, PromptOutbox } from '../session-control/outbox';
import { projectIdOf, remoteState, remoteUsage, type RemoteState, type WorkingTreeLink } from './state';
import { MAX_APP_MESSAGE, type ChannelKind } from './wire';

/** What the hub needs of TerminalHub. */
export interface RemoteTerminals {
  allTerminals(): readonly TerminalInfo[];
  /** The sessions offered to resume, every project's. */
  allResumables(): readonly Resumable[];
  /** The Claude accounts' limits, per config dir, from the status line. */
  usageList(): readonly UsageEntry[];
  /** Terminals launched as Claude sessions whose Claude hasn't started yet. */
  startingIds(): ReadonlySet<string>;
  onShown(cb: () => void): () => void;
  addRemoteViewer(v: RemoteViewer): number;
  removeRemoteViewer(key: number): void;
  /** The viewer watches a terminal from its screen on, at its size: taking the terminal's size unless `take` is false. */
  remoteAttach(key: number, id: string, cols: number, rows: number, take?: boolean): Promise<void>;
  remoteDetach(key: number, id: string): void;
  remoteInput(key: number, id: string, data: string): boolean;
  remoteResize(key: number, id: string, cols: number, rows: number): boolean;
  remoteSized(): RemoteSized[];
  createRemoteSession(o: { project: string; kind: 'claude' | 'terminal'; cols: number; rows: number; account?: string }): Promise<TerminalInfo>;
  /** A session's screen as text rows (Allow reads the permission dialog's own "Yes" from it). */
  permissionScreen(id: string): Promise<string[]>;
  /** A session's screen with its dim text told apart (the dialog at its bottom is read from it). */
  screenView(id: string): Promise<ScreenView>;
  /** An Atelier window has the terminal open. */
  windowShows(id: string): boolean;
  /** When a window last typed in the terminal (ms), 0 if it hasn't. */
  lastWindowInput(id: string): number;
  /** A project's terminal's Claude account dir, when it isn't the default account (its transcripts are there). */
  accountDirOf(project: string | null, terminalId: string | undefined): string | undefined;
  /** A key pressed in a session's permission dialog: the digit of an option, or Esc. */
  answerKey(id: string, key: string): void;
  /** Whether atelierd offers a guarded Enter (one that goes only if no turn started since a given moment). */
  canGuardSubmit?(): boolean;
  /** An Enter into terminal `id` that atelierd withholds if Claude's state changed after `sinceSeq`. */
  guardedSubmit?(id: string, sinceSeq: number): Promise<'sent' | 'waiting' | 'unsupported' | 'gone'>;
  /** Wakes a sleeping session and resolves once its Claude is back; fails when it doesn't come back. */
  wakeSession?(id: string): Promise<void>;
  renameRemote(id: string, name: string): Promise<void>;
  closeRemote(id: string): Promise<void>;
  resumeRemote(id: string, cols: number, rows: number): Promise<TerminalInfo>;
  dismissRemote(id: string): Promise<void>;
}

/** How opening or closing a project's window went: done, or why not, in a few words a phone shows. */
export type RemoteWindowResult = { ok: true } | { ok: false; code: 'not-found' | 'invalid' | 'failed'; message: string };

/** Voice mode, for the phones: a phone may be its ears and mouth, and drives it while it has the voice. */
export interface RemoteVoice {
  /** A phone may start voice now: this Mac can do it and it is turned on. */
  offered(): boolean;
  start(terminalId: string, phone: PhoneEars): Promise<VoiceStartResult>;
  resume(terminalId: string, phone: PhoneEars): Promise<VoiceResumeResult>;
  /** The phone `device` ended its voice itself (its own, or its start on its way): nothing more goes to it. */
  endedBy(device: string): void;
  mute(muted: boolean): void;
  hold(on: boolean): void;
  hush(): void;
  choose(n: number, key: DialogKey): void;
  /** The paired device that has the voice (its id), or null. */
  heldBy(): string | null;
  view(): VoiceView;
}

/** Voice views go to the phones at most this often (coalesced). */
const VOICE_VIEW_MS = 100;

export interface RemoteHubDeps {
  home: string;
  /**
   * Where the images phones hand over are kept, for the programs in the terminals to read: the folder Atelier keeps
   * the images pasted into its own terminals in (clipboardImageDir), pruned after a day.
   */
  imageDir: string;
  secrets: Pick<SecretStore, 'available' | 'read' | 'write' | 'remove'>;
  settings(): Settings;
  /** The relay to dial: the setting (or a test relay in development). */
  relayUrl(): string;
  terminals: RemoteTerminals;
  /** The open project windows' roots in order, and the recent projects. */
  projects(): { open: string[]; recent: string[] };
  /** This computer as phones see it. */
  host: { name: string; app: string; platform: 'darwin' | 'win32' };
  /** The default Claude account's config dir (a session's account is found by its dir). */
  defaultDir(): string;
  /** A project's terminals' listening ports as their rows show them (none with Show listening ports off). */
  ports?(root: string): PortsMap;
  /** A project's sessions' pull requests. */
  prs?(root: string): Record<string, PrEntry>;
  /** A path with its links resolved. */
  realOf?(p: string): string;
  /** A terminal's profile label as its row's chip shows it: null for the default one. */
  profileOf?(t: TerminalInfo): string | null;
  /** The working trees a project's windows show, with their worktree links: a row in a linked worktree is named as it. */
  trees?(root: string): readonly WorkingTreeLink[];
  /** What a phone did to a project's rows, for its main window to follow (nothing when it isn't open). */
  rows?(root: string, e: RemoteRowsEvent): void;
  /**
   * A change to a project's workspaces and activities, applied by its main window (opened first when it is closed): the
   * window's answer. Without it every such request is `failed`.
   */
  places?(root: string, op: RemotePlaceOp): Promise<RemotePlaceResult>;
  /**
   * The project windows: `open` as opening a recent project does (an open one comes to the front); `close` as the
   * window's own close does, `sessions` being the phone's user's answer about what is still busy in it. Without them
   * every such request is `failed`.
   */
  windows?: {
    open(root: string): Promise<RemoteWindowResult>;
    close(root: string, sessions?: 'keep' | 'stop'): Promise<RemoteWindowResult>;
  };
  /**
   * What fills a Claude session's context, analysed as Atelier's Context Usage does (a private copy of the session,
   * nothing sent to Claude); its progress while it runs. Without it every `context` is `failed`.
   */
  context?(terminalId: string, onProgress: (p: ContextProgress) => void): Promise<ContextResult>;
  /**
   * A project's changes as its Changes lists them: the statuses its windows show and a row per changed file with the
   * sessions that changed it. Null for a project no window has open; 'reading' while git hasn't read every repository
   * of a window just opened yet (an empty list then would read as nothing changed). Without it no project has changes
   * to show.
   */
  changes?(root: string): ProjectChanges | 'reading' | null;
  /**
   * Both sides of one of those files (HEAD's and the disk's), never through a link nor out of its repository, `binary`
   * or `large` instead when they aren't shown; `head` is HEAD's commit as its repository's status gives it (null
   * before the first commit). Without it every `diff` is `failed`.
   */
  readChange?(row: ChangeRow, head: string | null): Promise<ChangeSides>;
  /** The user is away from this computer (idle for 2 minutes, or its screen locked): phones may ring. */
  away?(): boolean;
  /** Voice mode: a phone may start it, be its ears and mouth, and drive it. Without it phones are told it is off. */
  voice?: RemoteVoice;
  emitStatus(s: RemoteStatus): void;
  emitPairing(e: RemotePairingEvent): void;
  log?(message: string): void;
  /** `imageMs`: how long an image's reference names it (10 minutes). */
  timing?: Partial<{ stateMs: number; usageMs: number; outMs: number; decideMs: number; codeTtlMs: number; imageMs: number; changesReadyMs: number }>;
  link?: Pick<RelayLinkOptions, 'timing' | 'budget'>;
  /**
   * The conversations phones follow: where a session's transcript is (by default as Claude Code keeps it, in the
   * session's own account's folder), the home `~` stands for (the user's), and the timings, an Enter's wait measured on
   * `now` when given, and how soon a prompt waiting for an idle Claude is tried again.
   */
  conversation?: Partial<ConversationDeps> & { timing?: Partial<ConversationTiming> & Partial<OutboxTiming> };
}

/** State goes out at most this often (coalesced), only when it changed. */
const STATE_MS = 200;
/** Usage likewise, at most once a second. */
const USAGE_MS = 1000;
/**
 * A phone's `changes` or `diff` for a project git is still reading (a window just opened, Atelier just started) waits
 * this long for it, looking again this often, then is answered `busy` STILL_READING (the phone asks again).
 */
const CHANGES_READY_MS = 5000;
const CHANGES_READY_POLL_MS = 100;
/** A push the relay hasn't answered within this long is forgotten. */
const PUSH_ANSWER_MS = 120_000;
/** One `out` per terminal at most this often: what arrives in between is concatenated, in order. */
const OUT_MS = 16;
/** More output than this queued for a phone (a slow link): its channel closes, it reconnects and attaches again. */
const MAX_BACKLOG = 8 * 1024 * 1024;
/** Characters per `out` message at most (its JSON stays far below the 8 MiB message size). */
const OUT_CHUNK = 512 * 1024;
/** A screen larger than a message can carry loses its oldest lines. */
const SNAPSHOT_MAX = MAX_APP_MESSAGE - 64 * 1024;
const DEFAULT_SIZE: Size = { cols: 120, rows: 36 };
/**
 * A followed conversation's changes go at most this often; typing into a session pauses this long between keys and
 * before an Enter, and waits for an Enter at most this long; a prompt's image waits for its marker longer (Claude
 * Code reads and scales its file first), and a whole prompt's typing, up to 5 images and its text, is cut at 20 s.
 */
const CHAT_TIMING: ConversationTiming = { chatMs: 100, keyMs: 300, enterMs: 400, enterCapMs: 2000, imageCapMs: 8000, typingCapMs: 20_000 };
/**
 * A prompt waiting for an idle Claude is tried this soon after it came or its session's hooks changed, then twice as
 * long after each try, up to every 5 s (each try reads the screen); dropped once text typed on the computer has kept it
 * out for 15 minutes.
 */
const OUTBOX_TIMING: OutboxTiming = { retryMs: 400, slowMs: 5000, staleMs: 15 * 60_000 };
/** While sessions are starting, the state is looked at again this often (a start that never came ends at 30 s). */
const STARTING_RECHECK_MS = 5000;
/** Channels still in their handshake (or waiting to be let in) at once, at most. */
const MAX_HANDSHAKES = 16;
/** Sessions phones have analysed at once, at most, whichever phones asked. */
const MAX_ANALYSES = 2;

/** What a phone's state is compared by: equal, it isn't sent again. */
const stateKey = (st: RemoteState): string => JSON.stringify([st.projects, st.sessions, st.resumables, st.features]);

/** The newest lines of a screen whose message would be too large; whole lines only. */
function fitScreen(data: string): string {
  let d = data;
  while (Buffer.byteLength(JSON.stringify(d), 'utf8') > SNAPSHOT_MAX) {
    const cut = d.indexOf('\n', Math.floor(d.length / 4));
    d = cut === -1 ? d.slice(Math.floor(d.length / 2)) : d.slice(cut + 1);
  }
  return d;
}

/**
 * A project's layout as phones get it and its places are checked against: its activities as Settings has them now,
 * over a layout its window sent before that changed (a closed window sends none). Turned off, they are kept aside as
 * the window does: only workspaces stay places, each activity's rows are its workspace's, and the one in front is its
 * workspace.
 */
function liveLayout(layout: RemoteLayout | null, activities: boolean): RemoteLayout | null {
  const ws = layout?.workspaces;
  if (!layout || !ws || ws.activities === activities) return layout;
  if (activities) return { ...layout, workspaces: { ...ws, activities } };
  const parentOf = new Map(ws.places.flatMap((p) => (p.parent !== undefined ? [[p.id, p.parent] as const] : [])));
  const members = Object.fromEntries(Object.entries(ws.members).map(([row, place]) => [row, parentOf.get(place) ?? place]));
  const places = ws.places.filter((p) => p.parent === undefined);
  return { ...layout, workspaces: { active: parentOf.get(ws.active) ?? ws.active, activities, places, members } };
}

/** Splits text into pieces of at most `n` characters, never between the halves of a surrogate pair. */
function chunks(text: string, n: number): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(at + n, text.length);
    if (end < text.length && /[\udc00-\udfff]/.test(text[end]!)) end--;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

interface SessionHost extends ConversationHost {
  rootOf(projectId: string): string | null;
  /** A listed project's layout, as its window last showed it (null: never shown with iPhone access on). */
  layoutOf(root: string): RemoteLayout | null;
  /** Settings' switches for what a phone may use, now. */
  features(): RemoteFeatures;
  /** The key of the wait a session is in, when the row may answer it. */
  waitKey(t: TerminalInfo): string | null;
  /** The conversations phones follow, read once for all of them. */
  book: ConversationBook;
  conversationTiming: ConversationTiming;
  /** Every phone's prompts, typed or waiting for an idle Claude. */
  outbox: PromptOutbox;
  /** A resumable the state lists: its project's root. */
  resumableRoot(id: string): string | null;
  /** A row the state lists (a session, a terminal or a resumable): its project's root. */
  rowRoot(id: string): string | null;
  /** Place `id` as project `root`'s layout lists it; 'elsewhere' when only another project's layout does. */
  placeIn(root: string, id: string): RemotePlace | 'elsewhere' | null;
  places(root: string, op: RemotePlaceOp): Promise<RemotePlaceResult>;
  /** A Claude account a phone may start a session as (the ids `usage` lists). */
  accountKnown(id: string): boolean;
  /** The project's main window is open. */
  windowOpen(root: string): boolean;
  /** Opens or closes the project's main window. */
  openWindow(root: string): Promise<RemoteWindowResult>;
  closeWindow(root: string, sessions?: 'keep' | 'stop'): Promise<RemoteWindowResult>;
  rows(root: string, e: RemoteRowsEvent): void;
  /** A phone's push registration (null token: unregistered). */
  registerPush(deviceId: string, m: Extract<DeviceMessage, { t: 'push' }>): void;
  /** The phone unpaired itself: removed as Remove in Settings does, its channel ended (`bye revoked`). */
  unpaired(deviceId: string): void;
  scheduleState(): void;
  outMs: number;
  /** Voice mode, when this Atelier has it. */
  voice: RemoteVoice | null;
  /** Sends the voice view waiting its turn now. */
  voiceNow(): void;
  /** A paired device's name, as its phone gave it. */
  deviceName(id: string): string;
  /** Where phones' images are kept, and how long a reference names one (its default when absent). */
  imageDir: string;
  imageMs?: number;
  /**
   * What fills a Claude session's context (RemoteHubDeps.context); null while phones' analyses already run at the
   * most at once.
   */
  context(id: string, onProgress: (p: ContextProgress) => void): Promise<ContextResult> | null;
  /** A listed project whose window is open: its root, found without building the whole state. */
  openRootOf(projectId: string): string | null;
  /** A project's changes now (RemoteHubDeps.changes); null without an open window, 'reading' before git's first reads. */
  changes(root: string): ProjectChanges | 'reading' | null;
  /** How long a `changes` or `diff` waits for git's first reads of a window just opened. */
  changesReadyMs: number;
  /** One changed file's two sides (RemoteHubDeps.readChange). */
  readChange(row: ChangeRow, head: string | null): Promise<ChangeSides>;
}

/** What a phone's input to a terminal it hasn't opened is told. */
const NOT_OPEN = 'Open this terminal before typing into it.';
/** Why a session's context couldn't be analysed, in a phone's words. */
const CONTEXT_ERRORS: Record<ContextErrorKind, string> = {
  'no-session': 'Claude isn\'t running in this session now.',
  'not-found': 'Claude Code wasn\'t found on the computer.',
  account: 'This session runs on a Claude account Atelier doesn\'t know.',
  unsupported: 'This version of Claude Code doesn\'t report its context.',
  timeout: 'Claude Code didn\'t answer in time.',
  exit: 'The session couldn\'t be analyzed.'
};
/** What a phone asking for a project's changes is told when no window has the project open (never an empty list). */
const NO_WINDOW = 'Open this project\'s window on the computer to see its changes.';
/** What it is told when git hasn't read the project's repositories yet, after waiting for them (the phone asks again). */
const STILL_READING = 'Atelier is still reading this project\'s changes.';
/**
 * What it is told when git couldn't read a repository of the project (git missing, a repository it refuses, a status
 * that timed out) and the others have nothing changed: an empty list would read as nothing changed.
 */
const UNREAD = 'Git couldn\'t read this project\'s changes.';

/** One connected phone: the terminals it watches through TerminalHub, the conversations it follows, and what it is sent. */
class PhoneSession implements RemoteViewer {
  readonly key: number;
  readonly attached = new Set<string>();
  readonly conversations: PhoneConversations;
  /** The images this channel handed over, by their references. */
  private readonly images: PhoneImages;
  /**
   * Per terminal, while a paste reads its screen: the phone's input and pastes that came after it, typed in order once
   * it is typed.
   */
  private readonly behind = new Map<string, (() => Promise<void> | void)[]>();
  private disposed = false;
  /** Attach requests waiting for their terminal's screen, by terminal. */
  private readonly waiting = new Map<string, number[]>();
  /** This channel's diffs, read one after the other: a burst never reads many files or runs many diffs at once. */
  private diffs: Promise<void> = Promise.resolve();
  /** Output held back (coalescing, or a backlog at the relay link), by terminal, in arrival order. */
  private readonly held = new Map<string, string>();
  private heldSize = 0;
  private readonly sentAt = new Map<string, number>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private lastState = '';
  private lastUsage = '';
  private lastLook = '';
  /** Each listed project's layout as this phone last got it (JSON). */
  private readonly lastLayouts = new Map<string, string>();
  private lastSize: Size | null = null;
  /** This channel as voice mode's ears and mouth, once the phone started voice; a new one after the last was lost. */
  private voiceIO: PhoneVoiceIO | null = null;
  private readonly speechListeners = new Set<(e: SpeechEvent) => void>();
  private readonly closeListeners = new Set<() => void>();
  /** Voice mode's commands go to this phone only, and its speech events come from it only. */
  private readonly speechLink: PhoneSpeechLink = {
    send: (c) => { if (!this.disposed) this.send({ t: 'speech', c }); },
    on: (l) => { this.speechListeners.add(l); return () => { this.speechListeners.delete(l); }; },
    open: () => !this.disposed,
    onClose: (l) => { this.closeListeners.add(l); return () => { this.closeListeners.delete(l); }; }
  };

  constructor(readonly c: SecureChannel, readonly deviceId: string, private readonly host: SessionHost, private readonly terms: RemoteTerminals) {
    this.key = terms.addRemoteViewer(this);
    this.images = new PhoneImages({ dir: host.imageDir, ...(host.imageMs ? { ttlMs: host.imageMs } : {}) });
    this.conversations = new PhoneConversations({ send: (m) => this.send(m), host, terms, book: host.book, timing: host.conversationTiming, outbox: host.outbox, device: deviceId, images: this.images });
  }

  /** The phone watches terminal `id`, or its attach is on its way. */
  private watching(id: string): boolean { return this.attached.has(id) || this.waiting.has(id); }

  /** Types into terminal `id` now, or after the paste under way there and what came before it, in order. */
  private inOrder(id: string, step: () => Promise<void> | void): void {
    const q = this.behind.get(id);
    if (q) { q.push(step); return; }
    this.behind.set(id, [step]);
    this.next(id);
  }

  /** The next step waiting for terminal `id`: each that has to wait (a paste) runs the rest once it is over. */
  private next(id: string): void {
    const q = this.behind.get(id);
    while (q && q.length > 0 && !this.disposed) {
      const pending = q.shift()!();
      if (pending) {
        void pending.catch(() => this.host.log(`a phone's paste into terminal ${id} stopped`)).finally(() => this.next(id));
        return;
      }
    }
    this.behind.delete(id);
  }

  /**
   * An image's path into an attached terminal, as Atelier's own Paste of an image: bracketed when the program asked
   * for bracketed paste (read from the screen), typed as the phone's input is (it takes the terminal's size). The
   * reference is taken while the paste is on its way (a prompt naming it meanwhile is told it is busy): typed, it is
   * used up; refused, it is given back.
   */
  private async paste(m: Extract<DeviceMessage, { t: 'paste' }>): Promise<void> {
    if (!this.watching(m.id)) { this.error(m.rid, 'invalid', NOT_OPEN); return; }
    const taken = this.images.take([m.image], m.id);
    if (!taken) { this.error(m.rid, 'invalid', IMAGE_GONE); return; }
    if (!Array.isArray(taken)) { this.error(m.rid, taken.code, taken.message); return; }
    const refused = (code: ErrorCode, message: string) => { this.images.giveBack([m.image]); this.error(m.rid, code, message); };
    let view: ScreenView;
    try { view = await this.terms.screenView(m.id); } catch { refused('failed', 'The image could not be pasted.'); return; }
    if (this.disposed) return;
    if (!this.terms.remoteInput(this.key, m.id, imagePaste(taken[0]!.path, view.bracketedPaste))) { refused('invalid', NOT_OPEN); return; }
    this.images.use([m.image]);
    this.send({ t: 'ok', rid: m.rid });
  }

  /**
   * What fills a Claude session's context: its progress as `contextStep`, then `context` with the report, or the
   * reason it couldn't be analysed in the phone's words. Nothing goes to a phone that left meanwhile.
   */
  private async analyze(m: Extract<DeviceMessage, { t: 'context' }>): Promise<void> {
    if (!this.host.listed(m.id)) { this.error(m.rid, 'not-found', GONE); return; }
    if (!this.host.claude(m.id)) { this.error(m.rid, 'invalid', NOT_CLAUDE); return; }
    // A step goes only when it says something new (the copy reports its servers every few hundred ms).
    let last = '';
    const run = this.host.context(m.id, (p) => {
      const step: HostMessage = { t: 'contextStep', rid: m.rid, id: m.id, phase: p.phase, ...(p.connected !== undefined ? { connected: p.connected } : {}), ...(p.total !== undefined ? { total: p.total } : {}) };
      const key = JSON.stringify(step);
      if (this.disposed || key === last) return;
      last = key;
      this.send(step);
    });
    if (!run) { this.error(m.rid, 'busy', 'The computer is analyzing other sessions; try again in a moment.'); return; }
    let r: ContextResult;
    try {
      r = await run;
    } catch {
      r = { ok: false, kind: 'exit', message: 'threw' };
    }
    if (this.disposed) return;
    if (r.ok) this.send({ t: 'context', rid: m.rid, id: m.id, report: phoneContextReport(r.report) });
    else this.error(m.rid, r.kind === 'no-session' ? 'invalid' : 'failed', CONTEXT_ERRORS[r.kind]);
  }

  /**
   * The changes of a project with an open window, once git has read it (a window just opened: waited for, a while);
   * refused otherwise: not listed (not found), or listed with no window open, or one git doesn't show any more, or
   * still reading after the wait (busy: the phone asks again), the wait counted from `until` (when the request came,
   * for a diff that waited its turn behind others). Never an empty list that reads as nothing changed, nor anything to
   * a phone that left meanwhile.
   */
  private async changesOf(rid: number, project: string, until = Date.now() + this.host.changesReadyMs): Promise<ProjectChanges | null> {
    for (;;) {
      const root = this.host.openRootOf(project);
      const changes = root === null ? null : this.host.changes(root);
      if (changes === 'reading') {
        if (Date.now() >= until) { this.error(rid, 'busy', STILL_READING); return null; }
        await new Promise((done) => setTimeout(done, Math.min(CHANGES_READY_POLL_MS, Math.max(until - Date.now(), 1))));
        if (this.disposed) return null;
        continue;
      }
      if (changes) return changes;
      if (root === null && !this.host.rootOf(project)) this.error(rid, 'not-found', 'This project is not on this computer any more.');
      else this.error(rid, 'invalid', NO_WINDOW);
      return null;
    }
  }

  /**
   * A project's changed files, once git has read them: those of the repositories it could read when it couldn't read
   * them all, a failure when that leaves nothing to list (an empty list would read as nothing changed).
   */
  private async list(m: Extract<DeviceMessage, { t: 'changes' }>): Promise<void> {
    if (this.disposed) return;
    const changes = await this.changesOf(m.rid, m.project);
    if (!changes) return;
    const listed = phoneChangeList(m.project, changes.repos, changes.rows);
    if (listed.files.length === 0 && !listed.more && changes.repos.some((r) => r.error)) { this.error(m.rid, 'failed', UNREAD); return; }
    this.send({ t: 'changes', rid: m.rid, ...listed });
  }

  /**
   * One changed file's hunks, by its key: only a file among the project's changes now, so one committed or reverted
   * since the list was sent is no longer changed. HEAD's side read knowing HEAD's commit as the file's repository status
   * gives it. Nothing goes to a phone that left meanwhile.
   */
  private async diff(m: Extract<DeviceMessage, { t: 'diff' }>, until: number): Promise<void> {
    if (this.disposed) return;
    const changes = await this.changesOf(m.rid, m.project, until);
    if (!changes) return;
    const row = findChange(changes.rows, m.key);
    if (!row) { this.error(m.rid, 'not-found', 'That file is no longer changed.'); return; }
    const head = changes.repos.find((r) => r.root === row.repo)?.oid ?? null;
    let sides: ChangeSides;
    try {
      sides = await this.host.readChange(row, head);
    } catch {
      if (!this.disposed) this.error(m.rid, 'failed', 'The file could not be read.');
      return;
    }
    if (this.disposed) return;
    const body = sides.binary ? { hunks: [], binary: true as const } : sides.large ? { hunks: [], large: true as const } : phoneDiff(sides.original, sides.current);
    this.send({ t: 'diff', rid: m.rid, key: m.key, ...body });
  }

  send(msg: HostMessage): void {
    if (!this.c.send(msg)) return;
    if (this.heldSize + this.c.queuedBytes() > MAX_BACKLOG) this.c.close(CLOSE.overloaded);
  }

  sendState(json: string, st: RemoteState): void {
    if (json === this.lastState) return;
    this.lastState = json;
    this.send({ t: 'state', projects: st.projects, sessions: st.sessions, resumables: st.resumables, features: st.features });
  }

  /** Each listed project's layout, after the first state: the ones this phone hasn't got as they are now. */
  sendLayouts(st: RemoteState): void {
    if (!this.lastState) return;
    for (const p of st.projects) {
      const root = st.roots.get(p.id);
      const layout = root === undefined ? null : this.host.layoutOf(root);
      const key = JSON.stringify(layout);
      if (this.lastLayouts.get(p.id) === key) continue;
      this.lastLayouts.set(p.id, key);
      this.send({ t: 'layout', project: p.id, layout });
    }
  }

  /** The accounts' limits, after the first state; only when what the phone would show changed. */
  sendUsage(key: string, accounts: RemoteAccount[]): void {
    if (!this.lastState || key === this.lastUsage) return;
    this.lastUsage = key;
    this.send({ t: 'usage', accounts });
  }

  /** How Atelier looks, after the first state; only when it changed. */
  sendLook(key: string, look: RemoteLook): void {
    if (!this.lastState || key === this.lastLook) return;
    this.lastLook = key;
    this.send({ t: 'look', ...look });
  }

  private error(rid: number, code: 'not-found' | 'invalid' | 'busy' | 'failed', message: string): void {
    this.send({ t: 'error', rid, code, message });
  }

  /** What voice mode shows now. */
  sendVoice(view: RemoteVoiceView): void {
    if (this.lastState) this.send({ t: 'voice', view });
  }

  /**
   * Voice mode on a session, with this phone as its ears and mouth (`resume`: back after its connection dropped, for
   * the voice it had). Answered `ok`, or `invalid` with the reason (`unsupported`, `not-claude`, `setup`, `failed`,
   * `gone`).
   */
  private async voiceStart(m: Extract<DeviceMessage, { t: 'voiceStart' }>): Promise<void> {
    const voice = this.host.voice;
    if (!voice?.offered()) { this.error(m.rid, 'invalid', 'unsupported'); return; }
    if (!this.host.listed(m.id)) { this.error(m.rid, 'not-found', GONE); return; }
    if (!this.voiceIO?.running()) this.voiceIO = phoneVoiceIO(this.speechLink);
    const phone: PhoneEars = { io: this.voiceIO, device: { key: this.deviceId, name: this.host.deviceName(this.deviceId) } };
    let r: VoiceResumeResult;
    try {
      r = await (m.resume ? voice.resume(m.id, phone) : voice.start(m.id, phone));
    } catch (err) {
      this.host.log(`voice from a phone did not start: ${err instanceof Error ? err.message : String(err)}`);
      r = { ok: false, reason: 'failed' };
    }
    if (this.disposed) return;
    // The view says why a start failed: it goes first.
    this.host.voiceNow();
    if (r.ok) this.send({ t: 'ok', rid: m.rid });
    else this.error(m.rid, 'invalid', r.reason);
  }

  /** A voice control: only from the phone that has the voice. */
  private driveVoice(act: (voice: RemoteVoice) => void): void {
    const voice = this.host.voice;
    if (!voice || voice.heldBy() !== this.deviceId) { this.error(0, 'invalid', 'Voice mode is not on this device.'); return; }
    act(voice);
  }

  handle(m: DeviceMessage): void {
    switch (m.t) {
      case 'attach': {
        if (!this.host.listed(m.id)) { this.error(m.rid, 'not-found', 'This terminal is not on this computer any more.'); return; }
        this.lastSize = { cols: m.cols, rows: m.rows };
        this.waiting.set(m.id, [...(this.waiting.get(m.id) ?? []), m.rid]);
        // Fitted to a Claude session a window has open, the phone leaves it the window's size and takes it once it
        // types. A size Atelier doesn't know can't be kept: TerminalHub.remoteAttach gives the phone its own then.
        const keep = m.fit === true && this.host.claude(m.id) && this.terms.windowShows(m.id);
        this.terms.remoteAttach(this.key, m.id, m.cols, m.rows, !keep).catch(() => {
          const rids = this.waiting.get(m.id) ?? [];
          this.waiting.delete(m.id);
          for (const rid of rids) this.error(rid, 'failed', 'The terminal could not be opened.');
        });
        return;
      }
      case 'detach':
        this.waiting.delete(m.id);
        this.forget(m.id);
        this.terms.remoteDetach(this.key, m.id);
        this.host.statusChanged();
        return;
      case 'input':
        // After a paste still on its way into that terminal, in order.
        this.inOrder(m.id, () => { if (!this.terms.remoteInput(this.key, m.id, m.data)) this.error(0, 'invalid', NOT_OPEN); });
        return;
      case 'image': {
        // For a prompt to a Claude session, or a paste into a terminal the phone opened.
        if (!this.host.listed(m.id)) { this.error(m.rid, 'not-found', GONE); return; }
        if (!this.host.claude(m.id) && !this.watching(m.id)) { this.error(m.rid, 'invalid', NOT_OPEN); return; }
        const kept = this.images.keep(m.id, m.type, m.data);
        if ('code' in kept) this.error(m.rid, kept.code, kept.message);
        else this.send({ t: 'ok', rid: m.rid, image: kept.ref });
        return;
      }
      case 'paste':
        this.inOrder(m.id, () => this.paste(m));
        return;
      case 'context':
        void this.analyze(m);
        return;
      case 'changes':
        void this.list(m).catch((e: unknown) => this.host.log(`a phone's changes stopped: ${reasonOf(e)}`));
        return;
      case 'diff': {
        // After the ones before it, each looked up when its turn comes (the rows as they are then); a wait for git's
        // first reads counts from now, not from its turn, or queued diffs would wait one after the other.
        const until = Date.now() + this.host.changesReadyMs;
        this.diffs = this.diffs.then(() => this.diff(m, until)).catch((e: unknown) => this.host.log(`a phone's diff stopped: ${reasonOf(e)}`));
        return;
      }
      case 'resize':
        this.lastSize = { cols: m.cols, rows: m.rows };
        if (!this.terms.remoteResize(this.key, m.id, m.cols, m.rows)) this.error(0, 'invalid', 'Open this terminal before resizing it.');
        return;
      case 'create': {
        const root = this.host.rootOf(m.project);
        if (!root) { this.error(m.rid, 'not-found', 'This project is not on this computer any more.'); return; }
        if (m.account !== undefined && m.kind !== 'claude') { this.error(m.rid, 'invalid', 'Only a Claude session runs as an account.'); return; }
        if (m.account !== undefined && !this.host.accountKnown(m.account)) { this.error(m.rid, 'not-found', 'This Claude account is not on this computer any more.'); return; }
        const places = this.host.layoutOf(root)?.workspaces?.places ?? [];
        if (m.place !== undefined && !places.some((p) => p.id === m.place)) { this.error(m.rid, 'not-found', 'This workspace is not in the project any more.'); return; }
        const size = this.lastSize ?? DEFAULT_SIZE;
        this.terms.createRemoteSession({ project: root, kind: m.kind, cols: size.cols, rows: size.rows, ...(m.account !== undefined ? { account: m.account } : {}) }).then(
          (info) => {
            this.send({ t: 'created', rid: m.rid, id: info.id });
            // A place's move opens a closed window itself; otherwise it opens here, so the row is seen in a window.
            if (m.place !== undefined) this.joinPlace(root, info.id, m.place);
            else this.showWindow(root);
            this.host.scheduleState();
          },
          () => this.error(m.rid, 'failed', m.kind === 'claude' ? 'The session could not be started.' : 'The terminal could not be started.')
        );
        return;
      }
      case 'answer': {
        const t = this.host.terminal(m.id);
        if (!t) { this.error(m.rid, 'not-found', 'This session is not on this computer any more.'); return; }
        // Only the very request the phone saw, while it is still waiting for an answer (no key: not one to answer here).
        const still = () => { const now = this.host.terminal(m.id); return !!now && this.host.waitKey(now) === m.wait; };
        if (!still()) { this.error(m.rid, 'busy', 'The request changed'); return; }
        // One answer at a time per terminal, and once per wait (from any phone, by its row or in its dialog): kept under
        // the session's ask, which an option chosen in the dialog is kept under too. The row answers the whole wait.
        const to = { ask: this.host.asks.keyOf(t) ?? m.wait };
        // The request the phone's row named: the key of a wait is made of it, so it is the same while `still` holds.
        const target = waitTarget(t.session?.activity);
        // Read from the screen: the dialog must be there and be that request's. Allow chooses its own "Yes"; Deny is
        // Esc, whatever it lists. Checked again once the screen is read.
        void answering({ host: this.host, terms: this.terms }, m.id, to, async (type) => {
          let lines: string[];
          try { lines = await this.terms.permissionScreen(m.id); } catch { return { code: 'invalid', message: 'Open the session to answer' }; }
          if (!still()) return { code: 'busy', message: 'The request changed' };
          const k = m.choice === 'allow' ? allowKey(lines, target) : denyKey(lines, target);
          if (!k.ok) return { code: 'invalid', message: k.message };
          type(k.key);
          return null;
        }, { goesOn: m.choice === 'allow', by: 'phone' }).then((refused) => {
          if (refused) this.error(m.rid, refused.code, refused.message);
          else this.send({ t: 'ok', rid: m.rid });
        }).catch((e: unknown) => this.host.log(`conversations: a phone's answer in terminal ${m.id}: ${reasonOf(e)}`));
        return;
      }
      case 'rename':
      case 'close': {
        if (!this.host.terminal(m.id)) { this.error(m.rid, 'not-found', 'This session is not on this computer any more.'); return; }
        const done = m.t === 'rename' ? this.terms.renameRemote(m.id, m.name) : this.terms.closeRemote(m.id);
        done.then(
          () => { this.send({ t: 'ok', rid: m.rid }); this.host.scheduleState(); },
          () => this.error(m.rid, 'failed', m.t === 'rename' ? 'The name could not be changed.' : 'It could not be closed.')
        );
        return;
      }
      case 'dismiss': {
        if (this.host.resumableRoot(m.id) === null) { this.error(m.rid, 'not-found', 'This session is not offered to resume any more.'); return; }
        this.terms.dismissRemote(m.id).then(
          () => { this.send({ t: 'ok', rid: m.rid }); this.host.scheduleState(); },
          () => this.error(m.rid, 'failed', 'It could not be dismissed.')
        );
        return;
      }
      case 'push':
        this.host.registerPush(this.deviceId, m);
        this.send({ t: 'ok', rid: m.rid });
        return;
      case 'unpair':
        // The answer goes before the `bye` that removing the phone sends on this channel.
        this.send({ t: 'ok', rid: m.rid });
        this.host.unpaired(this.deviceId);
        return;
      case 'resume': {
        const root = this.host.resumableRoot(m.id);
        if (root === null) { this.error(m.rid, 'not-found', 'This session is not offered to resume any more.'); return; }
        const size = this.lastSize ?? DEFAULT_SIZE;
        // The project's window keeps the row alive while it resumes, then gives the new terminal its pin and place.
        this.host.rows(root, { kind: 'resuming', id: m.id });
        this.terms.resumeRemote(m.id, size.cols, size.rows).then(
          (info) => { this.host.rows(root, { kind: 'resumed', from: m.id, to: info.id }); this.send({ t: 'created', rid: m.rid, id: info.id }); this.showWindow(root); this.host.scheduleState(); },
          () => { this.host.rows(root, { kind: 'resumed', from: m.id, to: null }); this.error(m.rid, 'failed', 'The session could not be resumed.'); }
        );
        return;
      }
      case 'workspace':
      case 'activity':
      case 'renamePlace': {
        const root = this.host.rootOf(m.project);
        if (!root) { this.error(m.rid, 'not-found', 'This project is not on this computer any more.'); return; }
        const bad = m.name !== undefined ? placeNameProblem(m.name) : null;
        if (bad) { this.error(m.rid, 'invalid', bad); return; }
        const name = m.name !== undefined ? { name: m.name } : {};
        if (m.t === 'workspace') {
          // Only where they are on: a phone never turns workspaces on (a project never shown has them off).
          if (!this.host.features().workspacesEverywhere && !this.host.layoutOf(root)?.workspaces) { this.error(m.rid, 'invalid', WORKSPACES_OFF); return; }
          this.place(m.rid, root, { kind: 'workspace', ...name });
          return;
        }
        if (m.t === 'renamePlace') {
          if (this.placeOf(m.rid, root, m.place, 'workspace or activity')) this.place(m.rid, root, { kind: 'rename', place: m.place, name: m.name });
          return;
        }
        const ws = this.placeOf(m.rid, root, m.workspace, 'workspace');
        if (!ws) return;
        // Activities never hold activities.
        if (ws.parent !== undefined) { this.error(m.rid, 'invalid', 'An activity goes inside a workspace.'); return; }
        // Only while they are on: a phone never turns activities on.
        if (!this.host.features().activities) { this.error(m.rid, 'invalid', ACTIVITIES_OFF); return; }
        this.place(m.rid, root, { kind: 'activity', workspace: m.workspace, ...name });
        return;
      }
      case 'move': {
        // A row of a listed project, into a place of that same project.
        const root = this.host.rowRoot(m.id);
        if (!root) { this.error(m.rid, 'not-found', 'This session is not on this computer any more.'); return; }
        if (this.placeOf(m.rid, root, m.place, 'workspace or activity')) this.place(m.rid, root, { kind: 'move', id: m.id, place: m.place });
        return;
      }
      case 'closePlace': {
        const root = this.host.rootOf(m.project);
        if (!root) { this.error(m.rid, 'not-found', 'This project is not on this computer any more.'); return; }
        // As Close… without a choice does: what is in it moves; it stops only when the phone's user said so.
        if (this.placeOf(m.rid, root, m.place, 'workspace or activity')) this.place(m.rid, root, { kind: 'close', place: m.place, how: m.sessions ?? 'move' });
        return;
      }
      case 'openWindow':
      case 'closeWindow': {
        const root = this.host.rootOf(m.project);
        if (!root) { this.error(m.rid, 'not-found', 'This project is not on this computer any more.'); return; }
        const done = m.t === 'openWindow' ? this.host.openWindow(root) : this.host.closeWindow(root, m.sessions);
        done.then(
          (r) => {
            if (!r.ok) { this.error(m.rid, r.code, r.message); return; }
            this.send({ t: 'ok', rid: m.rid });
            this.host.scheduleState();
          },
          () => this.error(m.rid, 'failed', m.t === 'openWindow' ? 'The project\'s window could not be opened.' : 'The project\'s window could not be closed.')
        );
        return;
      }
      case 'follow':
      case 'unfollow':
      case 'say':
      case 'stop':
      case 'escape':
      case 'dialog':
      case 'choose':
        this.conversations.handle(m);
        return;
      case 'voiceStart':
        void this.voiceStart(m);
        return;
      // Voice mode ends only what is this phone's: one that hasn't the voice (it ended there, or moved) stops nothing.
      case 'voiceStop':
        this.host.voice?.endedBy(this.deviceId);
        return;
      case 'voiceMute': this.driveVoice((v) => v.mute(m.muted)); return;
      case 'voiceHold': this.driveVoice((v) => v.hold(m.on)); return;
      case 'voiceHush': this.driveVoice((v) => v.hush()); return;
      case 'voiceChoose': this.driveVoice((v) => v.choose(m.n, m.key)); return;
      case 'speech':
        for (const l of [...this.speechListeners]) l(m.e);
        return;
    }
  }

  /** A new row in a project whose window is closed: the window opens, as Atelier's own New Session is in one. */
  private showWindow(root: string): void {
    if (this.host.windowOpen(root)) return;
    this.host.openWindow(root).then(
      (r) => { if (!r.ok) this.host.log(`the window of a phone's new row did not open: ${r.message}`); },
      (err: unknown) => this.host.log(`the window of a phone's new row did not open: ${String(err)}`)
    );
  }

  /**
   * A new row into the place the phone named, by the project's window (workspaces live there; Atelier puts a new row
   * in the place in front): an open one moves it once the row shows up in it; a closed one is opened for it, as for any
   * change to the project's places, and moves it once ready. The phone's next layout shows it there.
   */
  private joinPlace(root: string, id: string, place: string): void {
    if (this.host.windowOpen(root)) { this.host.rows(root, { kind: 'join', id, place }); return; }
    this.host.places(root, { kind: 'move', id, place }).then(() => this.host.scheduleState(), () => {});
  }

  /** Place `id` of project `root`'s layout; refused (another project's: invalid; else not found) when it isn't one. */
  private placeOf(rid: number, root: string, id: string, what: string): RemotePlace | null {
    const p = this.host.placeIn(root, id);
    if (p === 'elsewhere') { this.error(rid, 'invalid', `This ${what} is in another project.`); return null; }
    if (!p) { this.error(rid, 'not-found', `This ${what} is not in the project any more.`); return null; }
    return p;
  }

  /** A change applied by the project's window: `created` with a new place's id, `ok`, or the window's reason. */
  private place(rid: number, root: string, op: RemotePlaceOp): void {
    this.host.places(root, op).then(
      (r) => {
        if (!r.ok) { this.error(rid, r.code, r.message); return; }
        this.send(r.place !== undefined ? { t: 'created', rid, id: r.place } : { t: 'ok', rid });
        this.host.scheduleState();
      },
      () => this.error(rid, 'failed', 'The project\'s window could not be reached.')
    );
  }

  // ── RemoteViewer: what TerminalHub sends this phone ──

  snapshot(id: string, data: string, size: Size | null): void {
    this.attached.add(id);
    // The screen covers what was held back for this terminal.
    this.drop(id);
    const s = size ?? this.lastSize ?? DEFAULT_SIZE;
    this.send({ t: 'snapshot', id, cols: s.cols, rows: s.rows, data: fitScreen(data) });
    for (const rid of this.waiting.get(id) ?? []) this.send({ t: 'ok', rid });
    this.waiting.delete(id);
    this.host.statusChanged();
  }

  data(id: string, data: string): void {
    if (!this.attached.has(id)) return;
    const now = Date.now();
    const before = this.held.get(id);
    if (before === undefined && now - (this.sentAt.get(id) ?? 0) >= this.host.outMs && this.c.queuedBytes() === 0) {
      this.sendOut(id, data, now);
      return;
    }
    this.held.set(id, (before ?? '') + data);
    this.heldSize += data.length;
    if (this.heldSize + this.c.queuedBytes() > MAX_BACKLOG) { this.c.close(CLOSE.overloaded); return; }
    this.armFlush();
  }

  size(id: string, cols: number, rows: number): void {
    if (!this.attached.has(id)) return;
    this.flushOne(id);
    this.send({ t: 'size', id, cols, rows });
  }

  exit(id: string): void {
    const rids = this.waiting.get(id) ?? [];
    this.waiting.delete(id);
    for (const rid of rids) this.error(rid, 'not-found', 'The terminal ended.');
    if (!this.attached.has(id)) return;
    this.flushOne(id);
    this.attached.delete(id);
    this.send({ t: 'exit', id });
    this.host.statusChanged();
  }

  /** The relay link took everything queued for this phone: what was held back can go. */
  drained(): void { this.flushDue(); }

  dispose(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.held.clear();
    this.disposed = true;
    this.behind.clear();
    this.images.clear();
    this.conversations.dispose();
    this.terms.removeRemoteViewer(this.key);
    // Voice mode hears that this phone's ears and mouth are gone.
    const closers = [...this.closeListeners];
    this.closeListeners.clear();
    this.speechListeners.clear();
    for (const l of closers) l();
  }

  private sendOut(id: string, data: string, now: number): void {
    this.sentAt.set(id, now);
    for (const part of chunks(data, OUT_CHUNK)) this.send({ t: 'out', id, data: part });
  }

  private flushOne(id: string): void {
    const d = this.held.get(id);
    if (d === undefined) return;
    this.held.delete(id);
    this.heldSize -= d.length;
    this.sendOut(id, d, Date.now());
  }

  private drop(id: string): void {
    const d = this.held.get(id);
    if (d === undefined) return;
    this.held.delete(id);
    this.heldSize -= d.length;
  }

  private forget(id: string): void {
    this.drop(id);
    this.attached.delete(id);
    this.sentAt.delete(id);
  }

  /** Each terminal whose time came gets its held output in one message; the rest wait for theirs. */
  private flushDue(): void {
    if (this.c.queuedBytes() > 0) return;
    const now = Date.now();
    for (const id of [...this.held.keys()]) if (now - (this.sentAt.get(id) ?? 0) >= this.host.outMs) this.flushOne(id);
    if (this.held.size > 0) this.armFlush();
  }

  private armFlush(): void {
    if (this.flushTimer || this.held.size === 0) return;
    const now = Date.now();
    let due = Infinity;
    for (const id of this.held.keys()) due = Math.min(due, (this.sentAt.get(id) ?? 0) + this.host.outMs);
    this.flushTimer = setTimeout(() => { this.flushTimer = null; this.flushDue(); }, Math.max(1, due - now));
    this.flushTimer.unref?.();
  }
}

export class RemoteHub {
  private readonly identities: IdentityStore;
  readonly devices: DeviceStore;
  private readonly layouts: LayoutStore;
  /** Every wait a row may answer, followed across terminal lists so a key lasts the whole wait. */
  private readonly waits = new WaitBook();
  /** Every wait of every kind (a row's `ask`), followed the same way. */
  private readonly asks = new WaitBook(anyWait);
  /** The conversations phones follow: each session's transcript read once, whoever follows it. */
  private readonly book: ConversationBook;
  private readonly outbox: PromptOutbox;
  /** What types into sessions (answers, prompts, interrupts), for the phones and the voice. */
  private readonly sessionControl: SessionControl;
  private readonly pushes: PushStore;
  private readonly decider: PushDecider;
  /** Pushes the relay hasn't answered yet: their id → the token they went to (a dead one is forgotten). */
  private readonly pushing = new Map<string, { token: string; at: number }>();
  private identity: RemoteIdentity | null = null;
  private link: RelayLink | null = null;
  private linkFor = '';
  private relay: { state: RemoteRelayState; message?: string } = { state: 'offline' };
  private readonly channels = new Map<number, SecureChannel>();
  private readonly sessions = new Map<number, PhoneSession>();
  /** Channels admitted, by channel, with their device's id, until opened. */
  private readonly admitted = new Map<number, string>();
  private pairing: Pairing | null = null;
  /** The pages (webContents ids) that started the pairing in progress. */
  private readonly pairingPages = new Set<number>();
  /** The pairing channel waiting for the user's answer, and the pairing it asked. */
  private asking: { c: SecureChannel; pairing: Pairing } | null = null;
  private stateTimer: ReturnType<typeof setTimeout> | null = null;
  private stateAt = 0;
  private usageTimer: ReturnType<typeof setTimeout> | null = null;
  private usageAt = 0;
  private readonly usageMs: number;
  private statusKey = '';
  /** Whether encryption is available, asked only once remote access is on or Settings asks (it may touch the Keychain). */
  private availableKnown: boolean | null = null;
  private readonly offShown: () => void;
  private readonly stateMs: number;
  private readonly host: SessionHost;
  /** Phones' context analyses running now: the requests waiting on each terminal's. */
  private readonly analyses = new Map<string, number>();
  /** The voice view waiting to go to the phones, when it went last, and the timer that sends it. */
  private voiceOut: RemoteVoiceView | null = null;
  private voiceAt = 0;
  private voiceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly d: RemoteHubDeps) {
    this.identities = new IdentityStore(d.secrets);
    this.devices = new DeviceStore(d.home);
    this.layouts = new LayoutStore(d.home);
    this.pushes = new PushStore(d.secrets);
    this.decider = new PushDecider({
      settings: () => this.d.settings(), away: () => this.d.away?.() ?? false,
      // The same keys the state's rows carry: the phone answers a notice's request as it answers a row's.
      waitKey: (t) => this.waits.keyOf(t)
    });
    this.stateMs = d.timing?.stateMs ?? STATE_MS;
    this.usageMs = d.timing?.usageMs ?? USAGE_MS;
    const c = d.conversation ?? {};
    this.book = new ConversationBook({
      transcriptOf: c.transcriptOf ?? ((t) => this.transcriptOf(t)),
      home: c.home === undefined ? homedir() : c.home,
      watch: c.watch,
      timing: { pollMs: c.timing?.pollMs, lingerMs: c.timing?.lingerMs },
      log: c.log ?? ((message) => this.d.log?.(message))
    });
    this.offShown = d.terminals.onShown(() => {
      // The whole list, every time: the book stops reading a session that isn't in it.
      const list = this.d.terminals.allTerminals();
      this.waits.update(list);
      this.asks.update(list);
      this.book.terminals(list);
      this.outbox.terminalsChanged(list);
      for (const s of this.sessions.values()) s.conversations.terminalsChanged(list);
      this.scheduleState();
    });
    const conversing: ConversationHost = {
      listed: (id) => this.d.terminals.allTerminals().some((t) => t.id === id),
      claude: (id) => {
        const t = this.d.terminals.allTerminals().find((x) => x.id === id);
        return !!t && (t.session !== null || this.d.terminals.startingIds().has(id));
      },
      asks: this.asks,
      terminal: (id) => this.d.terminals.allTerminals().find((t) => t.id === id),
      answers: new AnswerBook(),
      log: (message) => this.d.log?.(message),
      statusChanged: () => this.statusChanged()
    };
    const conversationTiming: ConversationTiming = {
      chatMs: c.timing?.chatMs ?? CHAT_TIMING.chatMs, keyMs: c.timing?.keyMs ?? CHAT_TIMING.keyMs,
      enterMs: c.timing?.enterMs ?? CHAT_TIMING.enterMs, enterCapMs: c.timing?.enterCapMs ?? CHAT_TIMING.enterCapMs,
      imageCapMs: c.timing?.imageCapMs ?? CHAT_TIMING.imageCapMs, typingCapMs: c.timing?.typingCapMs ?? CHAT_TIMING.typingCapMs,
      ...(c.timing?.now ? { now: c.timing.now } : {})
    };
    this.sessionControl = new SessionControl({
      host: conversing, terms: d.terminals, timing: conversationTiming, book: this.book,
      outbox: {
        retryMs: c.timing?.retryMs ?? OUTBOX_TIMING.retryMs, slowMs: c.timing?.slowMs ?? OUTBOX_TIMING.slowMs,
        staleMs: c.timing?.staleMs ?? OUTBOX_TIMING.staleMs
      },
      // A prompt goes only for a phone still paired, with iPhone access on.
      allowed: (sender) => sender.kind === 'voice' || (this.d.settings().remoteAccess && this.devices.byId(sender.device) !== null),
      changed: () => this.scheduleState()
    });
    this.outbox = this.sessionControl.outbox;
    this.host = {
      ...conversing,
      book: this.book,
      conversationTiming,
      outbox: this.outbox,
      rootOf: (pid) => this.computeState().roots.get(pid) ?? null,
      layoutOf: (root) => this.liveLayoutOf(root),
      features: () => this.features(),
      waitKey: (t) => this.waits.keyOf(t),
      resumableRoot: (id) => {
        const st = this.computeState();
        const r = st.resumables.find((x) => x.id === id);
        return r ? st.roots.get(r.project) ?? null : null;
      },
      rowRoot: (id) => {
        const st = this.computeState();
        const row = st.sessions.find((x) => x.id === id) ?? st.resumables.find((x) => x.id === id);
        return row ? st.roots.get(row.project) ?? null : null;
      },
      placeIn: (root, id) => {
        const here = this.liveLayoutOf(root)?.workspaces?.places.find((p) => p.id === id);
        if (here) return here;
        return this.layouts.holders(id).some((r) => r !== root) ? 'elsewhere' : null;
      },
      places: (root, op) => this.d.places?.(root, op) ?? Promise.resolve({ ok: false, code: 'failed', message: 'The project\'s window could not be reached.' }),
      accountKnown: (id) => accountsFor(this.d.settings().claudeAccounts, this.d.defaultDir()).list.some((a) => a.id === id),
      windowOpen: (root) => this.d.projects().open.includes(root),
      openWindow: (root) => this.d.windows?.open(root) ?? Promise.resolve({ ok: false, code: 'failed', message: 'The project\'s window could not be opened.' }),
      closeWindow: (root, sessions) => this.d.windows?.close(root, sessions) ?? Promise.resolve({ ok: false, code: 'failed', message: 'The project\'s window could not be closed.' }),
      rows: (root, e) => this.d.rows?.(root, e),
      registerPush: (deviceId, m) => {
        if (m.token === null || !m.env || !m.key) this.pushes.forgetDevice(deviceId);
        else this.pushes.set(deviceId, { token: m.token.toLowerCase(), env: m.env, key: Buffer.from(m.key, 'base64url') });
      },
      unpaired: (deviceId) => { this.removeDevice(deviceId); },
      scheduleState: () => this.scheduleState(),
      voice: d.voice ?? null,
      voiceNow: () => this.voiceNow(),
      deviceName: (id) => this.devices.byId(id)?.name ?? 'iPhone',
      outMs: d.timing?.outMs ?? OUT_MS,
      imageDir: d.imageDir,
      ...(d.timing?.imageMs ? { imageMs: d.timing.imageMs } : {}),
      context: (id, onProgress) => {
        // Each analysis is a private copy of a session with its MCP servers: phones run a few at once, never more. A
        // terminal already being analysed takes no other turn: Context Usage joins its run, one copy per terminal.
        if (!this.analyses.has(id) && this.analyses.size >= MAX_ANALYSES) return null;
        this.analyses.set(id, (this.analyses.get(id) ?? 0) + 1);
        const run = this.d.context?.(id, onProgress) ?? Promise.resolve<ContextResult>({ ok: false, kind: 'exit', message: 'unavailable' });
        return run.finally(() => {
          const left = (this.analyses.get(id) ?? 1) - 1;
          if (left > 0) this.analyses.set(id, left);
          else this.analyses.delete(id);
        });
      },
      openRootOf: (pid) => this.d.projects().open.find((root) => projectIdOf(root) === pid) ?? null,
      changes: (root) => this.d.changes?.(root) ?? null,
      changesReadyMs: d.timing?.changesReadyMs ?? CHANGES_READY_MS,
      readChange: (row, head) => this.d.readChange?.(row, head) ?? Promise.reject(new Error('unavailable'))
    };
  }

  /** Atelier started: images phones sent more than a day ago go (nothing else may save there for a while), then the rest. */
  start(): void {
    pruneClipboardImages(this.d.imageDir);
    this.apply();
  }

  /** Settings changed: remote access, the relay, the project colors, the accounts, the ports shown, the look. */
  settingsChanged(): void {
    this.apply();
    this.scheduleState();
    this.scheduleUsage();
    // Rare enough (a choice in Settings) to go at once; a phone gets it only when what it shows changed.
    if (this.sessions.size > 0) {
      const l = this.computeLook();
      for (const s of this.sessions.values()) s.sendLook(l.key, l.look);
    }
  }

  /** Something a row shows that TerminalHub doesn't know changed: a port, a pull request. */
  stateChanged(): void { this.scheduleState(); }

  /**
   * Voice mode's view changed: it goes to every phone (where the voice is, and what it hears and says), at most every
   * `VOICE_VIEW_MS`, the latest of them. A notice is shown once, in one view: one coalesced away rides on the next.
   */
  voiceView(v: VoiceView): void {
    const next = remoteVoiceView(v);
    if (this.voiceOut?.error && !next.error) next.error = this.voiceOut.error;
    this.voiceOut = next;
    if (this.voiceTimer) return;
    this.voiceTimer = setTimeout(() => this.voiceNow(), Math.max(0, this.voiceAt + VOICE_VIEW_MS - Date.now()));
  }

  /** The voice view waiting its turn goes now: an answer about to go must not overtake the view it explains. */
  private voiceNow(): void {
    if (this.voiceTimer) { clearTimeout(this.voiceTimer); this.voiceTimer = null; }
    const out = this.voiceOut;
    this.voiceOut = null;
    if (!out) return;
    this.voiceAt = Date.now();
    for (const s of this.sessions.values()) s.sendVoice(out);
  }

  /**
   * A project's changed files, or who changed them, may differ now (a git status, the attributions sent again): the
   * counts the state carries go again when they did.
   */
  changesChanged(): void { this.scheduleState(); }

  /** The status line reported the accounts' limits again. */
  usageChanged(): void { this.scheduleUsage(); }

  /**
   * A project's main window shows its sidebar arranged this way now: kept (and saved) while iPhone access is on, and
   * sent to the phones when it changed.
   */
  layoutChanged(root: string, layout: RemoteLayout): void {
    if (!this.d.settings().remoteAccess) return;
    if (this.layouts.set(root, layout)) this.scheduleState();
  }

  /** A project's layout as its window last sent it (null: never shown with iPhone access on). */
  layoutOf(root: string): RemoteLayout | null { return this.layouts.get(root); }

  // ── Push notifications ──

  /**
   * Sessions just started waiting, finished or stopped with an error (Atelier's own trackers): the notices they are
   * worth go to every phone that registered for them and is still paired, each sealed with that phone's key.
   */
  attention(news: AttentionNews): void {
    const link = this.link;
    if (!link || link.state !== 'online') return;
    const paired = new Set(this.devices.list().map((d) => d.id));
    const devices = this.pushes.list().filter((p) => paired.has(p.device));
    if (devices.length === 0) return;
    const now = Date.now();
    for (const [id, p] of this.pushing) if (now - p.at > PUSH_ANSWER_MS) this.pushing.delete(id);
    for (const n of this.decider.decide(news)) {
      const plain = noticeJson(n);
      for (const dev of devices) {
        const id = randomBytes(16).toString('base64url');
        if (!link.push({ id, to: dev.token, env: dev.env, k: pushKeyId(dev.key), p: sealPush(dev.key, plain), c: collapseKeyOf(n.id) })) return;
        this.pushing.set(id, { token: dev.token, at: now });
      }
    }
  }

  /** The relay's answer to a push: a token Apple says is dead is forgotten (the phone registers again when it can). */
  private pushed(id: string, status: number, reason?: string): void {
    const p = this.pushing.get(id);
    this.pushing.delete(id);
    if (!p) return;
    if (status === 410 || reason === 'BadDeviceToken' || reason === 'Unregistered') this.pushes.forgetToken(p.token);
    else if (status !== 200) this.d.log?.(`push: the relay answered ${status}${reason ? ` ${reason}` : ''}`);
  }

  /** A project window opened or closed, or the recent projects changed. */
  projectsChanged(): void { this.scheduleState(); }

  private available(): boolean {
    this.availableKnown ??= this.identities.available();
    return this.availableKnown;
  }

  private apply(): void {
    if (!this.d.settings().remoteAccess) {
      // No phone can come back for a voice it holds: it ends now rather than waiting for one.
      const held = this.d.voice?.heldBy();
      if (held) this.d.voice?.endedBy(held);
      this.outbox.clear('phone');
      this.shutDown('disabled');
      return;
    }
    this.availableKnown = null;
    if (!this.available()) {
      this.shutDown('disabled');
      this.setRelay('error', 'This computer can\'t keep the keys for iPhone access encrypted.');
      return;
    }
    if (!this.identity) {
      try { this.identity = this.identities.ensure(); } catch {
        this.shutDown('disabled');
        this.setRelay('error', 'Atelier can\'t read its keys for iPhone access. Reset iPhone access to start again.');
        return;
      }
    }
    const base = relayBase(this.d.relayUrl());
    const want = `${base} ${this.identity.roomId}`;
    if (this.link && this.linkFor === want) return;
    // Another relay (or identity): the phones on this one are dropped with it.
    if (this.link) this.shutDown('disabled', { keepState: true });
    if (!base) { this.setRelay('error', 'The relay address is not one Atelier can use.'); return; }
    const id = this.identity;
    const link: RelayLink = new RelayLink({
      base, roomId: id.roomId, secret: id.roomSecret,
      onState: (state, message) => { if (this.link === link) this.setRelay(state, message); },
      onOpen: (ch, kind, lookup) => { if (this.link === link) this.openChannel(link, id, ch, kind, lookup); },
      onClosed: (ch) => { if (this.link === link) this.channels.get(ch)?.relayClosed(); },
      onData: (ch, payload) => { if (this.link === link) this.channels.get(ch)?.receive(payload); },
      onDrain: (ch) => { if (this.link === link) this.sessions.get(ch)?.drained(); },
      onPushed: (pushId, status, reason) => this.pushed(pushId, status, reason),
      ...this.d.link
    });
    this.link = link;
    this.linkFor = want;
    link.start();
  }

  /**
   * Every channel ends (open ones with `bye`, a phone waiting for Allow with `denied`), pairing stops, and the relay
   * connection closes once what was queued has left (at most `flushMs`).
   */
  private shutDown(reason: ByeReason, o: { keepState?: boolean; flushMs?: number } = {}): Promise<void> {
    // Pairing first: a phone waiting for Allow is answered "disabled", not taken for one that left.
    if (this.pairing) this.stopPairing();
    for (const c of [...this.channels.values()]) {
      if (c.state === 'open') c.bye(reason);
      else if (c.state === 'admitting') c.deny('disabled');
      else c.close(CLOSE.normal);
    }
    const link = this.link;
    this.link = null;
    this.linkFor = '';
    if (!o.keepState) this.setRelay('offline');
    return link ? link.stop(o.flushMs ?? 300) : Promise.resolve();
  }

  /** A phone is connected now. */
  hasPhones(): boolean { return this.sessions.size > 0; }

  /**
   * Where a session's transcript is now, as Claude Code keeps it: under its own account's config dir (the default
   * account's projects folder for the default one), by the folder it started in.
   */
  private transcriptOf(t: TerminalInfo): string | null {
    const s = t.session;
    if (!s) return null;
    const cwd = s.cwd ?? t.cwd;
    return sessionTranscript({ sessionId: s.sessionId, cwd, configDir: this.d.terminals.accountDirOf(t.projectRoot, t.id) ?? null }, [t.projectRoot, cwd]);
  }

  /** The app quits: every phone is told, then the connection closes. */
  async dispose(): Promise<void> {
    this.offShown();
    if (this.stateTimer) { clearTimeout(this.stateTimer); this.stateTimer = null; }
    if (this.usageTimer) { clearTimeout(this.usageTimer); this.usageTimer = null; }
    if (this.startingTimer) { clearTimeout(this.startingTimer); this.startingTimer = null; }
    if (this.voiceTimer) { clearTimeout(this.voiceTimer); this.voiceTimer = null; }
    // First: no prompt pasted while quitting, its Enter lost with the app.
    this.outbox.dispose();
    await this.shutDown('quitting', { flushMs: 500 });
    this.book.dispose();
  }

  // ── Channels ──

  private openChannel(link: RelayLink, id: RemoteIdentity, ch: number, kind: ChannelKind, lookup?: string): void {
    this.channels.get(ch)?.relayClosed();
    // Each handshake costs keys and a timer for up to 30 s, and the relay decides how many channels open: past the
    // cap, new ones are closed at once (a phone told so reconnects). The relay's own limit per room is far below it.
    let pending = 0;
    for (const c of this.channels.values()) if (c.state !== 'open' && c.state !== 'closed') pending++;
    if (pending >= MAX_HANDSHAKES) { link.closeChannel(ch, CLOSE.overloaded, { drop: true }); return; }
    const c = new SecureChannel(ch, kind, {
      link, host: id.host, roomId: id.roomId,
      pairCodes: () => this.pairing?.codes() ?? [],
      pairFailed: () => this.pairing?.failed(),
      admit: (x) => this.admit(x),
      opened: (x) => this.opened(x),
      message: (x, m) => this.sessions.get(x.ch)?.handle(m),
      closed: (x) => this.channelClosed(x)
    }, lookup);
    this.channels.set(ch, c);
  }

  private async admit(c: SecureChannel): Promise<Admission> {
    const key = c.deviceKey!;
    const hello = c.hello!;
    if (c.kind === 'device') {
      const known = this.devices.byKey(key);
      if (!known) return { ok: false, reason: 'unknown-device', code: CLOSE.unknownDevice };
      this.admitted.set(c.ch, known.id);
      return { ok: true };
    }
    const pairing = this.pairing;
    if (!pairing) return { ok: false, reason: 'expired', code: CLOSE.normal };
    // One phone at a time waits for the user's answer (the code is single use): another one is expired, and never
    // takes the place of the one waiting, whose leaving must still take the question down.
    if (this.asking) return { ok: false, reason: 'expired', code: CLOSE.normal };
    const asking = { c, pairing };
    this.asking = asking;
    const decision = await pairing.ask({ name: hello.name, model: hello.model });
    if (this.asking === asking) this.asking = null;
    if (decision !== 'allow') return { ok: false, reason: decision, code: CLOSE.normal };
    if (c.state !== 'admitting') { pairing.lost(); return { ok: false, reason: 'expired', code: CLOSE.normal }; }
    const { device, evicted } = this.devices.add({ name: hello.name, model: hello.model, key });
    // Full: the phone that made room goes as Remove takes it (its connection ends, its notices stop).
    for (const d of evicted) this.letGo(d.id);
    pairing.finish();
    if (this.pairing === pairing) { this.pairing = null; this.pairingPages.clear(); }
    this.admitted.set(c.ch, device.id);
    this.d.emitPairing({ kind: 'paired', device: this.info(device, new Map([[device.id, new Set()]])) });
    return { ok: true };
  }

  private opened(c: SecureChannel): void {
    const deviceId = this.admitted.get(c.ch);
    this.admitted.delete(c.ch);
    if (!deviceId || !this.identity) { c.close(CLOSE.normal); return; }
    const s = new PhoneSession(c, deviceId, this.host, this.d.terminals);
    this.sessions.set(c.ch, s);
    // Who this computer is, only now that the phone is let in (message 2 names nothing).
    s.send({ t: 'welcome', host: { name: this.d.host.name, platform: this.d.host.platform, app: this.d.host.app }, ...(c.kind === 'pair' ? { room: this.identity.roomId } : {}) });
    const st = this.computeState();
    s.sendState(stateKey(st), st);
    s.sendLayouts(st);
    const u = this.computeUsage();
    s.sendUsage(u.key, u.accounts);
    const l = this.computeLook();
    s.sendLook(l.key, l.look);
    // A voice on now: the phone shows where it is (its notices were shown when they came).
    const v = this.d.voice?.view();
    if (v && v.phase !== 'off') s.sendVoice({ ...remoteVoiceView(v), error: null });
    this.devices.seen(deviceId);
    this.statusChanged();
  }

  private channelClosed(c: SecureChannel): void {
    if (this.channels.get(c.ch) === c) this.channels.delete(c.ch);
    this.admitted.delete(c.ch);
    if (this.asking?.c === c) { const { pairing } = this.asking; this.asking = null; pairing.cancel(); }
    const s = this.sessions.get(c.ch);
    if (s?.c === c) {
      this.sessions.delete(c.ch);
      s.dispose();
      this.devices.seen(s.deviceId);
    }
    this.statusChanged();
  }

  // ── State ──

  /** Settings' switches for what a phone may use: turned on and off only here. */
  private features(): RemoteFeatures {
    const s = this.d.settings();
    return { workspacesEverywhere: s.workspacesEverywhere, activities: s.wsActivities, voice: this.d.voice?.offered() ?? false };
  }

  /** A project's layout with its activities as Settings has them now (null: never shown with iPhone access on). */
  private liveLayoutOf(root: string): RemoteLayout | null {
    return liveLayout(this.layouts.get(root), this.features().activities);
  }

  private computeState(): RemoteState {
    const s = this.d.settings();
    const p = this.d.projects();
    const terminals = this.d.terminals.allTerminals();
    const starting = this.d.terminals.startingIds();
    this.armStarting(starting);
    // Each project's ports and pull requests, asked once per state.
    const ports = new Map<string, PortsMap>();
    const prs = new Map<string, Record<string, PrEntry>>();
    const rootOf = new Map(terminals.map((t) => [t.id, t.projectRoot]));
    const of = <T>(cache: Map<string, T>, get: ((root: string) => T) | undefined, id: string): T | undefined => {
      const root = rootOf.get(id);
      if (!get || root === undefined) return undefined;
      if (!cache.has(root)) cache.set(root, get(root));
      return cache.get(root);
    };
    return remoteState({
      terminals, open: p.open, recent: p.recent, colors: s, now: Date.now(), starting,
      resumables: this.d.terminals.allResumables(), accounts: s.claudeAccounts, defaultDir: this.d.defaultDir(),
      features: this.features(),
      waits: this.waits,
      asks: this.asks,
      ports: (id) => of(ports, this.d.ports, id)?.[id],
      pr: (id) => of(prs, this.d.prs, id)?.[id],
      queued: (id) => this.outbox.waiting(id),
      // No counts while git is still reading a window just opened: absent, never zero.
      ...(this.d.changes ? { changes: (root: string) => { const c = this.d.changes!(root); return c === 'reading' ? null : c; } } : {}),
      ...(this.d.realOf ? { realOf: this.d.realOf } : {}),
      ...(this.d.profileOf ? { profileOf: this.d.profileOf } : {}),
      ...(this.d.trees ? { trees: this.d.trees } : {})
    });
  }

  private scheduleState(): void {
    if (this.sessions.size === 0 || this.stateTimer) return;
    const wait = Math.max(0, this.stateAt + this.stateMs - Date.now());
    this.stateTimer = setTimeout(() => {
      this.stateTimer = null;
      this.stateAt = Date.now();
      const st = this.computeState();
      const json = stateKey(st);
      for (const s of this.sessions.values()) { s.sendState(json, st); s.sendLayouts(st); }
    }, wait);
    this.stateTimer.unref?.();
  }

  /** A session still starting reads as one for 30 s at most: the state goes again when that runs out. */
  private startingTimer: ReturnType<typeof setTimeout> | null = null;
  private startingKey = '';
  private armStarting(ids: ReadonlySet<string>): void {
    const key = [...ids].sort().join(',');
    if (key === this.startingKey) return;
    this.startingKey = key;
    if (this.startingTimer) { clearTimeout(this.startingTimer); this.startingTimer = null; }
    if (ids.size === 0) return;
    this.startingTimer = setTimeout(() => { this.startingTimer = null; this.startingKey = ''; this.scheduleState(); }, STARTING_RECHECK_MS);
    this.startingTimer.unref?.();
  }

  private computeUsage(): { key: string; accounts: RemoteAccount[] } {
    const accounts = remoteUsage({ usage: this.d.terminals.usageList(), accounts: this.d.settings().claudeAccounts, defaultDir: this.d.defaultDir(), now: Date.now() });
    // updatedAt alone moving changes nothing a phone shows.
    return { key: JSON.stringify(accounts.map(({ updatedAt: _u, ...rest }) => rest)), accounts };
  }

  /** The themes are resolved once (look.ts): what is left is a few settings. */
  private computeLook(): { key: string; look: RemoteLook } {
    const look = remoteLook(this.d.settings(), THEME_BLOCKS);
    return { key: lookKey(look), look };
  }

  private scheduleUsage(): void {
    if (this.sessions.size === 0 || this.usageTimer) return;
    const wait = Math.max(0, this.usageAt + this.usageMs - Date.now());
    this.usageTimer = setTimeout(() => {
      this.usageTimer = null;
      this.usageAt = Date.now();
      const u = this.computeUsage();
      for (const s of this.sessions.values()) s.sendUsage(u.key, u.accounts);
    }, wait);
    this.usageTimer.unref?.();
  }

  // ── What the windows get ──

  private setRelay(state: RemoteRelayState, message?: string): void {
    if (state === 'error' && message && message !== this.relay.message) this.d.log?.(`relay: ${message}`);
    this.relay = message ? { state, message } : { state };
    this.statusChanged();
  }

  private info(d: PairedDevice, live: Map<string, Set<string>>): RemoteDeviceInfo {
    const attached = live.get(d.id);
    return { id: d.id, name: d.name, model: d.model, pairedAt: d.pairedAt, lastSeenAt: d.lastSeenAt, connected: attached !== undefined, attached: [...(attached ?? [])] };
  }

  status(): RemoteStatus {
    const live = new Map<string, Set<string>>();
    for (const s of this.sessions.values()) {
      const set = live.get(s.deviceId) ?? new Set<string>();
      for (const id of s.attached) set.add(id);
      for (const id of s.conversations.followed) set.add(id);
      live.set(s.deviceId, set);
    }
    return {
      enabled: this.d.settings().remoteAccess,
      available: this.available(),
      relay: { ...this.relay },
      devices: this.devices.list().map((d) => this.info(d, live)),
      sized: this.d.terminals.remoteSized()
    };
  }

  /** Something the status shows may have changed: the windows get it when it did. */
  statusChanged(): void {
    // Off and never asked about: nothing to tell, and the Keychain stays untouched.
    if (this.availableKnown === null && !this.d.settings().remoteAccess) return;
    const st = this.status();
    const key = JSON.stringify(st);
    if (key === this.statusKey) return;
    this.statusKey = key;
    this.d.emitStatus(st);
  }

  // ── Pairing and devices (the windows' requests) ──

  /**
   * The pairing sheet opened (in `page`, a window's webContents id): the code, a fresh one when none is live. The
   * pairing lasts while a page that started it is there (see pageGone).
   */
  async startPairing(page?: number): Promise<RemotePairingStart> {
    if (!this.d.settings().remoteAccess) return { ok: false, reason: 'disabled', message: 'Turn on access from iPhone first.' };
    const link = this.link;
    const id = this.identity;
    const base = relayBase(this.d.relayUrl());
    if (!link || !id || !base) return { ok: false, reason: 'unavailable', message: this.relay.message ?? 'iPhone access is unavailable right now.' };
    if (!this.pairing) this.pairingPages.clear();
    if (page !== undefined) this.pairingPages.add(page);
    this.pairing ??= new Pairing({
      offer: (lookup, ttl) => this.link?.offer(lookup, ttl),
      withdraw: (lookup) => this.link?.withdraw(lookup),
      relay: base, hostKey: id.host.publicKey, hostName: this.d.host.name,
      emit: (e) => this.d.emitPairing(e),
      ...(this.d.timing?.decideMs ? { decideMs: this.d.timing.decideMs } : {}),
      ...(this.d.timing?.codeTtlMs ? { ttlMs: this.d.timing.codeTtlMs } : {})
    });
    try { return { ok: true, pairing: await this.pairing.current() }; } catch {
      return { ok: false, reason: 'failed', message: 'Atelier could not make a pairing code.' };
    }
  }

  /** The pairing sheet closed: the code goes; a phone waiting for an answer is told pairing is off. */
  stopPairing(): void {
    this.pairingPages.clear();
    const p = this.pairing;
    if (!p) return;
    this.pairing = null;
    p.stop();
    this.d.emitPairing({ kind: 'stopped' });
  }

  /**
   * A page is gone: its window closed, or the page reloaded, navigated or crashed, none of which lets the sheet say
   * it closed. The last page that started the pairing gone, it stops as if its sheet had closed: no code is left
   * renewing and offered to the relay with no window to show it, or to ask about a phone that presents it.
   */
  pageGone(page: number): void {
    if (!this.pairingPages.delete(page)) return;
    if (this.pairingPages.size === 0) this.stopPairing();
  }

  decide(requestId: string, allow: boolean): boolean {
    return this.pairing?.decide(requestId, allow) ?? false;
  }

  /** Unpairs a phone: its connection ends at once (`bye revoked`). */
  removeDevice(id: string): boolean {
    this.letGo(id);
    const removed = this.devices.remove(id);
    this.statusChanged();
    return removed;
  }

  /** The typing into sessions the phones share with the voice. */
  get control(): SessionControl { return this.sessionControl; }

  /**
   * A phone no longer paired: its connection ends at once (`bye revoked`), it is woken no more, and its voice ends
   * rather than waiting for it to come back.
   */
  private letGo(id: string): void {
    this.d.voice?.endedBy(id);
    for (const s of [...this.sessions.values()]) if (s.deviceId === id) s.c.bye('revoked');
    this.pushes.forgetDevice(id);
    this.outbox.forget(id);
  }

  /** A new identity (a new room and key): every phone is unpaired and must pair again. */
  reset(): void {
    const held = this.d.voice?.heldBy();
    if (held) this.d.voice?.endedBy(held);
    for (const s of [...this.sessions.values()]) s.c.bye('revoked');
    void this.shutDown('revoked', { keepState: true });
    this.outbox.clear('phone');
    this.devices.clear();
    this.pushes.clear();
    this.identities.reset();
    this.identity = null;
    this.apply();
    this.statusChanged();
  }
}
