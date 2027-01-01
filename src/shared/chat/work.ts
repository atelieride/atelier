// The lines a turn is made of, at each density: which of Claude's steps have one of their own, which share one, which have
// none. A line depends only on what came before it: a turn that goes on never changes what is above its last one. Pure.
import type { ChatItem, ToolWhat } from './types';

/** How much to show: answers, changed files and failures; a line for each step that does something; every step, open. */
export type Density = 'calm' | 'normal' | 'all';

export type ToolItem = Extract<ChatItem, { k: 'tool' }>;
export type EditItem = ToolItem & { what: Extract<ToolWhat, { t: 'edit' }> };

/** `id`: of the line, whatever it holds. `open`: it starts open. */
export type ChatRow =
  | { r: 'item'; id: string; item: ChatItem; open: boolean }
  /** The edits of one file, one after the other. */
  | { r: 'file'; id: string; items: EditItem[]; open: boolean }
  /** Steps that share a line. `more`: those past the ones with a line each, in a long list of them. */
  | { r: 'work'; id: string; items: ChatItem[]; more: boolean };

/** Steps one after the other with a line each: those that follow share one. */
const LINES = 12;
/** Thinking that can't be read, with no step next to it: from here on its time is worth a line. */
const LONG_MS = 10_000;

/** Tools of Claude Code's own, not told apart by what they are about, that only look something up. */
const LOOKS = new Set(['ToolSearch', 'LSP', 'TaskOutput', 'BashOutput', 'AgentOutputTool', 'ListAgents', 'ReadNotifications', 'CronList', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'ReadMcpResourceDirTool']);
const ASKS = /^(?:get|list|search|read|fetch|find|describe|show|view|look ?up|browse|retrieve|count)\b/i;
/** A service's tool that only answers, as its name has it. "Query" doesn't: it may change what it asks. */
export const onlyAsks = (tool: string): boolean => ASKS.test(tool);

const isEdit = (i: ChatItem): i is EditItem => i.k === 'tool' && i.what.t === 'edit';
/** The person's own answer has a line, next to what it was about. */
const answered = (i: ToolItem) => i.decision?.by === 'you';

/** A step that changes nothing: its line can be shared. */
export function isQuiet(i: ChatItem): boolean {
  if (i.k === 'thinking') return true;
  if (i.k !== 'tool' || answered(i) || (i.status !== 'ok' && i.status !== 'running')) return false;
  switch (i.what.t) {
    case 'read': case 'search': case 'web': case 'skill': return true;
    case 'edit': return i.what.plan;
    case 'mcp': return onlyAsks(i.what.tool);
    case 'other': return LOOKS.has(i.tool);
    default: return false;
  }
}

/** A step like many others: it went well, or is under way. */
function isPlain(i: ChatItem): boolean {
  if (i.k !== 'tool' || answered(i) || (i.status !== 'ok' && i.status !== 'running')) return false;
  return i.what.t === 'run' ? !i.what.tests && !i.what.background : i.what.t !== 'edit';
}

function inCalm(i: ChatItem): boolean {
  switch (i.k) {
    case 'text': case 'question': case 'plan': return true;
    case 'thinking': case 'todos': return false;
    case 'agent': return i.status === 'error';
    case 'tool': return i.status === 'error' || (i.what.t === 'edit' && !i.what.plan) || (i.what.t === 'run' && i.what.tests !== null);
    case 'note': {
      const n = i.note;
      return n.t === 'background' ? n.how === 'failed' : n.t === 'hook' ? n.did !== 'said' : n.t === 'info' ? n.warns : true;
    }
  }
}

/** Nothing goes on in a session that is over. The same step gives the same object each time. */
const LOST = new WeakMap<ChatItem, ChatItem>();
function over(i: ChatItem): ChatItem {
  if (!('status' in i) || i.status !== 'running') return i;
  const lost = LOST.get(i) ?? { ...i, status: 'lost' as const };
  LOST.set(i, lost);
  return lost;
}

const worthALine = (steps: readonly ChatItem[]) => steps.some((i) => i.k !== 'thinking' || i.text.trim() !== '') || steps.reduce((ms, i) => ms + (i.k === 'thinking' ? i.ms ?? 0 : 0), 0) >= LONG_MS;

/**
 * The lines of a turn. `alive`: its session is there, and what is said to go on may. `called`: steps wanted on the page
 * even at a density that shows no line of them.
 */
export function rowsOf(items: readonly ChatItem[], density: Density, alive: boolean, called?: ReadonlySet<string>): ChatRow[] {
  const rows: ChatRow[] = [];
  /** The last line that is there anyway: those called up come between two of them, and leave them as they are. */
  let last: ChatRow | undefined;
  /** Lines of steps since the last one of another kind. */
  let lines = 0;
  /** Steps that share a line, or will: thinking alone may never have one. */
  let shared: { id: string; items: ChatItem[]; more: boolean } | null = null;
  const share = (i: ChatItem) => {
    const had = shared !== null && rows.at(-1)?.id === shared.id;
    shared ??= { id: `work:${i.id}`, items: [], more: lines >= LINES };
    shared.items.push(i);
    if (had || !worthALine(shared.items)) return;
    rows.push({ r: 'work', ...shared });
    lines++;
  };

  for (const raw of items) {
    const i = alive ? raw : over(raw);
    if (density === 'calm' && !inCalm(i)) { if (called?.has(i.id)) rows.push({ r: 'item', id: i.id, item: i, open: false }); continue; }
    if (density !== 'all') {
      if (isQuiet(i) || (isPlain(i) && lines >= LINES)) { share(i); last = rows.at(-1); continue; }
      shared = null;
      if (isPlain(i)) lines++; else lines = 0;
    }
    if (isEdit(i) && i.status !== 'error' && density !== 'all' && last?.r === 'file' && last.items[0]!.what.path === i.what.path && !answered(i)) { last.items.push(i); continue; }
    last = isEdit(i) && i.status !== 'error' ? { r: 'file', id: `file:${i.id}`, items: [i], open: density === 'all' } : { r: 'item', id: i.id, item: i, open: density === 'all' || i.k === 'plan' };
    rows.push(last);
  }
  return rows;
}
