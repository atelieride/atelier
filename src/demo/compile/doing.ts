// What a session of the demo is at. The chat is on there, so the session's bar and its row in the sidebar say it in the
// chat's words, as main words the list it gives its windows (src/main/chat/saying.ts). Node, build time only.
import { atelierdWords } from '../../shared/chat/atelierd-words';
import { plainly, stepWords } from '../../shared/chat/step-words';
import { callRow } from '../../shared/chat/tool';
import { publicSession, type SessionInfo } from '../../shared/session';
import type { Hook } from '../world/beats';
import type { ChatLine } from '../world/chat';

/** A call under way, in the chat's words. */
export interface AtCall { tool: string; words: string }

/** The call a line of a conversation makes; null when it makes none the chat has words of its own for. */
export function callOf(line: ChatLine | undefined): AtCall | null {
  if (!line || !('calls' in line)) return null;
  const item = callRow({ tool: line.calls, id: '', input: line.input, at: null });
  return item?.k === 'tool' ? { tool: line.calls, words: plainly(stepWords(item)) } : null;
}

/** The call a session is at once a step's hook was heard. One that was asked for starts again by its tool alone: its line came before. */
export function callAfter(step: { hook: Hook; chat?: ChatLine }, call: AtCall | null): AtCall | null {
  const { hook_event_name: event, tool_name: tool } = step.hook;
  if (step.chat && 'refused' in step.chat) return null;
  return callOf(step.chat) ?? (event === 'PreToolUse' && tool !== call?.tool ? null : call);
}

/** A session as its window has it. */
export function shownSession(s: SessionInfo, call: AtCall | null = null): SessionInfo {
  const shown = publicSession(s);
  if (shown.state !== 'running' || shown.compacting) return shown;
  // What it waited for is answered, when no call goes on with it: it thinks.
  const at = s.activity?.startsWith('waiting: ') ? null : s.activity;
  return { ...shown, activity: s.activity !== null && call ? call.words : atelierdWords(at) };
}
