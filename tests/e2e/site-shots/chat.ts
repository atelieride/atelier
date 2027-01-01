import { join } from 'node:path';
import { say, type Launched } from '../chat-app';
import { talking, type Talk } from '../chat-talk';
import { Story } from '../../support/chat-story';
import { FILES } from '../../../src/demo/world/project';
import { SCENARIOS } from '../../../src/demo/world/scenarios';

// The Chat shot's story: auth-refactor, one of the world's sessions, read in its chat. Claude has looked at the code,
// changed a file, said what changed, and asks to run the tests: the same request its terminal shows in the other shots.
export const CHAT_SESSION = 'auth-refactor';
const SESSION_TS = 'src/auth/session.ts';
const SAID = `Sessions now expire through the token store, which also allows for clocks that disagree:

| The token | What \`readSession\` does |
| --- | --- |
| is good for a while | gives the session back |
| ends within 30 seconds | takes it for over |`;

/** The conversation, up to the request that waits for an answer. */
export async function stageChat(l: Launched): Promise<Talk> {
  const at = (rel: string) => join(l.project, rel), { command } = SCENARIOS[CHAT_SESSION];
  const t = await talking(l, CHAT_SESSION, (o) => new Story(o).prompt('Where do we check that a session is still good?')
    .grep('expiresAt', at('src'), 2).read(at(SESSION_TS), FILES[SESSION_TS]!)
    .says('In `readSession`, in `src/auth/session.ts`: it compares `expiresAt` with the clock by itself.').over(9));
  await t.asks(SCENARIOS[CHAT_SESSION].prompt);
  t.calls('Read', { file_path: at('src/auth/tokens.ts') }).got(FILES['src/auth/tokens.ts'], { type: 'text', file: { filePath: at('src/auth/tokens.ts'), content: FILES['src/auth/tokens.ts'], startLine: 1, numLines: 12, totalLines: 12 } });
  t.calls('Grep', { pattern: 'readSession(', path: at('src') }).got('x', { mode: 'files_with_matches', numFiles: 3, filenames: [] });
  t.story.edits(at(SESSION_TS), 9, [
    '+const SKEW_MS = 30_000;', ' ',
    '-export function readSession(token: string): Session | null {', '+export function readSession(token: string, now = Date.now()): Session | null {',
    '   const entry = store.get(token);', '-  if (!entry || entry.expiresAt < Date.now()) return null;', '+  if (!entry) return null;',
    '+  if (entry.expiresAt - SKEW_MS < now) {', '+    store.delete(token);', '+    return null;', '+  }'
  ]);
  t.write().step().text(SAID).said(SAID);
  const input = { command: command!, description: 'Run the auth tests' };
  // Told by its line alone: the window a step is watched in would leave its room on the page.
  t.story.begins('Bash', input);
  t.write();
  t.box.opens('permission prompt');
  await say(l.win, 'ev:permission');
  void t.asksFor({ tool_name: 'Bash', tool_input: input, permission_suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test *' }], behavior: 'allow', destination: 'localSettings' }] });
  return t;
}
