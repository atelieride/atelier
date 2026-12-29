// What Claude is at by the few words atelierd has of its last step, for a session whose bridge tells nothing. Pure.
import { writing } from './doing';
import { goingOn } from './going-on';
import { plainly } from './step-words';
import { callRow } from './tool';

/** What atelierd's words of a step stand for: `describeTool` in `../session.ts`. */
const TOLD: Partial<Record<string, [tool: string, about: string]>> = { edit: ['Edit', 'file_path'], write: ['Write', 'file_path'], read: ['Read', 'file_path'], search: ['Grep', 'pattern'] };

export function atelierdWords(activity: string | null): string {
  if (activity === null || activity === 'AskUserQuestion' || activity === 'ExitPlanMode') return 'Thinking';
  if (activity === 'Agent' || activity === 'Task') return 'An agent is working';
  const [, first, about] = /^(\S+)(?: (.+))?$/.exec(activity) ?? [], step = TOLD[first!];
  const of = (tool: string, input: Record<string, string>) => plainly(writing({ tool, item: callRow({ tool, id: '', input, at: null }) }));
  if (step) return of(step[0], about === undefined ? {} : { [step[1]]: about });
  if (first === 'Bash') return 'Running a command';
  // Words of Claude's begin with a capital; a command as it is doesn't.
  if (first === 'Bash:') return /^\p{Lu}\p{Ll}/u.test(about!) ? goingOn(about!) : `Running ${about}`;
  if (about === undefined) return of(first!, {});
  const [server, tool] = activity.split(' · ');
  return tool === undefined ? activity : of(`mcp__${server}__${tool}`, {});
}
