// What the sessions' chats have to say that their terminals don't spell out: a beat's steps as lines of a conversation
// (world/beats.ts puts one beside each), and each scripted session's conversation up to the demo's start. The last turn of
// each is what its terminal shows (world/scenarios.ts). Pure data, compiled by src/demo/compile/chat.ts; the website's
// picture of the chat is taken of the same conversation (tests/e2e/site-shots/chat.ts).
import type { BeatWrite } from '../engine/beats-types';
import { SCENARIOS, type ScenarioName } from './scenarios';

/** What a call came to. `files`: that a search found. `out`, `exit`: of a command. `task`: it goes on behind, by this name. */
export interface Gives { files?: number; out?: string; exit?: number; task?: string; answer?: string }

/** A line of a conversation. File paths are relative to the project. */
export type ChatLine =
  | { prompt: string }
  /** Claude's words, as it wrote them: Markdown. */
  | { says: string }
  /** A call of Claude's. `write`: what an edit does to its file. */
  | { calls: string; input: Record<string, unknown>; write?: BeatWrite }
  | { gives: Gives }
  /** The last call waits for the visitor. Each: a rule Claude Code offers to allow from then on. */
  | { asks: readonly Record<string, unknown>[] }
  /** They said no to it. */
  | { refused: true }
  /** Something Claude had left running behind is over: a command (`exit`), or an agent with its `report`. */
  | { ended: string; exit: number }
  | { ended: string; report: string; steps: number; seconds: number }
  /** The turn is over. `seconds`: how long it took, when that isn't how long it plays. */
  | { over: true; seconds?: number };

const read = (file: string): ChatLine[] => [{ calls: 'Read', input: { file_path: file } }, { gives: {} }];
const edit = (name: ScenarioName): ChatLine[] => SCENARIOS[name].edits.flatMap(({ file, content }): ChatLine[] => [{ calls: 'Edit', input: { file_path: file }, write: { file, content } }, { gives: {} }]);

/** The command auth-refactor asks to run. */
export const AUTH_TESTS = { command: SCENARIOS['auth-refactor'].command!, description: 'Run the auth tests' };
/** What Claude Code offers to allow with it. */
export const AUTH_RULES = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test *' }], behavior: 'allow', destination: 'localSettings' }];

/** What db-migration asks: the terminal's options, but for "Type something", which a card has a field for. */
export const ORDER_STATUS = {
  question: 'Which status should they get?', header: 'Existing orders', multiSelect: false,
  options: [{ label: 'paid', description: 'They were charged at checkout' }, { label: 'pending', description: 'As new ones start' }]
};

const agents = SCENARIOS['billing-tests'].background!.agents!;
const [shell] = SCENARIOS['billing-tests'].background!.shells!;

/** Each scripted session's conversation so far. */
export const SESSION_CHATS: Record<ScenarioName, readonly ChatLine[]> = {
  'auth-refactor': [
    { prompt: 'Where do we check that a session is still good?' },
    { calls: 'Grep', input: { pattern: 'expiresAt', path: 'src' } }, { gives: { files: 2 } },
    ...read('src/auth/session.ts'),
    { says: 'In `readSession`, in `src/auth/session.ts`, and nowhere else: it compares `expiresAt` with the clock by itself. `TokenStore` has the times and never looks at them.' },
    { over: true, seconds: 9 },
    { prompt: SCENARIOS['auth-refactor'].prompt },
    ...read('src/auth/session.ts'), ...edit('auth-refactor'),
    { says: 'Sessions now expire through the token store:\n\n| The token | `readSession` |\n| --- | --- |\n| is good | gives it back |\n| ends in 30 s | returns `null` |\n\nLet me run the auth tests.' },
    { calls: 'Bash', input: AUTH_TESTS }
  ],
  'billing-tests': [
    { prompt: SCENARIOS['billing-tests'].prompt },
    ...agents.flatMap((a): ChatLine[] => [{ calls: 'Agent', input: { description: a.description, prompt: a.task, subagent_type: 'Explore', run_in_background: true } }, { gives: { task: a.id } }]),
    ...edit('billing-tests'),
    { calls: 'Bash', input: { command: shell!.command, description: shell!.description, run_in_background: true } }, { gives: { task: shell!.id } }
  ],
  'onboarding-copy': [
    { prompt: SCENARIOS['onboarding-copy'].prompt }, ...edit('onboarding-copy'),
    { says: 'Done. Returning customers are greeted by name, with a link back to their cart.' }, { over: true, seconds: 21 }
  ],
  'db-migration': [
    { prompt: SCENARIOS['db-migration'].prompt }, ...read('prisma/schema.prisma'),
    { says: 'Adding an enum and a migration:\n\n```prisma\nenum OrderStatus {\n  pending\n  paid\n  shipped\n}\n\nmodel Order {\n  ...\n  status OrderStatus\n}\n```' },
    { says: 'Orders already in the database need a status.' },
    { calls: 'AskUserQuestion', input: { questions: [ORDER_STATUS] } }
  ],
  docs: [{ prompt: SCENARIOS.docs.prompt }, ...edit('docs')]
};
