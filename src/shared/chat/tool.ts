// What one of Claude's tool calls is about, as data for a row of the chat: from its input when it starts, from its result
// when it ends. Texts are as Claude Code wrote them, only cut where they are long: this never leaves the computer.
// A tool nobody knows is a row too, with what it was given and what it answered. Pure.
import { structuredPatch } from 'diff';
import { testRun } from '../recap/test-run';
import { contentText } from '../conversation/tools';
import type { Asked, ChatItem, Hunk, Output, RowStatus, ToolWhat } from './types';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** How much of a call is kept: of an output its last `lines`, of a diff its first `diff` lines, each of `line` characters. */
export interface Room { lines: number; chars: number; diff: number; line: number; input: number }
/** For a row. */
export const ROW: Room = { lines: 20, chars: 8 * 1024, diff: 400, line: 2000, input: 2000 };
/** For a row asked for whole. */
export const WHOLE: Room = { lines: 200_000, chars: 4 * 1024 * 1024, diff: 50_000, line: 100_000, input: 1024 * 1024 };
const WHY_CHARS = 300;
/** How long one of a terminal's codes can be: a link holds its address. */
const CODE_CHARS = 4096;

// eslint-disable-next-line no-control-regex
const CODES = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]*[0-~])/y;
/** The code that starts in a text before `at` and goes on past it: where it starts and ends. */
function codeAcross(s: string, at: number): { from: number; to: number } | null {
  const from = s.lastIndexOf('\x1b', at - 1);
  if (from < 0 || at - from > CODE_CHARS) return null;
  CODES.lastIndex = from;
  const to = CODES.test(s) ? CODES.lastIndex : s.length;
  return to > at ? { from, to } : null;
}
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

/** The first or the last `chars` characters of a text, never half of a code or of a character. */
function cutTo(s: string, keep: 'start' | 'end', chars: number): string {
  if (s.length <= chars) return s;
  if (keep === 'start') {
    const to = codeAcross(s, chars)?.from ?? chars;
    return s.slice(0, isHigh(s.charCodeAt(to - 1)) ? to - 1 : to);
  }
  const from = codeAcross(s, s.length - chars)?.to ?? s.length - chars;
  return s.slice(isLow(s.charCodeAt(from)) ? from + 1 : from);
}

// eslint-disable-next-line no-control-regex
const seen = (s: string) => s.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[ -/]*[0-~])/g, '').trim() !== '';

/** What a command printed, its end (or its start); null: nothing to see. */
export function outputOf(raw: string, o: { keep?: 'start' | 'end'; lines?: number; chars?: number } = {}): Output | null {
  const { keep = 'end', lines = ROW.lines, chars = ROW.chars } = o;
  const all = raw.replace(/\r\n/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd();
  if (!all) return null;
  let count = 1;
  for (let i = all.indexOf('\n'); i >= 0; i = all.indexOf('\n', i + 1)) count++;
  let kept = all;
  if (count > lines) {
    if (keep === 'start') { let at = -1; for (let i = 0; i < lines; i++) at = all.indexOf('\n', at + 1); kept = all.slice(0, at); }
    else { let at = all.length; for (let i = 0; i < lines; i++) at = all.lastIndexOf('\n', at - 1); kept = all.slice(at + 1); }
  }
  kept = cutTo(kept, keep, chars);
  return seen(kept) ? { text: kept, lines: count, cut: kept.length < all.length } : null;
}

const cut = (s: string, max: number) => (s.length > max ? `${cutTo(s, 'start', max)}…` : s);

/** The tool of a server Claude Code connects to: `mcp__docs-server__search` is "Search" of "Docs server". */
export function mcpName(name: string): { service: string; tool: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!m) return null;
  const first = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const from = m[1]!.replace(/^(?:claude_ai|plugin)_/, '').split(/[-_ ]+/).filter(Boolean);
  // A plugin with one server gives it its own name.
  const half = from.length / 2;
  const service = first((from.length % 2 === 0 && from.slice(0, half).join() === from.slice(half).join() ? from.slice(0, half) : from).join(' '));
  const words = m[2]!.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[-_ ]+/).filter(Boolean);
  if (words.length > 1 && words[0] === service.toLowerCase()) words.shift();
  return { service: service || m[1]!, tool: first(words.join(' ')) || m[2]! };
}

/** What a tool was given, a line for each of its parameters. A text's own lines are further in: none of them is another one. */
export function given(input: Obj, room: Room): string {
  const name = (k: string) => (/^[\p{L}\p{N}_.$-]+$/u.test(k) ? k : JSON.stringify(k)), value = (v: unknown) => (typeof v === 'string' ? v.replace(/\r?\n/g, '\n  ') : JSON.stringify(v));
  return cut(Object.entries(input).filter(([, v]) => v !== undefined).map(([k, v]) => `${name(k)}: ${value(v)}`).join('\n'), room.input);
}

function mediaOf(path: string): 'image' | 'pdf' | 'notebook' | null {
  const ext = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? '';
  return /^(?:png|jpe?g|gif|webp|bmp|ico|heic|tiff?)$/.test(ext) ? 'image' : ext === 'pdf' ? 'pdf' : ext === 'ipynb' ? 'notebook' : null;
}

/** Hunks within what is kept. */
function kept(hunks: Hunk[], { diff, line }: Room): { hunks: Hunk[]; cut: boolean } {
  let room = diff;
  const out: Hunk[] = [];
  let short = false;
  for (const h of hunks) {
    if (room <= 0) { short = true; break; }
    if (h.lines.length > room) short = true;
    out.push({ oldStart: h.oldStart, newStart: h.newStart, lines: h.lines.slice(0, room).map((l) => cut(l, line)) });
    room -= h.lines.length;
  }
  return { hunks: out, cut: short };
}
const linesOf = (sign: '+' | '-', s: string) => (s ? s.replace(/\r?\n$/, '').split(/\r?\n/).map((l) => sign + l) : []);

/** Further apart than this, two texts are shown one after the other. */
const APART = 200;
/** What a change is given as, before it is made: its lines are known, not where in the file they are. */
function changes(from: unknown, to: unknown): Hunk[] {
  const [a, b] = [text(from), text(to)], whole = (s: string) => s && `${s.replace(/\r\n/g, '\n').replace(/\n$/, '')}\n`;
  const all = structuredPatch('', '', whole(a), whole(b), '', '', { context: 3, maxEditLength: APART });
  return (all ? all.hunks.map((h) => h.lines) : [[...linesOf('-', a), ...linesOf('+', b)]]).map((lines) => ({ oldStart: 0, newStart: 0, lines }));
}

/** The hunks of a result, as they are. */
function patchOf(v: unknown): Hunk[] {
  return list(v).filter(isObj).flatMap((h) => {
    const lines = list(h.lines).filter((l): l is string => typeof l === 'string');
    return lines.length > 0 ? [{ oldStart: num(h.oldStart) ?? 0, newStart: num(h.newStart) ?? 0, lines }] : [];
  });
}

/** Claude writes its plans in a folder of its own, next to its settings. */
const PLAN_FILE = /[\\/]\.claude[^\\/]*[\\/]plans[\\/][^\\/]+\.md$/;

function edit(path: string, hunks: Hunk[], room: Room): ToolWhat {
  return { t: 'edit', path, made: false, added: null, removed: null, ...kept(hunks.filter((h) => h.lines.length > 0), room), plan: PLAN_FILE.test(path) };
}

/** What a call is about, by what it was given. */
export function toolWhat(name: string, input: Obj, room: Room = ROW): ToolWhat {
  const path = str(input.file_path) ?? str(input.notebook_path) ?? '';
  switch (name) {
    case 'Read': case 'NotebookRead': {
      const from = num(input.offset), limit = num(input.limit);
      return { t: 'read', path, from, to: limit === null ? null : (from || 1) + limit - 1, media: mediaOf(path) };
    }
    case 'Edit': return edit(path, changes(input.old_string, input.new_string), room);
    case 'MultiEdit': return edit(path, list(input.edits).filter(isObj).flatMap((e) => changes(e.old_string, e.new_string)), room);
    case 'Write': return edit(path, [{ oldStart: 0, newStart: 1, lines: linesOf('+', text(input.content)) }], room);
    case 'NotebookEdit': return edit(path, [{ oldStart: 0, newStart: 0, lines: linesOf('+', text(input.new_source)) }], room);
    case 'Bash': case 'PowerShell': case 'Monitor': return { t: 'run', command: text(input.command), out: null, exit: null, tests: null, background: name === 'Monitor' || input.run_in_background === true };
    case 'Grep': return { t: 'search', words: text(input.pattern), where: str(input.path) ?? str(input.glob) ?? str(input.type), found: null, unit: 'file' };
    case 'Glob': return { t: 'search', words: text(input.pattern), where: str(input.path), found: null, unit: 'file' };
    case 'LS': return { t: 'search', words: '', where: str(input.path), found: null, unit: 'file' };
    case 'WebFetch': return { t: 'web', url: str(input.url), query: null, links: [], out: null };
    case 'WebSearch': return { t: 'web', url: null, query: str(input.query), links: [], out: null };
    case 'Skill': return { t: 'skill', name: text(input.skill), args: text(input.args) };
    // What a skill was, before: a command with its words.
    case 'SlashCommand': {
      const [, command, args] = /^\/?(\S+)\s*([^]*)$/.exec(text(input.command)) ?? [];
      if (command !== undefined) return { t: 'skill', name: command, args: args! };
      break;
    }
    case 'SendMessage': return { t: 'message', to: text(input.to), about: str(input.summary), text: isObj(input.message) ? given(input.message, room) : text(input.message), report: null };
    case 'TaskStop': case 'KillShell': case 'KillBash': return { t: 'stop', what: null };
  }
  const mcp = mcpName(name);
  if (mcp) return { t: 'mcp', ...mcp, input: given(input, room), out: null };
  if (typeof input.code === 'string') return { t: 'code', code: input.code, out: null };
  return { t: 'other', input: given(input, room), out: null };
}

export function askedOf(v: unknown): Asked[] {
  return list(v).filter(isObj).flatMap((q) => {
    const question = str(q.question);
    if (!question) return [];
    const options = list(q.options).filter(isObj).flatMap((o) => { const label = str(o.label); return label ? [{ label, description: str(o.description), preview: str(o.preview) }] : []; });
    return [{ question, header: str(q.header), several: q.multiSelect === true, options }];
  });
}

/** What Claude Code calls an agent nobody named. */
export const AGENT_ID = /^a[0-9a-f]{12,}$/;

/** What keeps the list of things to do. */
const LISTS = new Set(['TodoWrite', 'TodoRead', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet']);

/** The row a call has from its start, by what it was given; null: it has none of its own, the turn's list of things to do tells of it. */
export function callRow({ tool, id, input, at }: { tool: string; id: string; input: Obj; at: number | null }, room: Room = ROW): ChatItem | null {
  if (LISTS.has(tool)) return null;
  const base = { id, at, status: 'running' as const };
  if (tool === 'Agent' || tool === 'Task') {
    const kind = str(input.subagent_type);
    return { k: 'agent', ...base, what: str(input.description) ?? kind ?? 'Agent', kind: kind === 'general-purpose' ? null : kind, steps: null, ms: null, report: null, why: null, decision: null };
  }
  const questions = tool === 'AskUserQuestion' ? askedOf(input.questions) : [];
  if (questions.length > 0) return { k: 'question', ...base, questions, answers: null, words: null };
  if (tool === 'ExitPlanMode') return { k: 'plan', ...base, md: str(input.plan) ?? '', words: null };
  return { k: 'tool', ...base, tool, title: str(input.description), what: toolWhat(tool, input, room), ms: null, why: null, decision: null };
}

/** What Claude is told of a call the person refused, before the words they did it with. */
export const REFUSED = 'The user doesn\'t want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). To tell you how to proceed, the user said:\n';

/** An error's text without what Claude Code puts around it for Claude. */
export function errorText(content: unknown): string {
  const s = contentText(content).trim();
  const body = s.startsWith('<tool_use_error>') ? s.slice('<tool_use_error>'.length) : s;
  return (body.endsWith('</tool_use_error>') ? body.slice(0, -'</tool_use_error>'.length) : body).trim();
}
const firstLine = (s: string): string | null => { const l = s.split('\n', 50).find((x) => x.trim())?.trim(); return l ? cut(l, WHY_CHARS) : null; };

/** How a call went, and what its result adds to what it is about. */
export function toolEnd(what: ToolWhat, r: { content: unknown; result: unknown; failed: boolean }, room: Room = ROW): { what: ToolWhat; status: RowStatus; why: string | null } {
  const result = isObj(r.result) ? r.result : {};
  const said = contentText(r.content);
  const output = (s: string, keep: 'start' | 'end' = 'end') => outputOf(s, { keep, ...room });
  if (r.failed) {
    const error = errorText(r.content);
    const why = firstLine(error);
    if (what.t !== 'run') return { what, status: 'error', why };
    const exit = /^Exit code (\d+)$/.exec(why ?? '');
    const late = /^Command timed out/.test(why ?? '');
    if (!exit && !late) return { what, status: 'error', why };
    const out = error.slice(error.indexOf('\n') < 0 ? error.length : error.indexOf('\n') + 1);
    return { what: { ...what, out: output(out), exit: exit ? Number(exit[1]) : null, tests: testsOf(what.command, late ? null : true, out, result) }, status: 'error', why };
  }
  const ok = (w: ToolWhat): ReturnType<typeof toolEnd> => ({ what: w, status: 'ok', why: null });
  switch (what.t) {
    case 'read': {
      const f = isObj(result.file) ? result.file : {};
      const [start, n, total] = [num(f.startLine), num(f.numLines), num(f.totalLines)];
      const media = result.type === 'image' ? 'image' : result.type === 'notebook' ? 'notebook' : result.type === 'pdf' || result.type === 'parts' ? 'pdf' : what.media;
      if (start === null || n === null || total === null) return ok({ ...what, media });
      return ok(n < total ? { ...what, media, from: start, to: start + n - 1 } : { ...what, media, from: null, to: null });
    }
    case 'search': {
      const [files, lines, matches] = [num(result.numFiles), num(result.numLines), num(result.numMatches)];
      if (result.mode === 'content') return ok({ ...what, found: lines, unit: 'line' });
      if (result.mode === 'count' && matches !== null) return ok({ ...what, found: matches, unit: 'match' });
      return ok({ ...what, found: files, unit: 'file' });
    }
    case 'edit': {
      const made = result.type === 'create';
      if (made) return ok({ ...what, made, added: linesOf('+', text(result.content)).length, removed: 0 });
      if (!Array.isArray(result.structuredPatch)) return ok(what);
      const hunks = patchOf(result.structuredPatch);
      const count = (sign: string) => hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith(sign)).length, 0);
      return ok({ ...what, added: count('+'), removed: count('-'), ...kept(hunks, room) });
    }
    case 'run': {
      if (typeof result.backgroundTaskId === 'string' || (what.background && typeof result.taskId === 'string')) return { what: { ...what, background: true }, status: 'running', why: null };
      const printed = typeof result.stdout === 'string' || typeof result.stderr === 'string';
      const out = result.isImage === true ? '' : printed ? [text(result.stdout), text(result.stderr)].filter((s) => s.trim()).join('\n') : said;
      return ok({ ...what, background: false, out: output(out), exit: str(result.returnCodeInterpretation) ? null : 0, tests: testsOf(what.command, false, out, result) });
    }
    case 'web': {
      if (what.query === null) return ok({ ...what, out: output(str(result.result) ?? said, 'start') });
      const results = list(result.results);
      const links = results.filter(isObj).flatMap((x) => list(x.content)).filter(isObj).flatMap((x) => {
        const url = str(x.url);
        return url && /^https?:\/\//i.test(url) ? [{ title: str(x.title) ?? url, url }] : [];
      });
      return ok({ ...what, links: links.slice(0, 20), out: output(results.filter((x): x is string => typeof x === 'string').join('\n\n'), 'start') });
    }
    case 'mcp': case 'code': case 'other': return ok({ ...what, out: output(said) });
    case 'skill': return ok(what);
    case 'message': {
      if (result.success === false) return { what, status: 'error', why: str(result.message) };
      // An agent that was done, taken up again: at work until it reports back.
      return str(result.resumedAgentId) ? { what, status: 'running', why: null } : ok(what);
    }
    case 'stop': return ok({ ...what, what: str(result.command) });
  }
}

/** What a command's tests came to; null: it runs none. `failed`: how it ended, null when that isn't known. */
export function testsOf(command: string, failed: boolean | null, out: string, result: Obj = {}): Extract<ToolWhat, { t: 'run' }>['tests'] {
  const run = testRun(command, failed, out, result.hiddenRunFailure === 'tests');
  if (!run) return null;
  const { command: _, ...tests } = run;
  return tests;
}
