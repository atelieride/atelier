// What Claude is at, in plain words: the same above the chat's field, in the session's bar and in the sidebar. Pure.
import { atHand, type ApiTrouble, type LiveBlock, type LiveState } from './live';
import { say, stepWords, workWords, type StepWords } from './step-words';
import type { ChatItem } from './types';
import { isQuiet } from './work';

/** What went on is told for this long after it ended: a step of a moment would only flicker. */
export const LEAST_MS = 1000;
/** An answer that hasn't begun this long after it was asked for. */
const SLOW_MS = 20_000;

const THINKING = say('Thinking'), ANSWERING = say('Writing the answer'), SLOW = say('The API is slow to answer');
const AGAIN: Record<ApiTrouble, StepWords> = {
  busy: say('The API is busy, trying again'),
  network: say('The API can’t be reached, trying again'),
  limit: say('The limit is reached, trying again'),
  other: say('The API didn’t answer, trying again')
};
/** Calls being written that have no step's words. */
const WRITTEN: Partial<Record<string, StepWords>> = {
  Agent: say('Preparing an agent'), Task: say('Preparing an agent'),
  AskUserQuestion: say('Preparing questions'), ExitPlanMode: say('Finishing the plan'),
  TodoWrite: say('Updating its list'), TaskCreate: say('Updating its list'), TaskUpdate: say('Updating its list'),
  TaskList: say('Looking at its list'), TaskGet: say('Looking at its list')
};

/** A call being written: what it is about comes a little after it began. */
export function writing({ tool, item }: Pick<LiveBlock, 'tool' | 'item'>): StepWords {
  if (item?.k !== 'tool') return WRITTEN[tool!] ?? THINKING;
  const w = item.what;
  switch (w.t) {
    case 'run': return say('Writing a command');
    case 'edit': if (!w.path) return say(tool === 'Write' ? 'Writing a file' : 'Editing a file'); break;
    case 'read': if (!w.path) return say('Reading a file'); break;
    case 'search': if (!w.words && !w.where) return say(tool === 'LS' ? 'Listing a folder' : 'Searching'); break;
    case 'web': if (w.query === null && w.url === null) return say(tool === 'WebSearch' ? 'Searching the web' : 'Reading a web page'); break;
    case 'skill': if (!w.name) return say('Reading a skill'); break;
    case 'message': return w.to ? say('Writing to', w.to) : say('Writing a message');
  }
  return stepWords(item);
}

/** Agents at work, by what each was asked. */
export const agentsWorking = (agents: readonly string[]): StepWords => (agents.length === 1 ? say('An agent is working:', agents[0]!) : say(`${agents.length} agents working`));

/** Steps under way. */
function going(items: readonly ChatItem[]): StepWords {
  const agents = items.flatMap((i) => (i.k === 'agent' ? [i.what] : [])), tools = items.flatMap((i) => (i.k === 'tool' ? [i] : []));
  if (agents.length > 0) return agentsWorking(agents);
  return tools.length === 1 ? stepWords(tools[0]!) : tools.length > 0 ? say(workWords(tools)) : THINKING;
}

/** `until`: when the words change by themselves. `agents`: they are about them. */
export interface Doing { words: StepWords; until: number | null; agents: boolean }

/** Null when Claude isn't at work, or nobody tells. */
export function doing(live: LiveState, now: number): Doing | null {
  const { turn, step, retry } = live, blocks = atHand(live);
  if (!turn) return null;
  const is = (words: StepWords, until: number | null = null, agents = false): Doing => ({ words, until, agents });
  if (retry) return is(AGAIN[retry.wait?.why ?? 'other']);
  const last = blocks.at(-1), begun = last !== undefined && last.step.n === step?.n;
  if (begun && last.kind !== 'call') return is(last.kind === 'text' ? ANSWERING : THINKING);
  if (begun && last.to === null) return is(writing(last));

  const calls = blocks.filter((b) => b.kind === 'call' && b.item !== null), ended = calls.every((b) => b.done !== null) ? Math.max(...calls.map((b) => b.done!)) : null;
  // A look stays told until Claude goes on: it is looking at what it found.
  const from = ended !== null && calls.every((b) => isQuiet(b.item!)) ? ended : now;
  const told = calls.filter((b) => b.done === null || b.done + LEAST_MS > from);
  const slow = !begun && step ? step.at + SLOW_MS : null;
  if (slow !== null && now >= slow) return is(SLOW);
  const soon = from === now ? told.flatMap((b) => (b.done === null ? [] : [b.done + LEAST_MS])) : [];
  return is(going(told.map((b) => b.item!)), soon.length > 0 ? Math.min(...soon) : slow, told.some((b) => b.item!.k === 'agent'));
}
