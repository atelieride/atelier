// A request of Claude Code's, from what its hook says: what a card shows of it, all of it, and what the hook prints for an
// answer. What isn't understood is no request, and an answer that isn't one to it is none: Claude Code asks in its
// terminal then, as it does without anybody here. Pure.
import { DECIDE, type Answer, type Ask, type Offer } from '@shared/chat/asks';
import { askedOf, given, mcpName, REFUSED, toolWhat, type Room } from '@shared/chat/tool';
import type { ToolWhat } from '@shared/chat/types';
import { isInside } from '@shared/paths';
import { z } from 'zod';
import { normalize } from '../cpath';

type Obj = Record<string, unknown>;
/** What is asked, by kind, with nothing of how it is answered. */
export type Shown = Ask extends infer A ? (A extends { k: 'something' } ? never : A extends Ask ? Omit<A, 'n' | 'at' | 'who' | 'by'> : never) : never;

export interface Request {
  /** The session it is of, and the folder Claude is in. */
  session: string;
  cwd: string | null;
  /** The sub-agent that asks; null: Claude itself. */
  agent: { id: string; name: string } | null;
  tool: string;
  /** What the call is given, exactly as it came. */
  input: Obj;
  shown: Shown;
  /** What each offer is made of, as Claude Code made it. */
  offered: readonly (readonly Obj[])[];
}

/** Nothing is cut: what is approved was all there to see. */
const ALL: Room = { lines: Infinity, chars: Infinity, diff: Infinity, line: Infinity, input: Infinity };

const id = z.string().min(1).max(200);
const requestSchema = z.object({
  hook_event_name: z.literal('PermissionRequest'), session_id: id, cwd: z.string().optional(), tool_name: id, tool_input: z.record(z.string(), z.unknown()),
  agent_id: id.optional(), agent_type: id.optional(), permission_suggestions: z.array(z.unknown()).max(200).catch([]).default([])
});
type Said = z.infer<typeof requestSchema>;

/** The request a hook gives; null: it can't be told from here, all of it. */
export function requestOf(text: string): Request | null {
  const said = requestSchema.safeParse(read(text));
  if (!said.success) return null;
  const { session_id: session, agent_id: agent, agent_type: name, tool_name: tool, tool_input: input } = said.data, offers = offersOf(said.data);
  const shown = shownOf(said.data, offers.map((o) => o.offer));
  return shown && { session, cwd: said.data.cwd ?? null, agent: agent === undefined ? null : { id: agent, name: name ?? 'agent' }, tool, input, shown, offered: offers.map((o) => o.of) };
}
/** What a call of Claude's asks, where no hook tells of it: nothing is known of what else is offered. */
export function requestOfCall(session: string, tool: string, input: Obj): Request | null {
  const shown = shownOf({ tool_name: tool, tool_input: input }, []);
  return shown && { session, cwd: null, agent: null, tool, input, shown, offered: [] };
}
const read = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };

/** What a plan asks leave for beside itself, in Claude's words. */
const alsoSchema = z.array(z.object({ tool: id, prompt: z.string().min(1) }).strict());

function shownOf({ tool_name: tool, tool_input: input }: Pick<Said, 'tool_name' | 'tool_input'>, offers: Offer[]): Shown | null {
  if (tool === 'AskUserQuestion') {
    const all = Array.isArray(input.questions) ? input.questions as { options?: unknown }[] : [], questions = askedOf(all);
    // An answer goes by the question's own words.
    const whole = questions.length > 0 && new Set(questions.map((q) => q.question)).size === all.length;
    return whole && questions.every((q, i) => Array.isArray(all[i]!.options) && (all[i]!.options as unknown[]).length === q.options.length) ? { k: 'question', questions } : null;
  }
  if (tool === 'ExitPlanMode') {
    const { plan, planFilePath: _, ...rest } = input, also = alsoSchema.safeParse(rest.allowedPrompts).data;
    if (also) delete rest.allowedPrompts;
    const more = [...(also ?? []).map((x) => `${x.tool}: ${x.prompt.replaceAll('\n', '\n  ')}`), given(told(rest), ALL)].filter(Boolean).join('\n');
    return typeof plan === 'string' && plan.trim() ? { k: 'plan', md: plan, auto: false, ...(more ? { more } : {}) } : null;
  }
  const what = toolWhat(tool, input, ALL), more = given({ ...sameLines(what, input), ...notIn(what, input) }, ALL);
  if (isEmpty(what)) return null;
  return { k: 'permission', tool, what, why: what.t === 'run' && typeof input.description === 'string' && input.description.trim() ? input.description : null, offers, ...(more ? { more } : {}) };
}

/** Nothing to look at, where there should be. */
function isEmpty(w: ToolWhat): boolean {
  switch (w.t) {
    case 'read': case 'edit': return !w.path;
    case 'run': return !w.command.trim();
    case 'web': return w.url === null && w.query === null;
    case 'skill': return !w.name;
    default: return false;
  }
}

/** What a call's row shows of what it is given, or has no need to: how long it may take, and that it runs behind. */
const SEEN: Record<Exclude<ToolWhat['t'], 'mcp' | 'other'>, readonly string[]> = {
  read: ['file_path', 'notebook_path', 'offset', 'limit'],
  search: ['pattern', 'path'],
  edit: ['file_path', 'notebook_path', 'old_string', 'new_string', 'content', 'new_source', 'edits'],
  run: ['command', 'description', 'timeout', 'timeout_ms', 'persistent', 'run_in_background'],
  web: ['url', 'query'],
  code: ['code'],
  skill: ['skill', 'args', 'command'],
  message: ['to', 'summary', 'message'],
  stop: []
};
/** Without what is as it always is. */
const told = (input: Obj): Obj => Object.fromEntries(Object.entries(input).filter(([, v]) => v !== false && v !== '' && v !== null));
/** Of a change that no line shows, but for how it ends: what it is made of, to the last sign. */
function sameLines(what: ToolWhat, input: Obj): Obj {
  if (what.t !== 'edit' || what.hunks.length > 0) return {};
  return Object.fromEntries(['old_string', 'new_string', 'new_source', 'edits'].flatMap((k) => (input[k] ? [[k, typeof input[k] === 'string' ? JSON.stringify(input[k]) : input[k]]] : [])));
}
function notIn(what: ToolWhat, input: Obj): Obj {
  if (what.t === 'mcp' || what.t === 'other') return {};
  const seen = SEEN[what.t], every = Array.isArray(input.edits) && input.edits.some((e: { replace_all?: unknown } | null) => e?.replace_all === true);
  return { ...told(Object.fromEntries(Object.entries(input).filter(([k]) => !seen.includes(k)))), ...(every ? { replace_all: true } : {}) };
}

// --- What it offers to allow from now on -----------------------------------------------------------------------------

const KEPT = { session: null, localSettings: 'local', projectSettings: 'project', userSettings: 'user' } as const;
const destination = z.enum(['session', 'localSettings', 'projectSettings', 'userSettings']);
/** What can be said in words, to the last field: with one more it would do something nobody was told of. */
const updateSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('addRules'), behavior: z.literal('allow'), destination, rules: z.array(z.object({ toolName: id, ruleContent: z.string().min(1).optional() }).strict()).min(1) }).strict(),
  z.object({ type: z.literal('addDirectories'), destination, directories: z.array(z.string().min(1)).min(1) }).strict(),
  z.object({ type: z.literal('setMode'), destination: z.literal('session'), mode: z.literal('acceptEdits') }).strict()
]);
type Update = z.infer<typeof updateSchema>;

/** One for each place it would be written down in: all that Claude Code gives with it for there, said and done together. */
function offersOf({ permission_suggestions: all, cwd }: Said): { offer: Offer; of: Obj[] }[] {
  const by = new Map<Update['destination'], { of: Obj[]; does: Does[]; edits: boolean }>();
  for (const one of all) {
    const u = updateSchema.safeParse(one).data;
    if (!u) continue;
    const its = by.get(u.destination) ?? { of: [], does: [], edits: false };
    by.set(u.destination, { of: [...its.of, u], does: [...its.does, ...doesOf(u, cwd)], edits: its.edits || u.type === 'setMode' });
  }
  return [...by].flatMap(([to, { of, does, edits }]) => (does.length > 0 || edits ? [{ offer: { words: inWords(does), kept: KEPT[to], ...(edits ? { edits: true as const } : {}) }, of }] : []));
}
export const isSameOffer = (a: Offer, b: Offer): boolean => a.words === b.words && a.kept === b.kept && a.edits === b.edits;

/** "reading from" "/etc"; or what stands by itself. */
type Does = [verb: string | null, what: string];

function doesOf(u: Update, cwd: string | undefined): Does[] {
  switch (u.type) {
    case 'setMode': return [];
    // Where Claude is it has access already.
    case 'addDirectories': return u.directories.map(normalize).filter((d) => cwd === undefined || !isInside(cwd, d)).map((d) => ['access to', d]);
    case 'addRules': return u.rules.map((r) => ruleOf(r.toolName, r.ruleContent));
  }
}

function ruleOf(tool: string, rule: string | undefined): Does {
  switch (tool) {
    case 'Bash': case 'PowerShell': return [null, rule ?? 'every command'];
    case 'Read': return rule === undefined ? [null, 'reading any file'] : ['reading from', placeOf(rule)];
    case 'Edit': case 'Write': return rule === undefined ? [null, 'any file edit'] : ['edits in', placeOf(rule)];
    case 'WebSearch': if (rule === undefined) return [null, 'web searches']; break;
    case 'WebFetch': if (rule?.startsWith('domain:')) return ['fetching from', rule.slice('domain:'.length)]; break;
    case 'Skill': if (rule !== undefined) return ['the skill', rule];
  }
  const mcp = rule === undefined ? mcpName(tool) : null;
  return [null, mcp ? `${mcp.tool} of ${mcp.service}` : rule === undefined ? tool : `${tool}(${rule})`];
}

/** Claude Code writes a file's place from the root with two slashes, one of the project's with one. */
const placeOf = (rule: string): string => rule.replace(/^\/(\/)?/, '$1').replace(/(?:^|\/)\*\*$/, '') || (rule.startsWith('//') ? '/' : 'this project');

const and = (all: readonly string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);
function inWords(does: readonly Does[]): string {
  // What is of one kind is said together, where the first of it is.
  const together = (v: string) => `${v} ${and(does.flatMap(([verb, what]) => (verb === v ? [what] : [])))}`;
  return and(does.flatMap(([verb, what], i) => (verb === null ? [what] : does.findIndex(([v]) => v === verb) === i ? [together(verb)] : [])));
}

// --- Its answer ------------------------------------------------------------------------------------------------------

type Decision = { behavior: 'allow'; updatedInput?: Obj; updatedPermissions?: readonly Obj[] } | { behavior: 'deny'; message: string } | { behavior: 'deny'; interrupt: true };

/** What the hook prints; null: that is no answer to this request. */
export function answerTo(r: Request, a: Answer): string | null {
  const decision = decisionOf(r, a);
  return decision && JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
}

function decisionOf({ input, shown, offered }: Request, a: Answer): Decision | null {
  switch (a.a) {
    // With nothing said Claude stops, and waits for the next message.
    case 'no': return refused(a.words);
    case 'change': return shown.k === 'plan' ? refused(a.words) : null;
    case 'once': return shown.k === 'permission' ? { behavior: 'allow' } : null;
    case 'always': {
      const updatedPermissions = shown.k === 'permission' ? offered[shown.offers.findIndex((o) => isSameOffer(o, a.offer))] : undefined;
      return updatedPermissions ? { behavior: 'allow', updatedPermissions } : null;
    }
    case 'plan': {
      if (shown.k !== 'plan' || (a.then === 'auto' && !shown.auto)) return null;
      return { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: a.then, destination: 'session' }] };
    }
    case 'decide': return shown.k === 'question' ? answered(input, shown.questions.map((q) => [q.question, DECIDE])) : null;
    case 'answers': {
      if (shown.k !== 'question' || a.answers.length !== shown.questions.length) return null;
      const all = a.answers.map((its) => its.map((x) => x.trim()).filter(Boolean));
      if (all.every((its) => its.length === 0) || all.some((its, i) => its.length > 1 && !shown.questions[i]!.several)) return null;
      return answered(input, shown.questions.flatMap((q, i) => (all[i]!.length > 0 ? [[q.question, all[i]!.join(', ')] as const] : [])));
    }
  }
}

/** As the terminal says it to Claude, which goes on by what follows. */
const refused = (words: string): Decision => (words.trim() ? { behavior: 'deny', message: REFUSED + words.trim() } : { behavior: 'deny', interrupt: true });
/** Without what it was given nothing would come of the answers. */
const answered = (input: Obj, answers: readonly (readonly [question: string, answer: string])[]): Decision => ({ behavior: 'allow', updatedInput: { ...input, answers: Object.fromEntries(answers) } });
