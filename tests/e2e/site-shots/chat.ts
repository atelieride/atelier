import { join } from 'node:path';
import { structuredPatch } from 'diff';
import { say, type Launched } from '../chat-app';
import { talking, type Talk } from '../chat-talk';
import { Story } from '../../support/chat-story';
import { applyWrite } from '../../../src/demo/engine/beats';
import { AUTH_RULES, AUTH_TESTS, SESSION_CHATS, type ChatLine } from '../../../src/demo/world/chat';
import { FILES } from '../../../src/demo/world/project';

// The Chat shot's story: auth-refactor, one of the world's sessions, read in its chat, as the live demo has it there.
// Claude has looked at the code, changed a file, said what changed, and asks to run the tests: the same request its
// terminal shows in the other shots.
export const CHAT_SESSION = 'auth-refactor';

/** Lines of the world's conversation, in the transcript. */
function tell(story: Story, lines: readonly ChatLine[], at: (rel: string) => string): Story {
  for (const [i, line] of lines.entries()) {
    if ('prompt' in line) story.prompt(line.prompt);
    else if ('says' in line) story.says(line.says);
    else if ('over' in line) story.over(line.seconds!);
    else if ('calls' in line) {
      const file = String(line.input['file_path'] ?? line.input['path']), before = FILES[file], gives = lines[i + 1];
      if (line.write) {
        for (const h of structuredPatch('', '', before!, applyWrite(before, line.write, {})!, '', '', { context: 3 }).hunks) story.edits(at(file), h.newStart, h.lines);
      } else if (line.calls === 'Read') story.read(at(file), before!);
      else if (line.calls === 'Grep' && gives && 'gives' in gives) story.grep(String(line.input['pattern']), at(file), gives.gives.files!);
      else throw new Error(`the shot can't tell a ${line.calls}`);
    }
  }
  return story;
}

/** The conversation, up to the request that waits for an answer. */
export async function stageChat(l: Launched): Promise<Talk> {
  const at = (rel: string) => join(l.project, rel), lines = SESSION_CHATS[CHAT_SESSION], last = lines.findLastIndex((x) => 'prompt' in x);
  const t = await talking(l, CHAT_SESSION, (o) => tell(new Story(o), lines.slice(0, last), at));
  await t.asks((lines[last] as { prompt: string }).prompt);
  // Claude's last words, then the command it asks to run: told by its line alone, as the window a step is watched in
  // would leave its room on the page.
  const { says } = lines.at(-2) as { says: string };
  tell(t.story, lines.slice(last + 1, -2), at);
  t.write().step().text(says).said(says);
  t.story.begins('Bash', AUTH_TESTS);
  t.write();
  t.box.opens('permission prompt');
  await say(l.win, 'ev:permission');
  void t.asksFor({ tool_name: 'Bash', tool_input: AUTH_TESTS, permission_suggestions: [...AUTH_RULES] });
  return t;
}
