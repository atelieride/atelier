// The app messages of an iPhone connection, inside the Noise channel: what a phone may send (strict schemas — an
// unknown field or kind is refused), and what this computer sends it. Every message is one JSON object with a string
// `t`; requests carry `rid`, a positive integer the phone picks, repeated in the answer.
import { z } from 'zod';
import { ACCOUNT_ID } from '@shared/claude-accounts';
import type { Entry } from '@shared/conversation/types';
import type { ChangeKind } from '@shared/git';
import type { RemoteLayout } from '@shared/remote';
import type { DialogKind, DialogOption } from './dialog';
import { phoneSpeechEventSchema, type SpeechCommand } from '@shared/speech/protocol';
import type { VoiceView } from '@shared/api';

export type { Entry };

/** Control and line-separator characters: names are shown as plain text on both ends. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const shownText = (max: number) => z.string().min(1).max(max).refine((s) => !CONTROL.test(s) && s.trim().length > 0, 'text');

/** Message 3's payload: who the phone says it is (shown in the Allow prompt and in Settings). */
export const deviceHelloSchema = z.object({
  v: z.literal(1),
  name: shownText(64),
  model: z.string().regex(/^[A-Za-z0-9,._ -]{1,64}$/),
  app: z.string().regex(/^[A-Za-z0-9.+_-]{1,32}$/)
}).strict();
export type DeviceHello = z.infer<typeof deviceHelloSchema>;

const rid = z.number().int().min(1).max(2 ** 31 - 1);
const terminalId = z.string().min(1).max(64);
const dim = z.number().int().min(2).max(1000);
/** At most 64 KiB of UTF-8 per input message. */
export const MAX_INPUT_BYTES = 64 * 1024;

/** At most 16 KiB of UTF-8 per `say`, 4 KiB per `choose` text. */
export const MAX_SAY_BYTES = 16384;
export const MAX_FIELD_BYTES = 4096;
/** Control characters but newline and tab (a prompt may have lines), and the line separators. */
// eslint-disable-next-line no-control-regex
const CONTROL_NOT_LINES = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/;
const bytesAtMost = (max: number) => (s: string) => Buffer.byteLength(s, 'utf8') <= max;
/** A prompt to type: lines and tabs allowed, no other control character (not blank: see `say`). */
const sayText = z.string().max(MAX_SAY_BYTES).refine(bytesAtMost(MAX_SAY_BYTES), 'text too large').refine((s) => !CONTROL_NOT_LINES.test(s), 'text');
/** An image this computer kept for the phone, by the reference its `ok` gave. */
const imageRef = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** Images a prompt carries at most. */
export const MAX_SAY_IMAGES = 5;
/** Text for a dialog's field: one line, not blank. */
const fieldText = z.string().min(1).max(MAX_FIELD_BYTES).refine(bytesAtMost(MAX_FIELD_BYTES), 'text too large').refine((s) => s.trim().length > 0 && !CONTROL.test(s), 'text');
/**
 * An option's label as the phone saw it: at most 300 characters (an emoji counts once), so at most 1200 UTF-16 units;
 * a longer one is refused before its characters are counted one by one.
 */
const optionLabel = z.string().min(1).max(1200, { abort: true }).refine((s) => [...s].length <= 300, 'label too long');
/** The dialog a voice view showed: its wait (null when no hook wait explains it) and its page. */
const voiceDialogKey = z.object({ ask: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).nullable(), page: z.string().regex(/^[A-Za-z0-9_-]{0,64}$/) }).strict();
/** A dialog's key: the Session's `ask`, a `.`, and the dialog page's 8 characters. */
const dialogAsk = z.string().regex(/^[A-Za-z0-9_-]{1,64}\.[A-Za-z0-9_-]{8}$/);

/** A workspace or activity of a project's layout, as the sidebar names it. */
const placeId = z.string().regex(/^[\w-]{1,40}$/);
/** A Claude account, by the id `usage` lists (never a directory). */
const accountId = z.string().regex(ACCOUNT_ID);
/** A wait's key, as the state gave it. */
const waitKey = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/** A push key: 32 bytes, base64url without padding. */
const pushKey = z.string().regex(/^[A-Za-z0-9_-]{43}$/).refine((k) => Buffer.from(k, 'base64url').length === 32 && Buffer.from(k, 'base64url').toString('base64url') === k, 'a 32-byte key');
/** At most 60 characters (not UTF-16 units: an emoji counts once). */
export const MAX_NAME = 60;
/** A listed project, by the opaque id the state gave it. */
const projectId = z.string().min(1).max(64);
/** A workspace's or an activity's name as it travels (its rule: placeNameProblem). */
const placeName = z.string().max(MAX_NAME * 4);

export const deviceMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('attach'), rid, id: terminalId, cols: dim, rows: dim, fit: z.literal(true).optional() }).strict(),
  z.object({ t: z.literal('detach'), id: terminalId }).strict(),
  z.object({ t: z.literal('input'), id: terminalId, data: z.string().max(MAX_INPUT_BYTES).refine((s) => Buffer.byteLength(s, 'utf8') <= MAX_INPUT_BYTES, 'input too large') }).strict(),
  z.object({ t: z.literal('resize'), id: terminalId, cols: dim, rows: dim }).strict(),
  z.object({ t: z.literal('create'), rid, project: z.string().min(1).max(64), kind: z.enum(['claude', 'terminal']), place: placeId.optional(), account: accountId.optional() }).strict(),
  z.object({ t: z.literal('answer'), rid, id: terminalId, wait: waitKey, choice: z.enum(['allow', 'deny']) }).strict(),
  z.object({ t: z.literal('rename'), rid, id: terminalId, name: z.string().max(MAX_NAME * 4).refine((s) => [...s].length <= MAX_NAME, 'name too long') }).strict(),
  z.object({ t: z.literal('close'), rid, id: terminalId }).strict(),
  z.object({ t: z.literal('resume'), rid, id: terminalId }).strict(),
  z.object({ t: z.literal('dismiss'), rid, id: terminalId }).strict(),
  // Push notifications: an APNs device token (hex), its environment and the 32-byte key notices are sealed with;
  // a null token unregisters (nothing else then).
  z.object({ t: z.literal('push'), rid, token: z.string().regex(/^[0-9a-fA-F]{64,200}$/).nullable(), env: z.enum(['sandbox', 'production']).optional(), key: pushKey.optional() }).strict()
    .refine((m) => (m.token === null ? m.env === undefined && m.key === undefined : m.env !== undefined && m.key !== undefined), 'a token comes with its environment and key'),
  // The phone forgot this computer: it is removed here too, as Settings › iPhone's Remove does.
  z.object({ t: z.literal('unpair'), rid }).strict(),
  // Workspaces and activities, applied in the project's window. A name's own rule is placeNameProblem's, answered by
  // the hub in words; here it is only bounded.
  z.object({ t: z.literal('workspace'), rid, project: projectId, name: placeName.optional() }).strict(),
  z.object({ t: z.literal('activity'), rid, project: projectId, workspace: placeId, name: placeName.optional() }).strict(),
  z.object({ t: z.literal('renamePlace'), rid, project: projectId, place: placeId, name: placeName }).strict(),
  z.object({ t: z.literal('move'), rid, id: terminalId, place: placeId }).strict(),
  // Closing a workspace or an activity as its Close… does: what is in it moves (the default) or stops.
  z.object({ t: z.literal('closePlace'), rid, project: projectId, place: placeId, sessions: z.enum(['move', 'stop']).optional() }).strict(),
  // A project's window, opened as a recent project opens, or closed as its own close does: `sessions` is the phone's
  // user's answer to the question Atelier asks about what is still busy in it.
  z.object({ t: z.literal('openWindow'), rid, project: projectId }).strict(),
  z.object({ t: z.literal('closeWindow'), rid, project: projectId, sessions: z.enum(['keep', 'stop']).optional() }).strict(),
  // A Claude session's conversation, and answering what it asks.
  z.object({ t: z.literal('follow'), rid, id: terminalId, before: z.number().int().min(1).max(2 ** 31 - 1).optional() }).strict(),
  z.object({ t: z.literal('unfollow'), id: terminalId }).strict(),
  // A prompt's text is never blank, but may be empty when it carries images (pasted before it).
  z.object({ t: z.literal('say'), rid, id: terminalId, text: sayText, images: z.array(imageRef).min(1).max(MAX_SAY_IMAGES).optional() }).strict()
    .refine((m) => m.text.trim().length > 0 || (m.text === '' && m.images !== undefined), 'text'),
  z.object({ t: z.literal('stop'), rid, id: terminalId }).strict(),
  z.object({ t: z.literal('escape'), rid, id: terminalId }).strict(),
  z.object({ t: z.literal('dialog'), rid, id: terminalId }).strict(),
  z.object({ t: z.literal('choose'), rid, id: terminalId, ask: dialogAsk, n: z.number().int().min(1).max(9), label: optionLabel, text: fieldText.optional() }).strict(),
  // An image for a terminal, its bytes in base64url without padding: whether it is a png or a jpeg the hub can use is
  // its own rule, answered in words (images.ts); here only its shape. Then its path typed into an attached terminal,
  // as Paste does.
  z.object({ t: z.literal('image'), rid, id: terminalId, type: z.string().max(16), data: z.string() }).strict(),
  z.object({ t: z.literal('paste'), rid, id: terminalId, image: imageRef }).strict(),
  // What fills a Claude session's context, analysed as Atelier's Context Usage does (a private copy of the session).
  z.object({ t: z.literal('context'), rid, id: terminalId }).strict(),
  // A project's changed files, and one file's difference by the key a `changes` answer gave it: never a path.
  z.object({ t: z.literal('changes'), rid, project: projectId }).strict(),
  z.object({ t: z.literal('diff'), rid, project: projectId, key: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }).strict(),
  // Voice mode with this phone as its ears and mouth. `voiceStart` takes the voice to a Claude session (`resume`: the
  // same voice, back after the phone's connection dropped); the others drive it as the computer's voice view does,
  // and only from the phone that has it. `speech` is what the phone's microphone, recognizer and speakers did, as the
  // speech helper reports it.
  z.object({ t: z.literal('voiceStart'), rid, id: terminalId, resume: z.literal(true).optional() }).strict(),
  z.object({ t: z.literal('voiceStop') }).strict(),
  z.object({ t: z.literal('voiceMute'), muted: z.boolean() }).strict(),
  z.object({ t: z.literal('voiceHold'), on: z.boolean() }).strict(),
  z.object({ t: z.literal('voiceHush') }).strict(),
  z.object({ t: z.literal('voiceChoose'), n: z.number().int().min(1).max(9), key: voiceDialogKey }).strict(),
  z.object({ t: z.literal('speech'), e: phoneSpeechEventSchema }).strict()
]);
/** Driving the voice a phone has (answered `busy` past their shared limit). */
export const VOICE_CONTROLS: ReadonlySet<DeviceMessage['t']> = new Set(['voiceMute', 'voiceHold', 'voiceHush', 'voiceChoose']);
/** Reading a conversation or its dialog (answered `busy` past their shared limit). */
export const CONVERSATION_READS: ReadonlySet<DeviceMessage['t']> = new Set(['follow', 'dialog']);
/** Typing into, stopping or answering a session, or pasting an image (answered `busy` past their shared limit). */
export const CONVERSATION_TYPES: ReadonlySet<DeviceMessage['t']> = new Set(['say', 'stop', 'escape', 'choose', 'paste']);
/** The requests that change rows, places or windows (answered `busy` past their shared limit). */
export const ROW_ACTIONS: ReadonlySet<DeviceMessage['t']> = new Set(['answer', 'rename', 'close', 'resume', 'dismiss', 'workspace', 'activity', 'renamePlace', 'move', 'closePlace', 'openWindow', 'closeWindow']);
export type DeviceMessage = z.infer<typeof deviceMessageSchema>;

/**
 * Why a workspace's or an activity's name from a phone can't be one, or null when it can: 1…60 characters (an emoji
 * counts once), on one line, not only spaces.
 */
export function placeNameProblem(name: string): string | null {
  const n = [...name].length;
  if (n === 0 || n > MAX_NAME || name.trim().length === 0) return `A name has 1 to ${MAX_NAME} characters.`;
  if (CONTROL.test(name)) return 'A name stays on one line, without control characters.';
  return null;
}

/** How much is changed: files, and git's added and removed lines (a file git counts none for adds 0 to them). */
export interface RemoteChangeCounts { files: number; added: number; removed: number }
/** A listed project, by an opaque id. `changes`: only with an open window and at least one changed file. */
export interface RemoteProject { id: string; name: string; color: number | null; open: boolean; changes?: RemoteChangeCounts }
/** A row of a project's sidebar as a phone draws it: what Atelier shows of it, by names and ids, never paths. */
export interface RemoteSession {
  id: string;
  project: string;
  title: string;
  claude: boolean;
  state: 'idle' | 'running' | 'waiting' | 'done' | 'error';
  waitingFor?: 'permission' | 'question';
  createdAt: number;
  /** The group the sidebar puts it in when grouping by state. */
  section: 'needs' | 'review' | 'working' | 'idle';
  /** Its own color, #RRGGBB. */
  color: string;
  starting?: true;
  unread?: true;
  /** The line under its name in the sidebar (≤ 120 characters). */
  detail?: string;
  /** While waiting for a permission: what for (≤ 60 characters). */
  permission?: string;
  /** While waiting: a key of this very wait (an `answer` names it). */
  wait?: string;
  /** While waiting for a permission, a plan approval or an answer: a key of this very wait, every kind (`wait` stays for the waits a row can answer). */
  ask?: string;
  lastMessageAt?: number;
  model?: string;
  contextPct?: number;
  mode?: 'plan' | 'bypass';
  agents?: number;
  /** Background work as the row's chip counts it; `idle` when none of it counts (past its cap, a watcher). */
  work?: { agents?: number; shells?: number; monitors?: number; tasks?: number; idle?: true };
  /** How many wake-ups are set (cron jobs, loops). */
  scheduled?: number;
  /** The soonest wake-up that has a time (ms); absent when none has one, or while a self-paced loop's has fired. */
  wakeAt?: number;
  /** What runs in the background and the wake-ups, one by one, as the desktop's Background popover lists them. */
  background?: RemoteBackground;
  /** The terminal profile's label when not the default one (≤ 40 characters), never a folder. */
  profile?: string;
  /** An account's id (as `usage` lists it), only when not the default one. */
  account?: string;
  /** The folder or worktree it runs in when not the project's root: a name, never a path. */
  folder?: string;
  /** `folder` names a linked git worktree. */
  worktree?: true;
  /** Prompts phones sent while Claude worked, waiting on this computer to go once Claude is idle. */
  queued?: number;
  /** A plain terminal's foreground program, by name only. */
  command?: string;
  ports?: { port: number; name?: string }[];
  pr?: { number: number; title: string; state: 'open' | 'draft' | 'merged' | 'closed'; checks?: 'pass' | 'fail' | 'pending' };
  cost?: { usd: number; added: number; removed: number };
  /** A Claude session's changed files: those that name it, surely or as a candidate. */
  changes?: RemoteChangeCounts;
}
/**
 * A session's background, item by item: agents (each followed by what it launched, `nested`), then shells, monitors and
 * other tasks, servers among them; then the wake-ups. `since` is absent for a subagent only the count knows. Its
 * `state`: running (counts as work), idle (past its cap: runs, no longer counted), watcher (lasts the whole session),
 * server (listens on `ports`).
 */
export interface RemoteBackground {
  items: {
    kind: 'agent' | 'shell' | 'monitor' | 'other';
    label: string;
    /** A shell's or monitor's command (redacted) when the label is a description of it. */
    command?: string;
    since?: number;
    state: 'running' | 'idle' | 'watcher' | 'server';
    ports?: number[];
    nested?: true;
    /** An agent done with its own turn, waiting on work it launched. */
    waiting?: true;
  }[];
  /**
   * `loop`: a self-paced /loop, by its task. `next`: ms, null when it has no time (a loop's wake-up that fired).
   * `checking`: a loop's fired wake-up Claude is on now (it works or waits on the person), else that wake-up passed.
   */
  wakes: { label: string; loop?: true; recurring?: true; next: number | null; checking?: true }[];
}
/** A session Atelier offers to resume. */
export interface RemoteResumable { id: string; project: string; title: string; color: string; endedAt: number; lastMessageAt?: number; account?: string }
/** A Claude account with its limits when known (a window whose reset has passed is left out): names and colors only. */
export interface RemoteAccount {
  id: string; name: string; color: number | null; default: boolean;
  fiveHour?: { pct: number; resetsAt: number }; sevenDay?: { pct: number; resetsAt: number }; updatedAt?: number;
}

/**
 * The switches of Settings that decide what a phone may use: they are turned on and off only on this computer, and a
 * phone offers New Workspace and New Activity only where they are on. Workspaces are also on in a project whose
 * layout has them.
 */
/** `voice`: this computer can do voice mode, with a phone as its ears and mouth. */
export interface RemoteFeatures { workspacesEverywhere: boolean; activities: boolean; voice?: boolean }

/** A theme as a phone dresses in it: its colors finished (`#RRGGBB` or `#RRGGBBAA`), by token without its `--`. */
export interface RemoteTheme {
  id: string;
  name: string;
  appearance: 'dark' | 'light';
  /** The dark theme whose terminals "Always dark" borrows (a dark theme: itself). */
  dark: string;
  colors: Record<string, string>;
}

/** How Atelier looks on this computer: the theme in use, the terminal's settings, and every theme. */
export interface RemoteLook {
  /** One of `themes`. */
  theme: string;
  terminalColors: 'theme' | 'dark';
  /** The font by family name; size in points (10…24), line height as a multiple of the font's own (1…1.6). */
  terminal: { font: string; size: number; lineHeight: number; cursor: 'bar' | 'block' | 'underline'; blink: boolean };
  /** In Settings' order. */
  themes: RemoteTheme[];
}

/**
 * What fills a Claude session's context, as Claude Code counts it (Atelier's Context Usage): names and token counts
 * only, never a path, a server's config or the tools it loaded. Each list keeps its largest 40 rows.
 */
export interface RemoteContextReport {
  /** When it was analysed (ms). */
  at: number;
  model?: string;
  total: number;
  max: number;
  /** The total where auto-compact runs; absent while it is off. */
  autoCompactAt?: number;
  /** Kept free for auto-compact. */
  buffer: number;
  free: number;
  /** The copy read the session's conversation; false: analysed without it, Messages not counted. */
  resumed: boolean;
  groups: { system: number; messages: number; mcp: number; memory: number; skills: number };
  /** The System group's parts. */
  system: { name: string; tokens: number }[];
  /** Tokens waiting outside the context until Claude searches for them. */
  deferred: { mcp: number; system: number };
  /** Connected MCP servers: what each costs now, its tools loaded and waiting. */
  servers: { name: string; scope?: string; inContext: number; loaded: number; deferred: number; deferredTokens: number }[];
  /** Servers not connected: they cost nothing. */
  offline: number;
  /** CLAUDE.md files and auto memory, by file name. */
  memory: { name: string; type: string; tokens: number }[];
  skills: { kind: 'skill' | 'agent'; source: string; plugin?: string; count: number; tokens: number }[];
  /** Tool calls with their results, the five largest by tool; the prompts, the replies and the rest. */
  messages: { tools: { name: string; tokens: number }[]; otherTools: number; toolsTotal: number; user: number; assistant: number; attachments: number; other: number };
}

/** A repository holding changed files, by an opaque id: its folder's name and branch, never its path. */
export interface RemoteChangeRepo { id: string; name: string; branch: string | null; worktree?: true }
/**
 * A changed file as Atelier's Changes lists it, named by an opaque key (a `diff` asks for it by that key only): its
 * path relative to its repository, `from` its old one for a rename, git's counts, and the sessions that changed it
 * (`unsure`: each of that session's attributions for it is only a candidate's or a background command's).
 */
export interface RemoteChangedFile {
  key: string;
  repo: string;
  path: string;
  from?: string;
  kind: ChangeKind;
  added?: number;
  removed?: number;
  by: { id: string; color: string; title: string; unsure?: true }[];
}
/**
 * A project's changed files (at most 500; `more`: how many were left out, `truncated` of them the ones git's status
 * itself left out, which no session is known to have made) and the repositories they are in.
 */
export interface RemoteChangeList { project: string; repos: RemoteChangeRepo[]; files: RemoteChangedFile[]; more?: number; truncated?: number }
/**
 * One file's difference against HEAD: hunks with their first old and new line numbers, each line " ", "+" or "-" and
 * its text. `binary` and `large` come with no hunks; `cut`: past what a phone is sent, the rest is left out.
 */
export interface RemoteDiffBody { hunks: { old: number; new: number; lines: string[] }[]; binary?: true; large?: true; cut?: true }

export type ErrorCode = 'not-found' | 'invalid' | 'busy' | 'failed';
export type DeniedReason = 'declined' | 'expired' | 'unknown-device' | 'disabled';
export type ByeReason = 'revoked' | 'disabled' | 'quitting';

export type HostMessage =
  | { t: 'welcome'; host: { name: string; platform: string; app: string }; room?: string }
  | { t: 'denied'; reason: DeniedReason }
  | { t: 'state'; projects: RemoteProject[]; sessions: RemoteSession[]; resumables: RemoteResumable[]; features: RemoteFeatures }
  | { t: 'usage'; accounts: RemoteAccount[] }
  | ({ t: 'look' } & RemoteLook)
  | { t: 'layout'; project: string; layout: RemoteLayout | null }
  | { t: 'snapshot'; id: string; cols: number; rows: number; data: string }
  | { t: 'out'; id: string; data: string }
  | { t: 'size'; id: string; cols: number; rows: number }
  | { t: 'exit'; id: string }
  | { t: 'chat'; id: string; rid?: number; conversation: string; entries: Entry[]; start?: true; pending?: true }
  /** The dialog at the bottom of a session's screen, its rows and options as drawn (a field's label shows what it holds). */
  | { t: 'dialog'; rid: number; id: string; ask?: string; kind: DialogKind; rows: string[]; options: DialogOption[]; several?: true; entry?: number; trust?: true }
  /**
   * `queued`: a prompt (`say`) waiting on this computer while Claude works; it goes once Claude is idle. `image`: the
   * reference an `image` is named by from then on, in a `say` or `paste` of its terminal on this channel.
   */
  | { t: 'ok'; rid: number; queued?: true; image?: string }
  | { t: 'created'; rid: number; id: string }
  /** A `context` request's progress (none when it joined an analysis already running), then its answer. */
  | { t: 'contextStep'; rid: number; id: string; phase: 'start' | 'mcp' | 'count'; connected?: number; total?: number }
  | { t: 'context'; rid: number; id: string; report: RemoteContextReport }
  | ({ t: 'changes'; rid: number } & RemoteChangeList)
  | ({ t: 'diff'; rid: number; key: string } & RemoteDiffBody)
  /** rid 0: the refused message carried none (input, resize, detach). */
  | { t: 'error'; rid: number; code: ErrorCode; message: string }
  | { t: 'bye'; reason: ByeReason }
  /** Voice mode as every view shows it, wherever it runs (`null` once it is off), to every phone. */
  | { t: 'voice'; view: RemoteVoiceView | null }
  /** What the phone that has the voice is to hear and say: the speech helper's commands. */
  | { t: 'speech'; c: SpeechCommand };

/** The computer's voice view as a phone gets it: the terminal as `id`, as everywhere in this protocol. */
export type RemoteVoiceView = Omit<VoiceView, 'terminalId'> & { id: string | null };

/** The computer's voice view as phones get it. */
export function remoteVoiceView(v: VoiceView): RemoteVoiceView {
  const { terminalId, ...rest } = v;
  return { ...rest, id: terminalId };
}

/** The close codes this computer ends a channel with (the relay passes them on to the phone). */
export const CLOSE = {
  /** A normal end: a `bye` or `denied` message just said why. */
  normal: 4000,
  /** A message that doesn't decrypt or parse, or a failed handshake. */
  malformed: 4400,
  /** A phone whose key isn't paired with this computer. */
  unknownDevice: 4401,
  /** A pairing channel while no code is live. */
  noCode: 4404,
  /** The handshake took too long. */
  timeout: 4408,
  /** A message beyond 8 MiB, or a frame beyond a Noise message's 65535 bytes. */
  tooLarge: 4413,
  /**
   * Too many refused messages, more output queued than the link carries, or too many handshakes at once (the phone
   * reconnects).
   */
  overloaded: 4429
} as const;
