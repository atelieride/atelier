/**
 * Which Claude Code tool calls are running in a terminal, from the hooks atelierd receives, and which hooks announce
 * a dialog. atelierd's submit guard refuses an Enter while a call is in flight (every permission dialog, question and
 * plan approval belongs to one) or after a hook that arms the guard arrived since the app last read the screen.
 */

/** A tool_use_id is kept up to this many characters: the cut the tool-call windows make, so both name a call alike. */
export const TOOL_USE_ID_CHARS = 128;
/** Calls kept by id; past this the oldest are dropped (a call whose end never came only ever makes the guard refuse). */
export const MAX_TOOLS_IN_FLIGHT = 256;

/** `ids`: calls the hook named; `anon`: calls whose hooks carried no id, counted. */
export interface ToolsInFlight { ids: readonly string[]; anon: number }

export const NO_TOOLS_IN_FLIGHT: ToolsInFlight = { ids: [], anon: 0 };

/** True while at least one call is in flight. */
export const anyToolInFlight = (t: ToolsInFlight): boolean => t.ids.length > 0 || t.anon > 0;

// A dialog can follow each of these: the tool's permission check, the permission request, an MCP elicitation.
const ARMING = new Set(['PreToolUse', 'PermissionRequest', 'Elicitation']);
// A new prompt, the end of a turn or of the session leaves no call running.
const CLEARING = new Set(['UserPromptSubmit', 'Stop', 'StopFailure', 'SessionStart', 'SessionEnd']);

const eventOf = (payload: unknown): string | null => {
  const e = typeof payload === 'object' && payload !== null ? (payload as { hook_event_name?: unknown }).hook_event_name : undefined;
  return typeof e === 'string' && e.length > 0 ? e : null;
};

const idOf = (payload: unknown): string | null => {
  const v = (payload as { tool_use_id?: unknown }).tool_use_id;
  return typeof v === 'string' && v.length > 0 ? v.slice(0, TOOL_USE_ID_CHARS) : null;
};

/** A hook after which Claude Code may draw a dialog the app has not read yet. */
export function armsSubmitGuard(payload: unknown): boolean {
  const event = eventOf(payload);
  return event !== null && ARMING.has(event);
}

/**
 * The calls in flight after a hook: PreToolUse adds, PostToolUse and PostToolUseFailure remove (by tool_use_id, by
 * count when a hook has none), a new prompt, a stop or a session boundary empties it. Pure.
 */
export function toolsInFlight(prev: ToolsInFlight, payload: unknown): ToolsInFlight {
  const event = eventOf(payload);
  if (!event) return prev;
  if (CLEARING.has(event)) return anyToolInFlight(prev) ? NO_TOOLS_IN_FLIGHT : prev;
  const id = idOf(payload);
  if (event === 'PreToolUse') {
    if (!id) return { ids: prev.ids, anon: prev.anon + 1 };
    if (prev.ids.includes(id)) return prev;
    const ids = [...prev.ids, id];
    return { ids: ids.length > MAX_TOOLS_IN_FLIGHT ? ids.slice(ids.length - MAX_TOOLS_IN_FLIGHT) : ids, anon: prev.anon };
  }
  if (event === 'PostToolUse' || event === 'PostToolUseFailure') {
    if (id) return prev.ids.includes(id) ? { ids: prev.ids.filter((x) => x !== id), anon: prev.anon } : prev;
    return prev.anon > 0 ? { ids: prev.ids, anon: prev.anon - 1 } : prev;
  }
  return prev;
}
